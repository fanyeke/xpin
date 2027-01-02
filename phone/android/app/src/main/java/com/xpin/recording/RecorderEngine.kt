package com.xpin.recording

/** Receives the segment lifecycle; the service wires it to files, stats, upload and notifications. */
interface SegmentSink {
  fun onSegmentStarted(info: SegmentInfo)

  fun onAudio(bytes: ByteArray, offset: Int, length: Int)

  fun onSegmentClosed(info: SegmentInfo)

  /** A closed segment that was shorter than the VAD minimum; the caller drops what it wrote. */
  fun onSegmentDiscarded(info: SegmentInfo) {}

  /** Audio missing between two segments, for the local gap log. */
  fun onGap(gap: GapRecord) {}
}

/** Wall-clock stretch during which the recorder was actively recording (never paused). */
data class RecordedInterval(val fromMs: Long, val toMs: Long)

/**
 * Pure recording state machine. Segment boundaries are decided by audio sample count (exact WAV
 * length); wall-clock timestamps and pause gaps come from the injected [Clock].
 *
 * Segments are opened lazily on their first audio frame, so a pause/stop without any audio never
 * leaves an empty file behind. With a [VadGate] attached the engine only writes audio while
 * someone talks: speech opens a segment whose head is the gate's pre-roll, two seconds of silence
 * closes it, and a burst shorter than the gate minimum is reported as discarded.
 */
