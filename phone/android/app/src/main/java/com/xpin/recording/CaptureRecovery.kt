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
) {
  /** How many restarts this session has used so far. */
  var restartsUsed: Int = 0
    private set

  /** A manual pause, resume or a new session gives the restart budget back. */
  fun reset() {
    restartsUsed = 0
  }

  /**
   * Pauses the recording and schedules one restart. Returns false when the phone was not recording
   * (manual pause or stop) or when the restart budget for this session is used up.
   */
  fun onCaptureFailed(): Boolean {
    if (!engine.pause(InterruptionBefore.FOCUS_LOSS)) return false
    onStateChanged()
    if (restartsUsed >= maxRestarts) return false
    restartsUsed += 1
    scheduleRestart(restartDelayMs) { restartIfStillPaused() }
    return true
  }

  private fun restartIfStillPaused() {
    if (engine.state != RecorderState.PAUSED) return
    if (engine.pauseReason != InterruptionBefore.FOCUS_LOSS) return
    onRestart()
    engine.resume()
    onStateChanged()
  }

  companion object {
    const val RESTART_DELAY_MS = 30_000L
    const val DEFAULT_MAX_RESTARTS = 3
  }
}
