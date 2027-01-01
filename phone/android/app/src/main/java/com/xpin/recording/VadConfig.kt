package com.xpin.recording

/**
 * VAD gating parameters. Speech detection only gates recording (write audio while someone talks);
 * it never classifies or transcribes anything.
 *
 * [preRollMs] of audio is kept in a ring buffer while idle and written as the head of the segment
 * that speech opens. [silenceCloseMs] of silence ends the segment and trims the trailing silence
 * out of it. Segments shorter than [minSegmentMs] are dropped.
 */
data class VadConfig(
  val enabled: Boolean = true,
  val sampleRateHz: Int = 16_000,
  val bytesPerSample: Int = 2,
  val frameMs: Int = 32,
  val preRollMs: Int = 300,
  val silenceCloseMs: Int = 2_000,
  val minSegmentMs: Long = 1_000L,
  /** How long after the last speech window `speaking` stays true, so syllables do not flicker. */
  val speechReleaseMs: Int = 300,
) {
  val bytesPerMs: Int = sampleRateHz * bytesPerSample / 1000

  val frameBytes: Int = frameMs * bytesPerMs

  val preRollBytes: Int = preRollMs * bytesPerMs

  val silenceCloseBytes: Int = silenceCloseMs * bytesPerMs

  init {
    require(sampleRateHz > 0 && bytesPerSample > 0)
    require(frameMs > 0 && preRollMs >= 0 && silenceCloseMs > frameMs)
    require(minSegmentMs >= 0)
    require(speechReleaseMs >= 0)
  }
}
