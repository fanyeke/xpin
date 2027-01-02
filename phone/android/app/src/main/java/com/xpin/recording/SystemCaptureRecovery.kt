package com.xpin.recording

/**
 * Serial controller for REC-03 system capture restriction, bounded probes and automatic recovery.
 *
 * Every timer/callback is generation-guarded so an earlier callback and a later probe timer (or the
 * reverse) are idempotent, and pause/stop always invalidate pending probes. Automatic retry only
 * runs after a credible release callback when no other blocker exists, uses a bounded attempt
 * budget, and requires the new own AudioRecord session to confirm AVAILABLE. Missing-own-config
 * callbacks are never interpreted as AVAILABLE.
 */
class SystemCaptureRecovery(
  private val engine: RecorderEngine,
  private val ownSessionId: () -> Int?,
  private val evaluateNow: () -> SystemCaptureEvaluation,
  private val scheduleProbe: (delayMs: Long, task: () -> Unit) -> Unit,
  private val onCaptureStart: () -> Unit,
  private val onCaptureStop: () -> Unit,
  private val onResumed: () -> Unit = {},
  private val onSystemState: (SystemCaptureState) -> Unit = {},
  private val onStateChanged: () -> Unit = {},
  private val probeDelayMs: Long = PROBE_DELAY_MS,
  private val autoProbeDelayMs: Long = AUTO_PROBE_DELAY_MS,
  private val maxAutoAttempts: Int = DEFAULT_MAX_AUTO_ATTEMPTS,
) {
  private enum class ProbeKind { MONITOR, EXPLICIT, AUTO }

  private var generation: Long = 0L
  private var probeInFlight: Boolean = false
  private var probeKind: ProbeKind? = null
  private var autoProbePending: Boolean = false
  private var awaitingRelease: Boolean = false
  private var blockingSessions: Set<Int> = emptySet()
  private var blockedByMute: Boolean = false

  var autoAttemptsUsed: Int = 0
    private set

  val isProbeInFlight: Boolean get() = probeInFlight
  val isAwaitingRelease: Boolean get() = awaitingRelease

  /** A new recording session started; schedule one non-blocking monitor probe. */
  fun onRecordingStarted() {
    autoAttemptsUsed = 0
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
    scheduleMonitor()
  }

  /** Capture resumed through focus/playback/capture recovery; reset and monitor again. */
  fun onCaptureResumed() {
    autoAttemptsUsed = 0
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
    scheduleMonitor()
  }

  /** Manual pause or permission loss cancels probes and prevents automatic recovery. */
  fun onUserPaused() {
    generation++
    probeInFlight = false
    probeKind = null
    autoProbePending = false
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
  }

  fun onUserStopped() {
    onUserPaused()
    autoAttemptsUsed = 0
  }

  /**
   * Explicit user resume. Never clears an active system blocker by itself; starts one probe capture
   * to obtain our own session/config when no call/playback blocker holds capture. If a probe is
   * already in flight, promote it to explicit instead of grabbing again.
   */
  fun onExplicitRetry(): Boolean {
    if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
      val resumed = engine.resume()
      if (resumed) onResumed()
      onStateChanged()
      return resumed
    }
    if (engine.hasBlocker(InterruptionBefore.CALL) ||
      engine.hasBlocker(InterruptionBefore.PLAYBACK)
    ) {
      onStateChanged()
      return false
    }
    if (probeInFlight) {
      probeKind = ProbeKind.EXPLICIT
      return true
    }
    autoProbePending = false
    startProbe(ProbeKind.EXPLICIT)
    return true
  }

  fun onConfigChanged(signals: SystemCaptureSignals) {
    val eval = SystemCaptureEvaluator.evaluateDetailed(signals)
    onSystemState(eval.state)
    if (probeInFlight) {
      handleProbeObservation(eval, fromTimer = false)
    } else {
      handleObservation(eval)
    }
    onStateChanged()
  }

  private fun scheduleMonitor() {
    generation++
    probeInFlight = false
    probeKind = null
    autoProbePending = false
    val gen = ++generation
    scheduleProbe(probeDelayMs) {
      if (gen != generation) return@scheduleProbe
      val eval = evaluateNow()
      onSystemState(eval.state)
      if (!probeInFlight) handleObservation(eval)
      onStateChanged()
    }
  }

  private fun startProbe(kind: ProbeKind) {
    val gen = ++generation
    probeInFlight = true
    probeKind = kind
    autoProbePending = false
    awaitingRelease = false
    onCaptureStart()
    scheduleProbe(probeDelayMs) {
      if (gen != generation || !probeInFlight) return@scheduleProbe
      val eval = evaluateNow()
      onSystemState(eval.state)
      handleProbeObservation(eval, fromTimer = true)
    }
    onStateChanged()
  }

  private fun handleProbeObservation(eval: SystemCaptureEvaluation, fromTimer: Boolean) {
    if (!probeInFlight) return
    if (!eval.ownSessionMatched) {
      // Callbacks may arrive before our new AudioRecord is listed; wait for the timer. A timer
      // that still cannot see our own config fails this bounded probe rather than guessing.
      if (fromTimer) failProbe(eval)
      return
    }
    val unsupportedMuteRelease = !eval.clientSilencedSupported &&
      eval.microphoneMuted == false &&
      blockedByMute
    when (eval.state) {
      SystemCaptureState.AVAILABLE -> completeProbeSuccess()
      SystemCaptureState.SILENCED -> failProbe(eval)
      SystemCaptureState.UNKNOWN -> {
        if (unsupportedMuteRelease) {
          completeProbeSuccess()
        } else if (fromTimer) {
          failProbe(eval)
        }
      }
    }
  }

  private fun completeProbeSuccess() {
    if (!probeInFlight) return
    val kind = probeKind
    probeInFlight = false
    probeKind = null
    generation++
    expectingReleaseCleanup()
    autoAttemptsUsed = 0
    engine.confirmSystemRelease()
    val resumed = if (kind == ProbeKind.EXPLICIT) {
      engine.resume()
    } else {
      engine.resumeIfUnblocked()
    }
    if (resumed) {
      onResumed()
    } else {
      onCaptureStop()
    }
    onStateChanged()
  }

  private fun failProbe(eval: SystemCaptureEvaluation) {
    if (!probeInFlight) return
    probeInFlight = false
    probeKind = null
    generation++
    if (eval.state == SystemCaptureState.SILENCED && eval.ownSessionMatched) {
      beginWaitingRelease(eval)
    } else {
      awaitingRelease = false
    }
    onCaptureStop()
    onStateChanged()
  }

  private fun handleObservation(eval: SystemCaptureEvaluation) {
    when (eval.state) {
      SystemCaptureState.SILENCED -> {
        if (engine.state == RecorderState.RECORDING) {
          generation++
          probeInFlight = false
          probeKind = null
          autoProbePending = false
          engine.applySystemCapture(SystemCaptureState.SILENCED)
          beginWaitingRelease(eval)
          autoAttemptsUsed = 0
          onCaptureStop()
        } else if (engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
          if (eval.ownSessionMatched) beginWaitingRelease(eval)
        }
      }
      SystemCaptureState.AVAILABLE -> {
        if (engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED) && eval.ownSessionMatched) {
          generation++
          expectingReleaseCleanup()
          engine.confirmSystemRelease()
          if (engine.resumeIfUnblocked()) onResumed() else onCaptureStop()
        }
      }
      SystemCaptureState.UNKNOWN -> {
        if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED) || !awaitingRelease) return
        val unsupportedMuteRelease = eval.ownSessionMatched &&
          !eval.clientSilencedSupported &&
          eval.microphoneMuted == false &&
          blockedByMute
        if (unsupportedMuteRelease || credibleRelease(eval)) {
          scheduleAutoProbe()
        }
      }
    }
  }

  private fun beginWaitingRelease(eval: SystemCaptureEvaluation) {
    awaitingRelease = true
    blockedByMute = eval.microphoneMuted == true
    blockingSessions = eval.otherSessionIds
  }

  private fun credibleRelease(eval: SystemCaptureEvaluation): Boolean {
    if (!awaitingRelease) return false
    if (eval.microphoneMuted == true) return false
    val muteReleased = blockedByMute && eval.microphoneMuted == false
    val blockersReleased = blockingSessions.isNotEmpty() &&
      eval.otherSessionIds.none { it in blockingSessions }
    return muteReleased || blockersReleased
  }

  private fun scheduleAutoProbe() {
    if (probeInFlight || autoProbePending) return
    if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) return
    if (engine.activeBlockers != setOf(InterruptionBefore.SYSTEM_SILENCED)) return
    if (autoAttemptsUsed >= maxAutoAttempts) return
    autoAttemptsUsed++
    autoProbePending = true
    awaitingRelease = false
    val gen = ++generation
    scheduleProbe(autoProbeDelayMs) {
      if (gen != generation || !autoProbePending) return@scheduleProbe
      autoProbePending = false
      if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) return@scheduleProbe
      if (engine.activeBlockers != setOf(InterruptionBefore.SYSTEM_SILENCED)) {
        onStateChanged()
        return@scheduleProbe
      }
      startProbe(ProbeKind.AUTO)
    }
    onStateChanged()
  }

  private fun expectingReleaseCleanup() {
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
  }

  companion object {
    const val PROBE_DELAY_MS = 300L
    const val AUTO_PROBE_DELAY_MS = 500L
    const val DEFAULT_MAX_AUTO_ATTEMPTS = 3
  }
}
