package com.xpin.recording

/**
 * Serial controller for REC-03 system capture restriction, bounded probes and automatic recovery.
 *
 * Every timer/callback is generation-guarded so an earlier callback and a later probe timer (or the
 * reverse) are idempotent, and pause/stop always invalidate pending probes. Automatic retry only
 * runs after a credible release callback or the bounded hidden-OEM backoff when no other blocker
 * exists, and it requires the new own AudioRecord session to confirm AVAILABLE. Missing-own-config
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
  private var recoveryDue: Boolean = false
  private var recoveryDelayMs: Long = 0L
  private var awaitingRelease: Boolean = false
  private var blockingSessions: Set<Int> = emptySet()
  private var blockedByMute: Boolean = false

  var autoAttemptsUsed: Int = 0
    private set

  /** Automatic recovery exhausted its finite budget; only explicit retry/stop remains. */
  var recoveryExhausted: Boolean = false
    private set

  val isProbeInFlight: Boolean get() = probeInFlight
  val isAwaitingRelease: Boolean get() = awaitingRelease
  val isRecoveryDue: Boolean get() = recoveryDue

  /** A new recording session started; schedule one non-blocking monitor probe. */
  fun onRecordingStarted() {
    resetRecoveryState()
    scheduleMonitor()
  }

  /** Capture resumed through focus/playback/capture recovery; reset and monitor again. */
  fun onCaptureResumed() {
    resetRecoveryState()
    scheduleMonitor()
  }

  /** Manual pause or permission loss cancels probes and prevents automatic recovery. */
  fun onUserPaused() {
    generation++
    probeInFlight = false
    probeKind = null
    autoProbePending = false
    recoveryDue = false
    recoveryDelayMs = 0L
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
    recoveryExhausted = false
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
    generation++
    autoProbePending = false
    recoveryDue = false
    recoveryDelayMs = 0L
    recoveryExhausted = false
    startProbe(ProbeKind.EXPLICIT)
    return true
  }

  /**
   * A service callback removed the last non-system blocker (focus gain / playback end). Re-evaluate
   * a remembered credible release or pending hidden-OEM backoff once only SYSTEM_SILENCED remains.
   */
  fun onBlockersChanged() {
    if (probeInFlight || autoProbePending) return
    if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) return
    if (engine.activeBlockers != setOf(InterruptionBefore.SYSTEM_SILENCED)) return
    if (recoveryDue) {
      val delay = if (recoveryDelayMs > 0L) recoveryDelayMs else autoProbeDelayMs
      recoveryDue = false
      requestAutoRecovery(delay)
    }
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

  private fun resetRecoveryState() {
    autoAttemptsUsed = 0
    recoveryExhausted = false
    recoveryDue = false
    recoveryDelayMs = 0L
    autoProbePending = false
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
  }

  private fun scheduleMonitor() {
    val gen = ++generation
    probeInFlight = false
    probeKind = null
    autoProbePending = false
    recoveryDue = false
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
    recoveryDue = false
    recoveryDelayMs = 0L
    if (kind == ProbeKind.AUTO) autoAttemptsUsed++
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
    recoveryExhausted = false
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
      onCaptureStop()
      maybeScheduleHiddenFallback(eval)
    } else {
      awaitingRelease = false
      onCaptureStop()
      if (engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
        // Inconclusive/unsupported probe cannot promise automatic recovery: surface manual retry.
        recoveryExhausted = true
      }
    }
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
          recoveryDue = false
          recoveryDelayMs = 0L
          engine.applySystemCapture(SystemCaptureState.SILENCED)
          beginWaitingRelease(eval)
          autoAttemptsUsed = 0
          recoveryExhausted = false
          onCaptureStop()
          maybeScheduleHiddenFallback(eval)
        } else if (engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
          if (eval.ownSessionMatched) {
            beginWaitingRelease(eval)
            maybeScheduleHiddenFallback(eval)
          }
        }
      }
      SystemCaptureState.AVAILABLE -> {
        if (engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED) && eval.ownSessionMatched) {
          generation++
          expectingReleaseCleanup()
          recoveryExhausted = false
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
          awaitingRelease = false
          requestAutoRecovery(autoProbeDelayMs)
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

  /**
   * Hidden OEMs may report our client silenced without exposing a competing session or mute.
   * Use a conservative finite increasing backoff instead of rapid polling; pause/stop cancels it.
   */
  private fun maybeScheduleHiddenFallback(eval: SystemCaptureEvaluation) {
    if (eval.otherSessionIds.isNotEmpty() || eval.microphoneMuted == true) return
    if (probeInFlight || autoProbePending || recoveryDue) return
    if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) return
    if (autoAttemptsUsed >= maxAutoAttempts) {
      markExhausted()
      return
    }
    requestAutoRecovery(fallbackDelayForAttempt(autoAttemptsUsed + 1))
  }

  private fun requestAutoRecovery(delayMs: Long) {
    if (probeInFlight) return
    if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
      recoveryDue = false
      autoProbePending = false
      return
    }
    if (autoAttemptsUsed >= maxAutoAttempts) {
      markExhausted()
      onStateChanged()
      return
    }
    if (engine.activeBlockers != setOf(InterruptionBefore.SYSTEM_SILENCED)) {
      // Remember a credible release or fallback due while CALL/PLAYBACK/etc. still blocks; the
      // service's blocker-change callbacks re-evaluate once only the system blocker remains.
      generation++
      autoProbePending = false
      recoveryDue = true
      recoveryDelayMs = delayMs
      awaitingRelease = false
      onStateChanged()
      return
    }
    val gen = ++generation
    autoProbePending = true
    recoveryDue = false
    recoveryDelayMs = delayMs
    awaitingRelease = false
    scheduleProbe(delayMs) {
      if (gen != generation || !autoProbePending) return@scheduleProbe
      autoProbePending = false
      if (!engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) return@scheduleProbe
      if (engine.activeBlockers != setOf(InterruptionBefore.SYSTEM_SILENCED)) {
        recoveryDue = true
        recoveryDelayMs = delayMs
        onStateChanged()
        return@scheduleProbe
      }
      if (autoAttemptsUsed >= maxAutoAttempts) {
        markExhausted()
        onStateChanged()
        return@scheduleProbe
      }
      startProbe(ProbeKind.AUTO)
    }
    onStateChanged()
  }

  private fun markExhausted() {
    generation++
    autoProbePending = false
    recoveryDue = false
    recoveryDelayMs = 0L
    awaitingRelease = false
    recoveryExhausted = true
  }

  private fun expectingReleaseCleanup() {
    awaitingRelease = false
    blockingSessions = emptySet()
    blockedByMute = false
    recoveryDue = false
    recoveryDelayMs = 0L
    autoProbePending = false
  }

  fun fallbackDelayForAttempt(attempt: Int): Long {
    val shift = (attempt - 1).coerceIn(0, 4)
    val scaled = FALLBACK_BASE_DELAY_MS * (1L shl shift)
    return minOf(scaled, FALLBACK_MAX_DELAY_MS)
  }

  companion object {
    const val PROBE_DELAY_MS = 300L
    const val AUTO_PROBE_DELAY_MS = 500L
    const val FALLBACK_BASE_DELAY_MS = 30_000L
    const val FALLBACK_MAX_DELAY_MS = 120_000L
    const val DEFAULT_MAX_AUTO_ATTEMPTS = 3
  }
}
