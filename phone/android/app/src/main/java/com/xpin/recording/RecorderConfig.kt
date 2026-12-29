package com.xpin.recording

data class RecorderConfig(
  val sampleRateHz: Int = 16_000,
  val channels: Int = 1,
  val bitsPerSample: Int = 16,
  val segmentDurationMs: Long = 300_000L,
) {
  val bytesPerSecond: Long = 0L

  val segmentBytes: Long = 0L
}
