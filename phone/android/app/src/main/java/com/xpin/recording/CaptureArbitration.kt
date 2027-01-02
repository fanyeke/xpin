package com.xpin.recording

/**
 * What the platform currently says about our microphone. A quiet room still delivers positive PCM
 * frames while the OS can silence them; only platform signals (recording config callback and mute
 * state) may move this state. Anything unreadable stays [UNKNOWN] (G.3), never a guessed AVAILABLE.
 */
enum class SystemCaptureState { AVAILABLE, SILENCED, UNKNOWN }

data class SystemCaptureSignals(
  /** Whether the platform returned any active recording configuration for this app. */
  val hasActiveRecordingConfig: Boolean?,
  /** True when our client is reported silenced by another capture; null when unreadable. */
  val clientSilenced: Boolean?,
  /** True when the platform microphone mute switch is on; null when unreadable. */
  val microphoneMute: Boolean?,
)

object SystemCaptureEvaluator {
  fun evaluate(signals: SystemCaptureSignals): SystemCaptureState {
    if (signals.clientSilenced == true || signals.microphoneMute == true) {
      return SystemCaptureState.SILENCED
    }
    if (signals.hasActiveRecordingConfig == true &&
      signals.clientSilenced == false &&
      signals.microphoneMute == false
    ) {
      return SystemCaptureState.AVAILABLE
    }
    return SystemCaptureState.UNKNOWN
  }
}
