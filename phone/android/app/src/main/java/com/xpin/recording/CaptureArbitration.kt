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

data class SystemCaptureEvaluation(
  val state: SystemCaptureState,
  val ownSessionId: Int?,
  val ownSessionMatched: Boolean,
  val otherSessionIds: Set<Int>,
  val microphoneMuted: Boolean?,
  val clientSilencedSupported: Boolean,
)

object SystemCaptureEvaluator {
  fun evaluate(signals: SystemCaptureSignals): SystemCaptureState =
    evaluateDetailed(signals).state

  fun evaluateDetailed(signals: SystemCaptureSignals): SystemCaptureEvaluation {
    val ownId = signals.ownSessionId
    val own = ownId?.let { id ->
      signals.activeConfigurations.firstOrNull { it.clientAudioSessionId == id }
    }
    val otherIds = signals.activeConfigurations
      .map { it.clientAudioSessionId }
      .filter { it != ownId }
      .toSet()
    val muted = signals.microphoneMute
    val state = when {
      // Never interpret another app's config or our stopped session as ours.
      own == null -> SystemCaptureState.UNKNOWN
      muted == true -> SystemCaptureState.SILENCED
      // API 24-28 cannot report client silencing: HLD requires UNKNOWN, not guessed AVAILABLE.
      // The engine keeps manual capture running on UNKNOWN, so this does not break recording.
      !signals.clientSilencedSupported -> SystemCaptureState.UNKNOWN
      own.clientSilenced == true -> SystemCaptureState.SILENCED
      own.clientSilenced == false && muted == false -> SystemCaptureState.AVAILABLE
      else -> SystemCaptureState.UNKNOWN
    }
    return SystemCaptureEvaluation(
      state = state,
      ownSessionId = ownId,
      ownSessionMatched = own != null,
      otherSessionIds = otherIds,
      microphoneMuted = muted,
      clientSilencedSupported = signals.clientSilencedSupported,
    )
  }
}
