package com.xpin.recording

/**
 * Keeps evidence playback from feeding back into the microphone. Starting playback pauses an
 * actively recording engine with [InterruptionBefore.PLAYBACK]; when playback ends only that
 * playback pause is resumed. A session already paused by the user, a call or focus loss is never
 * resumed here, and a manual pause requested while playback was active cancels the automatic resume.
 */
class PlaybackGuard(private val engine: () -> RecorderEngine?) {
  private var manualPauseDuringPlayback = false
  private var resumeRequested = false

  /** Returns true when this call paused an actively recording engine. */
  fun onPlaybackStarted(): Boolean {
    manualPauseDuringPlayback = false
    resumeRequested = false
    val current = engine() ?: return false
    if (current.state != RecorderState.RECORDING) return false
    return current.pause(InterruptionBefore.PLAYBACK)
  }

  /** The user tapped pause while playback had already paused the engine: stay paused afterwards. */
  fun onManualPause() {
    val current = engine() ?: return
    if (current.state == RecorderState.PAUSED && current.pauseReason == InterruptionBefore.PLAYBACK) {
      manualPauseDuringPlayback = true
    }
  }

  /** The user explicitly asked to resume recording while playback was still active. */
  fun onResumeRequested() {
    resumeRequested = true
  }

  /** Returns true when this call resumed the recording it paused for playback. */
  fun onPlaybackEnded(): Boolean {
    val current = engine() ?: run {
      reset()
      return false
    }
    val manual = manualPauseDuringPlayback
    val requested = resumeRequested
    reset()
    if (current.state != RecorderState.PAUSED) return false
    if (manual) return false
    if (!requested && current.pauseReason != InterruptionBefore.PLAYBACK) return false
    return current.resume()
  }

  private fun reset() {
    manualPauseDuringPlayback = false
    resumeRequested = false
  }
}