class RecorderEngine(
  private val config: RecorderConfig,
  private val clock: Clock,
  private val segmentIdGenerator: SegmentIdGenerator,
  private val sink: SegmentSink,
  private val vad: VadGate? = null,
) {
  var state: RecorderState = RecorderState.IDLE
    private set

  var pauseReason: InterruptionBefore? = null
    private set

  /** Real speech activity right now: only while recording and the VAD hears voice. */
  val speaking: Boolean
    get() = state == RecorderState.RECORDING && vad?.speaking == true

  private var segmentId: String? = null
  private var segmentStartedAtMs: Long = 0L
  private var segmentPrevGapMs: Long? = null
  private var segmentInterruption: InterruptionBefore = InterruptionBefore.NONE
  private var segmentBytes: Long = 0L
  private var segmentGated: Boolean = false
  private var lastEndedAtMs: Long? = null
  private var gapOpenAtMs: Long? = null
  private var gapOpenReason: GapReason? = null
  private var activeSinceMs: Long? = null
  private val pendingRecordedIntervals = ArrayList<RecordedInterval>()
  private val blockers = LinkedHashSet<InterruptionBefore>()
  private var lastInterruption: InterruptionBefore = InterruptionBefore.NONE
  private var sessionElapsedBaseMs = 0L
  private var sessionActiveSinceMs: Long? = null

  /** Active blockers keeping capture paused; manual pause and system limits can overlap. */
  val activeBlockers: Set<InterruptionBefore>
    @Synchronized get() = blockers.toSet()

  @Synchronized
  fun hasBlocker(reason: InterruptionBefore): Boolean = blockers.contains(reason)

  @Synchronized
  fun start(): Boolean {
    if (state == RecorderState.RECORDING || state == RecorderState.PAUSED) return false
    lastEndedAtMs = null
    pauseReason = null
    blockers.clear()
    lastInterruption = InterruptionBefore.NONE
    sessionElapsedBaseMs = 0L
    sessionActiveSinceMs = null
    clearGap()
    vad?.reset()
    resetOpenSegment()
    val now = clock.nowMs()
    beginSegment(
      startedAtMs = now,
      prevGapMs = null,
      interruptionBefore = InterruptionBefore.NONE,
    )
    activeSinceMs = now
    sessionActiveSinceMs = now
    state = RecorderState.RECORDING
    return true
  }

  @Synchronized
  fun pause(reason: InterruptionBefore = InterruptionBefore.PAUSE): Boolean {
    if (reason == InterruptionBefore.NONE) return false
    return when (state) {
      RecorderState.RECORDING -> {
        val now = clock.nowMs()
        commitActiveRecording(now)
        endSessionActive(now)
        closeOpenSegment(now)
        blockers.clear()
        blockers += reason
        lastInterruption = reason
        openGap(now, gapReasonFor(reason))
        pauseReason = reason
        state = RecorderState.PAUSED
        true
      }
      RecorderState.PAUSED -> {
        if (blockers.contains(reason)) return false
        blockers += reason
        if (reason == InterruptionBefore.PAUSE || pauseReason == null) pauseReason = reason
        true
      }
      else -> false
    }
  }

  /**
   * Explicit user resume clears only user-controlled/recoverable blockers. An active system
   * silence block is cleared by a credible platform release signal, never by this call.
   */
  @Synchronized
  fun resume(): Boolean {
    if (state != RecorderState.PAUSED) return false
    blockers.remove(InterruptionBefore.PAUSE)
    blockers.remove(InterruptionBefore.FOCUS_LOSS)
    blockers.remove(InterruptionBefore.PERMISSION)
    if (blockers.isNotEmpty()) {
      pauseReason = primaryPauseReason()
      return false
    }
    return resumeLocked()
  }

  /**
   * Permission came back after a loss. Drop only permission and leave a manual barrier so the user
   * must explicitly resume; never auto-start the microphone from a regrant or ticker.
   */
  @Synchronized
  fun onPermissionRestored(): Boolean {
    val removed = blockers.remove(InterruptionBefore.PERMISSION)
    if (!removed) return false
    if (state == RecorderState.PAUSED) {
      blockers += InterruptionBefore.PAUSE
      pauseReason = primaryPauseReason()
    }
    return true
  }

  /** Capture recovery may only clear its own FOCUS_LOSS blocker, never a user or system one. */
  @Synchronized
  fun resumeFromRecovery(): Boolean {
    if (state != RecorderState.PAUSED) return false
    if (!blockers.contains(InterruptionBefore.FOCUS_LOSS)) return false
    if (blockers.any { it != InterruptionBefore.FOCUS_LOSS }) {
      pauseReason = primaryPauseReason()
      return false
    }
    blockers.remove(InterruptionBefore.FOCUS_LOSS)
    return resumeLocked()
  }

  /** Resume when every blocker has been released; used after system limits clear. */
  @Synchronized
  fun resumeIfUnblocked(): Boolean {
    if (state != RecorderState.PAUSED) return false
    if (blockers.isNotEmpty()) return false
    return resumeLocked()
  }

  private fun resumeLocked(): Boolean {
    val reason = lastInterruption.takeIf { it != InterruptionBefore.NONE }
      ?: pauseReason
      ?: InterruptionBefore.PAUSE
    val now = clock.nowMs()
    val gap = lastEndedAtMs?.let { maxOf(0L, now - it) }
    emitGap(now)
    // The gate keeps up to two seconds of silence and its own byte count across the pause; the
    // resumed segment must start clean (issue #11 K9).
    vad?.reset()
    resetOpenSegment()
    beginSegment(startedAtMs = now, prevGapMs = gap, interruptionBefore = reason)
    activeSinceMs = now
    sessionActiveSinceMs = now
    blockers.clear()
    pauseReason = null
    state = RecorderState.RECORDING
    return true
  }

  @Synchronized
  fun stop(): Boolean {
    if (state != RecorderState.RECORDING && state != RecorderState.PAUSED) return false
    val now = clock.nowMs()
    if (state == RecorderState.RECORDING) {
      commitActiveRecording(now)
      endSessionActive(now)
      closeOpenSegment(now)
    }
    emitGap(now)
    resetOpenSegment()
    lastEndedAtMs = null
    pauseReason = null
    blockers.clear()
    clearGap()
    state = RecorderState.STOPPED
    return true
  }

  @Synchronized
  fun onFocusLost(): Boolean {
    if (state == RecorderState.RECORDING) return pause(InterruptionBefore.CALL)
    if (state != RecorderState.PAUSED) return false
    if (blockers.contains(InterruptionBefore.CALL)) return false
    val wasCaptureInterrupted = pauseReason == InterruptionBefore.FOCUS_LOSS
    blockers += InterruptionBefore.CALL
    if (wasCaptureInterrupted || pauseReason == null) pauseReason = InterruptionBefore.CALL
    return wasCaptureInterrupted
  }

  @Synchronized
  fun onFocusGained(): Boolean {
    if (state != RecorderState.PAUSED) return false
    val hadCall = blockers.remove(InterruptionBefore.CALL)
    val softReason = pauseReason == InterruptionBefore.CALL || pauseReason == InterruptionBefore.FOCUS_LOSS
    if (!hadCall && !softReason) return false
    val hard = blockers.any {
      it == InterruptionBefore.PAUSE ||
        it == InterruptionBefore.PLAYBACK ||
        it == InterruptionBefore.SYSTEM_SILENCED ||
        it == InterruptionBefore.UNKNOWN ||
        it == InterruptionBefore.PERMISSION
    }
    if (hard) {
      pauseReason = primaryPauseReason()
      return false
    }
    // Keep the existing focus-gain recovery path for a capture failure pause.
    blockers.remove(InterruptionBefore.FOCUS_LOSS)
    if (blockers.isNotEmpty()) {
      pauseReason = primaryPauseReason()
      return false
    }
    return resumeLocked()
  }

  /** Applies a credible platform capture signal. Quiet PCM alone never calls this. */
  @Synchronized
  fun applySystemCapture(signal: SystemCaptureState): Boolean {
    return when (signal) {
      SystemCaptureState.SILENCED -> addPauseBlocker(InterruptionBefore.SYSTEM_SILENCED)
      // Unknown/unsupported platform data is not a capture block and must not break supported
      // capture or clear a real system-silence pause.
      SystemCaptureState.UNKNOWN -> false
      SystemCaptureState.AVAILABLE -> confirmSystemRelease()
    }
  }

  /** Clears only a system-silence block after a credible platform release or safe user probe. */
  @Synchronized
  fun confirmSystemRelease(): Boolean {
    val removed = blockers.remove(InterruptionBefore.SYSTEM_SILENCED) or
      blockers.remove(InterruptionBefore.UNKNOWN)
    if (removed && state == RecorderState.PAUSED) pauseReason = primaryPauseReason()
    return removed
  }

  private fun addPauseBlocker(reason: InterruptionBefore): Boolean {
    return when (state) {
      RecorderState.RECORDING -> pause(reason)
      RecorderState.PAUSED -> {
        if (blockers.contains(reason)) return false
        blockers += reason
        val current = pauseReason
        if (current == null || current == InterruptionBefore.FOCUS_LOSS || current == InterruptionBefore.CALL) {
          pauseReason = reason
        }
        true
      }
      else -> false
    }
  }

  /** Permission loss pauses capture and blocks every automatic retry until an explicit decision. */
  @Synchronized
  fun onPermissionLost(): Boolean = addPauseBlocker(InterruptionBefore.PERMISSION)

  @Synchronized
  fun removeBlocker(reason: InterruptionBefore): Boolean {
    if (!blockers.remove(reason)) return false
    if (state == RecorderState.PAUSED) pauseReason = primaryPauseReason()
    return true
  }

  private fun primaryPauseReason(): InterruptionBefore? {
    val priority = listOf(
      InterruptionBefore.PERMISSION,
      InterruptionBefore.PAUSE,
      InterruptionBefore.SYSTEM_SILENCED,
      InterruptionBefore.UNKNOWN,
      InterruptionBefore.CALL,
      InterruptionBefore.PLAYBACK,
      InterruptionBefore.FOCUS_LOSS,
    )
    return priority.firstOrNull { blockers.contains(it) }
  }

  @Synchronized
  fun onAudioFrame(bytes: ByteArray, length: Int) {
    if (state != RecorderState.RECORDING || length <= 0) return
    require(length <= bytes.size) { "length $length exceeds buffer ${bytes.size}" }
    val gate = vad
    if (gate == null) {
      writeAudio(bytes, 0, length)
      return
    }
    gate.onPcm(bytes, 0, length) { output -> handleVadOutput(output) }
  }

  private fun writeAudio(bytes: ByteArray, offset: Int, length: Int) {
    if (length <= 0) return
    openSegmentIfNeeded()
    var position = offset
    var remaining = length
    while (remaining > 0) {
      val budget = config.segmentBytes
      val room = budget - segmentBytes
      if (room <= 0L) {
        rotateSegment()
        continue
      }
      val take = minOf(remaining.toLong(), room).toInt()
      sink.onAudio(bytes, position, take)
      position += take
      remaining -= take
      segmentBytes += take
      if (segmentBytes >= budget) {
        rotateSegment()
      }
    }
  }

  private fun handleVadOutput(output: VadOutput) {
    when (output) {
      is VadOutput.Open -> {
        openGatedSegment(preRollBytes = output.preRoll.size)
        writeAudio(output.preRoll, 0, output.preRoll.size)
      }
      is VadOutput.Append -> {
        if (segmentId == null) openGatedSegment(preRollBytes = 0)
        writeAudio(output.pcm, 0, output.pcm.size)
      }
      is VadOutput.Close -> closeGatedSegment(discard = output.discard)
    }
  }

  /** Speech opened a segment at wall-clock [now] minus the [preRollBytes] written ahead of it. */
  private fun openGatedSegment(preRollBytes: Int) {
    if (segmentId != null) return
    val startedAtMs = clock.nowMs() - bytesToMs(preRollBytes.toLong())
    emitGap(startedAtMs)
    beginSegment(
      startedAtMs = startedAtMs,
      prevGapMs = lastEndedAtMs?.let { maxOf(0L, startedAtMs - it) },
      interruptionBefore = InterruptionBefore.NONE,
    )
    openSegmentIfNeeded()
  }

  private fun closeGatedSegment(discard: Boolean) {
    // The gate only knows the audio it counted itself. Switching VAD on in the middle of a segment
    // resets the gate to zero bytes while this engine already holds minutes of audio, so the
    // discard decision has to come from the engine's own byte count (issue #11 K2).
    val discardSegment = discard && segmentBytes < gateMinSegmentBytes()
    val id = segmentId
    val info = id?.let {
      SegmentInfo(
        segmentId = it,
        startedAtMs = segmentStartedAtMs,
        durationMs = bytesToMs(segmentBytes),
        prevGapMs = segmentPrevGapMs,
        interruptionBefore = segmentInterruption,
        gated = segmentGated,
      )
    }
    resetOpenSegment()
    val endedAtMs = clock.nowMs()
    if (info != null) {
      if (discardSegment) sink.onSegmentDiscarded(info) else sink.onSegmentClosed(info)
    }
    lastEndedAtMs = endedAtMs
    openGap(endedAtMs, GapReason.SILENT)
  }

  /** The shortest segment the gate is allowed to drop, in engine bytes; 0 without a gate. */
  private fun gateMinSegmentBytes(): Long {
    val minMs = vad?.config?.minSegmentMs ?: return 0L
    return minMs * config.bytesPerSecond / 1000L
  }

  private fun openGap(atMs: Long, reason: GapReason?) {
    if (reason == null) return
    if (gapOpenAtMs == null) gapOpenAtMs = atMs
    gapOpenReason = reason
  }

  private fun emitGap(endedAtMs: Long) {
    val startedAtMs = gapOpenAtMs
    val reason = gapOpenReason
    gapOpenAtMs = null
    gapOpenReason = null
    if (startedAtMs == null || reason == null) return
    if (endedAtMs <= startedAtMs) return
    sink.onGap(GapRecord(startedAtMs, endedAtMs, reason))
  }

  private fun clearGap() {
    gapOpenAtMs = null
    gapOpenReason = null
  }

  private fun gapReasonFor(reason: InterruptionBefore): GapReason? = when (reason) {
    InterruptionBefore.PAUSE, InterruptionBefore.PLAYBACK -> GapReason.PAUSE
    InterruptionBefore.CALL -> GapReason.CALL
    InterruptionBefore.FOCUS_LOSS -> GapReason.FOCUS_LOSS
    InterruptionBefore.SYSTEM_SILENCED -> GapReason.SYSTEM_SILENCED
    InterruptionBefore.UNKNOWN -> GapReason.UNKNOWN
    InterruptionBefore.PERMISSION -> GapReason.PERMISSION
    InterruptionBefore.NONE -> null
  }

  @Synchronized
  fun currentSegmentDurationMs(): Long =
    if (state == RecorderState.RECORDING) bytesToMs(segmentBytes) else 0L

  /** Real active wall-clock time since this session started, excluding all pauses and gaps. */
  @Synchronized
  fun sessionElapsedMs(nowMs: Long): Long {
    val active = sessionActiveSinceMs?.let { maxOf(0L, nowMs - it) } ?: 0L
    return sessionElapsedBaseMs + active
  }

  /**
   * Hands out the wall-clock stretches recorded since the previous call, including the active
   * stretch up to [nowMs] while still recording. Status snapshots persist these into the daily
   * stats so the total moves even in a silent room and survives a cold start.
   */
  @Synchronized
  fun drainRecordedIntervals(nowMs: Long): List<RecordedInterval> {
    val since = activeSinceMs
    if (since != null && nowMs > since) {
      pendingRecordedIntervals += RecordedInterval(since, nowMs)
      activeSinceMs = nowMs
    }
    if (pendingRecordedIntervals.isEmpty()) return emptyList()
    val drained = pendingRecordedIntervals.toList()
    pendingRecordedIntervals.clear()
    return drained
  }

  private fun commitActiveRecording(nowMs: Long) {
    val since = activeSinceMs ?: return
    activeSinceMs = null
    if (nowMs > since) pendingRecordedIntervals += RecordedInterval(since, nowMs)
  }

  private fun endSessionActive(nowMs: Long) {
    val since = sessionActiveSinceMs ?: return
    sessionActiveSinceMs = null
    if (nowMs > since) sessionElapsedBaseMs += nowMs - since
  }

  private fun rotateSegment() {
    val endedAtMs = segmentStartedAtMs + bytesToMs(segmentBytes)
    closeOpenSegment(endedAtMs)
    beginSegment(
      startedAtMs = endedAtMs,
      prevGapMs = 0L,
      interruptionBefore = InterruptionBefore.NONE,
    )
    openSegmentIfNeeded()
  }

  private fun openSegmentIfNeeded() {
    if (segmentId != null) return
    val id = segmentIdGenerator.next()
    segmentId = id
    // The trigger is decided when the segment opens: the VAD gate opened it, or audio was written
    // continuously with the gate off (docs/04 4.2 `X-Xpin-Trigger`).
    segmentGated = vad?.enabled == true
    sink.onSegmentStarted(
      SegmentInfo(
        segmentId = id,
        startedAtMs = segmentStartedAtMs,
        durationMs = 0L,
        prevGapMs = segmentPrevGapMs,
        interruptionBefore = segmentInterruption,
        gated = segmentGated,
      ),
    )
  }

  private fun closeOpenSegment(endedAtMs: Long) {
    val id = segmentId
    if (id != null) {
      sink.onSegmentClosed(
        SegmentInfo(
          segmentId = id,
          startedAtMs = segmentStartedAtMs,
          durationMs = bytesToMs(segmentBytes),
          prevGapMs = segmentPrevGapMs,
          interruptionBefore = segmentInterruption,
          gated = segmentGated,
        ),
      )
    }
    lastEndedAtMs = endedAtMs
    resetOpenSegment()
  }

  private fun beginSegment(
    startedAtMs: Long,
    prevGapMs: Long?,
    interruptionBefore: InterruptionBefore,
  ) {
    segmentId = null
    segmentStartedAtMs = startedAtMs
    segmentPrevGapMs = prevGapMs
    segmentInterruption = interruptionBefore
    segmentBytes = 0L
  }

  private fun resetOpenSegment() {
    segmentId = null
    segmentBytes = 0L
    segmentGated = false
    segmentPrevGapMs = null
    segmentInterruption = InterruptionBefore.NONE
  }

  private fun bytesToMs(bytes: Long): Long = bytes * 1000L / config.bytesPerSecond
}
