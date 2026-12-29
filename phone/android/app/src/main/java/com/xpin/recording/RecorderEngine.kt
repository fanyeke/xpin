package com.xpin.recording

/** Receives the segment lifecycle; the service wires it to files, stats, upload and notifications. */
interface SegmentSink {
  fun onSegmentStarted(info: SegmentInfo)

  fun onAudio(bytes: ByteArray, offset: Int, length: Int)

  fun onSegmentClosed(info: SegmentInfo)
}

/**
 * Pure recording state machine. Segment boundaries are decided by audio sample count (exact WAV
 * length); wall-clock timestamps and pause gaps come from the injected [Clock].
 *
 * Segments are opened lazily on their first audio frame, so a pause/stop without any audio never
 * leaves an empty file behind.
 */
class RecorderEngine(
  private val config: RecorderConfig,
  private val clock: Clock,
  private val segmentIdGenerator: SegmentIdGenerator,
  private val sink: SegmentSink,
) {
  var state: RecorderState = RecorderState.IDLE
    private set

  var pauseReason: InterruptionBefore? = null
    private set

  private var segmentId: String? = null
  private var segmentStartedAtMs: Long = 0L
  private var segmentPrevGapMs: Long? = null
  private var segmentInterruption: InterruptionBefore = InterruptionBefore.NONE
  private var segmentBytes: Long = 0L
  private var lastEndedAtMs: Long? = null

  @Synchronized
  fun start(): Boolean {
    if (state == RecorderState.RECORDING || state == RecorderState.PAUSED) return false
    lastEndedAtMs = null
    pauseReason = null
    resetOpenSegment()
    beginSegment(
      startedAtMs = clock.nowMs(),
      prevGapMs = null,
      interruptionBefore = InterruptionBefore.NONE,
    )
    state = RecorderState.RECORDING
    return true
  }

  @Synchronized
  fun pause(reason: InterruptionBefore = InterruptionBefore.PAUSE): Boolean {
    if (state != RecorderState.RECORDING) return false
    if (reason == InterruptionBefore.NONE) return false
    closeOpenSegment(clock.nowMs())
    pauseReason = reason
    state = RecorderState.PAUSED
    return true
  }

  @Synchronized
  fun resume(): Boolean {
    if (state != RecorderState.PAUSED) return false
    val reason = pauseReason ?: InterruptionBefore.PAUSE
    val now = clock.nowMs()
    val gap = lastEndedAtMs?.let { maxOf(0L, now - it) }
    resetOpenSegment()
    beginSegment(startedAtMs = now, prevGapMs = gap, interruptionBefore = reason)
    pauseReason = null
    state = RecorderState.RECORDING
    return true
  }

  @Synchronized
  fun stop(): Boolean {
    if (state != RecorderState.RECORDING && state != RecorderState.PAUSED) return false
    if (state == RecorderState.RECORDING) closeOpenSegment(clock.nowMs())
    resetOpenSegment()
    lastEndedAtMs = null
    pauseReason = null
    state = RecorderState.STOPPED
    return true
  }

  @Synchronized
  fun onFocusLost(): Boolean {
    if (state != RecorderState.RECORDING) return false
    return pause(InterruptionBefore.CALL)
  }

  @Synchronized
  fun onFocusGained(): Boolean {
    if (state != RecorderState.PAUSED) return false
    val reason = pauseReason ?: return false
    if (reason == InterruptionBefore.PAUSE) return false
    return resume()
  }

  @Synchronized
  fun onAudioFrame(bytes: ByteArray, length: Int) {
    if (state != RecorderState.RECORDING || length <= 0) return
    require(length <= bytes.size) { "length $length exceeds buffer ${bytes.size}" }
    openSegmentIfNeeded()
    var offset = 0
    var remaining = length
    while (remaining > 0) {
      val budget = config.segmentBytes
      val room = budget - segmentBytes
      if (room <= 0L) {
        rotateSegment()
        continue
      }
      val take = minOf(remaining.toLong(), room).toInt()
      sink.onAudio(bytes, offset, take)
      offset += take
      remaining -= take
      segmentBytes += take
      if (segmentBytes >= budget) {
        rotateSegment()
      }
    }
  }

  @Synchronized
  fun currentSegmentDurationMs(): Long =
    if (state == RecorderState.RECORDING) bytesToMs(segmentBytes) else 0L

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
    sink.onSegmentStarted(
      SegmentInfo(
        segmentId = id,
        startedAtMs = segmentStartedAtMs,
        durationMs = 0L,
        prevGapMs = segmentPrevGapMs,
        interruptionBefore = segmentInterruption,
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
    segmentPrevGapMs = null
    segmentInterruption = InterruptionBefore.NONE
  }

  private fun bytesToMs(bytes: Long): Long = bytes * 1000L / config.bytesPerSecond
}
