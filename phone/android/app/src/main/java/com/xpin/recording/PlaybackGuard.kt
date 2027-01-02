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
  private var ownsPause = false

  /** Returns true when this call paused an actively recording engine. */
  fun onPlaybackStarted(): Boolean {
    manualPauseDuringPlayback = false
    resumeRequested = false
    ownsPause = false
    val current = engine() ?: return false
    val wasRecording = current.state == RecorderState.RECORDING
    // Even when capture failure or a call already paused the session, add PLAYBACK as a blocker
    // so a queued recovery retry cannot reopen the microphone while the speaker is playing.
    current.pause(InterruptionBefore.PLAYBACK)
    ownsPause = wasRecording
    return ownsPause
  }

  /** The user tapped pause while playback had already paused the engine: stay paused afterwards. */
  fun onManualPause() {
    val current = engine() ?: return
    if (current.hasBlocker(InterruptionBefore.PLAYBACK) || current.pauseReason == InterruptionBefore.PLAYBACK) {
      manualPauseDuringPlayback = true
      current.pause(InterruptionBefore.PAUSE)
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
    val owned = ownsPause
    reset()
    current.removeBlocker(InterruptionBefore.PLAYBACK)
    if (current.state != RecorderState.PAUSED) return false
    if (requested && !manual) return current.resume()
    if (manual) return false
    if (!owned) return false
    val otherBlockers = current.activeBlockers
    if (otherBlockers.isNotEmpty()) return false
    return current.resume()
  }

  private fun reset() {
    manualPauseDuringPlayback = false
    resumeRequested = false
    ownsPause = false
  }
}
