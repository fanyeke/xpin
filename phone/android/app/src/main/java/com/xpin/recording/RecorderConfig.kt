package com.xpin.recording

/** Capture format and segment budget. v0.1.1 records raw PCM16 WAV, no compression. */
data class RecorderConfig(
  val sampleRateHz: Int = 16_000,
  val channels: Int = 1,
  val bitsPerSample: Int = 16,
  val segmentDurationMs: Long = 300_000L,
) {
  val bytesPerSecond: Long = sampleRateHz.toLong() * channels * (bitsPerSample / 8)

  val segmentBytes: Long = bytesPerSecond * segmentDurationMs / 1000L

  init {
    require(sampleRateHz > 0 && channels > 0 && bitsPerSample > 0 && bitsPerSample % 8 == 0)
    require(segmentDurationMs > 0)
  }
}
