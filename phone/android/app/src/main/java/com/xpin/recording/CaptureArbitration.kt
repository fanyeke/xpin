package com.xpin.recording

/**
 * What the platform currently says about our microphone. A quiet room still delivers positive PCM
 * frames while the OS can silence them; only a credible platform signal for our own current
 * AudioRecord session may move this state. Missing own config or an unsupported API stays
 * [UNKNOWN], never a guessed AVAILABLE or SILENCED from other apps' recordings.
 */
enum class SystemCaptureState { AVAILABLE, SILENCED, UNKNOWN }

/** One active platform recording configuration, flattened so the decision logic is JVM-testable. */
data class OwnAudioRecordingConfig(
  val clientAudioSessionId: Int,
  /** `AudioRecordingConfiguration.isClientSilenced` only exists on API 29+; null on older APIs. */
  val clientSilenced: Boolean? = null,
)

data class SystemCaptureSignals(
  /** Audio session of our current live AudioRecord; null when capture is not running. */
  val ownSessionId: Int?,
  /** All active platform configs; only the entry matching [ownSessionId] may be inspected. */
  val activeConfigurations: List<OwnAudioRecordingConfig>,
  /** Platform microphone mute switch; null when unreadable. */
  val microphoneMute: Boolean?,
  /** Whether this platform exposes `AudioRecordingConfiguration.isClientSilenced` (API 29+). */
  val clientSilencedSupported: Boolean,
)

object SystemCaptureEvaluator {
  fun evaluate(signals: SystemCaptureSignals): SystemCaptureState {
    val ownId = signals.ownSessionId ?: return SystemCaptureState.UNKNOWN
    val own = signals.activeConfigurations.firstOrNull { it.clientAudioSessionId == ownId }
      ?: return SystemCaptureState.UNKNOWN
    if (signals.microphoneMute == true) return SystemCaptureState.SILENCED
    if (!signals.clientSilencedSupported) {
      // API 24-28 cannot report client silencing. Our own config exists and the mic is not muted;
      // keep supported capture available rather than trapping it in UNKNOWN.
      return if (signals.microphoneMute == false) {
        SystemCaptureState.AVAILABLE
      } else {
        SystemCaptureState.UNKNOWN
      }
    }
    return when (own.clientSilenced) {
      true -> SystemCaptureState.SILENCED
      false -> if (signals.microphoneMute == false) {
        SystemCaptureState.AVAILABLE
      } else {
        SystemCaptureState.UNKNOWN
      }
      null -> SystemCaptureState.UNKNOWN
    }
  }
}
