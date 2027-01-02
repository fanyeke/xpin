package com.xpin.recording

/**
 * What happens when the capture thread ends by itself (docs/04 3.5, `AudioRecord` error): the
 * engine pauses with reason `focus-loss`, so the status and the ongoing notification stop saying
 * "录音中" and the missing audio becomes one gap, and capture is restarted 30 s later.
 *
 * The restart is bounded: at most [maxRestarts] per session, so a phone whose microphone is gone
 * for good stops retrying instead of looping forever. A manual pause or stop leaves the engine out
 * of [RecorderState.RECORDING], which is why nothing here touches it.
 */
class CaptureRecovery(
  private val engine: RecorderEngine,
  private val onRestart: () -> Unit,
  private val scheduleRestart: (delayMs: Long, task: () -> Unit) -> Unit,
  private val onStateChanged: () -> Unit = {},
  private val maxRestarts: Int = DEFAULT_MAX_RESTARTS,
  private val restartDelayMs: Long = RESTART_DELAY_MS,
  private val permissionGranted: () -> Boolean = { true },
) {
  /** How many restarts this session has used so far. */
  var restartsUsed: Int = 0
    private set

  /** True after the bounded retry budget is exhausted; the user must retry explicitly. */
  var recoveryFailed: Boolean = false
    private set

  /** A restart is scheduled or waiting for blockers to clear. */
  var awaitingRetry: Boolean = false
    private set

  /** The scheduled delay elapsed; blockers may still keep capture paused. */
  var retryDue: Boolean = false
    private set

  private var generation: Int = 0

  /** A manual resume or a new session gives the restart budget back. */
  fun reset() {
    generation += 1
    restartsUsed = 0
    recoveryFailed = false
    awaitingRetry = false
    retryDue = false
  }

  /** A manual pause or stop cancels pending retries; the user's choice always wins. */
  fun onUserPaused() {
    generation += 1
    recoveryFailed = false
    awaitingRetry = false
    retryDue = false
  }

  fun onCancelled() = onUserPaused()

  /** Capture resumed through another path (for example focus gain): stale retries become no-ops. */
  fun onExternalResume() {
    generation += 1
    recoveryFailed = false
    awaitingRetry = false
    retryDue = false
  }

  /**
   * Pauses the recording and schedules one restart. Returns false when the phone was not recording,
   * when permission is missing (no retry loop), or when the restart budget is used up.
   */
  fun onCaptureFailed(): Boolean {
    if (engine.state != RecorderState.RECORDING) return false
    if (!permissionGranted()) {
      engine.onPermissionLost()
      generation += 1
      recoveryFailed = false
      awaitingRetry = false
      retryDue = false
      onStateChanged()
      return false
    }
    if (!engine.pause(InterruptionBefore.FOCUS_LOSS)) return false
    onStateChanged()
    if (restartsUsed >= maxRestarts) {
      recoveryFailed = true
      awaitingRetry = false
      retryDue = false
      onStateChanged()
      return false
    }
    restartsUsed += 1
    recoveryFailed = false
    awaitingRetry = true
    retryDue = false
    val taskGeneration = generation
    scheduleRestart(delayForAttempt(restartsUsed)) { onRetryDue(taskGeneration) }
    return true
  }

  /** A blocker released; if the backoff already elapsed and nothing blocks, resume now. */
  fun onBlockerChanged(): Boolean = tryResume()

  fun delayForAttempt(attempt: Int): Long {
    val shift = (attempt - 1).coerceIn(0, 4)
    val scaled = restartDelayMs * (1L shl shift)
    val cap = maxOf(restartDelayMs, MAX_RESTART_DELAY_MS)
    return minOf(scaled, cap)
  }

  private fun onRetryDue(taskGeneration: Int) {
    if (taskGeneration != generation) return
    if (!awaitingRetry) return
    retryDue = true
    tryResume()
  }

  private fun tryResume(): Boolean {
    if (!awaitingRetry || !retryDue) return false
    if (!permissionGranted()) {
      engine.onPermissionLost()
      generation += 1
      recoveryFailed = false
      awaitingRetry = false
      retryDue = false
      onStateChanged()
      return false
    }
    if (engine.state != RecorderState.PAUSED) return false
    if (!engine.hasBlocker(InterruptionBefore.FOCUS_LOSS)) return false
    if (!engine.resumeFromRecovery()) return false
    recoveryFailed = false
    awaitingRetry = false
    retryDue = false
    onRestart()
    onStateChanged()
    return true
  }

  companion object {
    const val RESTART_DELAY_MS = 30_000L
    const val MAX_RESTART_DELAY_MS = 120_000L
    const val DEFAULT_MAX_RESTARTS = 3
  }
}
