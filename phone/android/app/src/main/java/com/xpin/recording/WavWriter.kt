package com.xpin.recording

import java.io.Closeable
import java.io.File

class WavWriter(
  file: File,
  sampleRateHz: Int = 16_000,
  channels: Int = 1,
  bitsPerSample: Int = 16,
) : Closeable {
  val bytesWritten: Long = 0L

  val durationMs: Long = 0L

  fun write(pcm: ByteArray, offset: Int, length: Int) {}

  override fun close() {}
}
