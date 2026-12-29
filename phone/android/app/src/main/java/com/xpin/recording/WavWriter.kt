package com.xpin.recording

import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile

/**
 * Streams PCM data into a RIFF/WAVE file. The 44 byte header is written first with zero sizes and
 * patched on [close], so callers can keep writing while the segment is open.
 */
class WavWriter(
  private val file: File,
  private val sampleRateHz: Int = 16_000,
  private val channels: Int = 1,
  private val bitsPerSample: Int = 16,
) : Closeable {
  private val out = FileOutputStream(file)
  private var dataBytes: Long = 0L
  private var closed = false

  val bytesWritten: Long
    get() = dataBytes

  val durationMs: Long
    get() = dataBytes * 1000L / bytesPerSecond()

  init {
    require(bitsPerSample % 8 == 0)
    out.write(header(0L))
  }

  fun write(pcm: ByteArray, offset: Int, length: Int) {
    check(!closed) { "WavWriter is closed" }
    require(offset >= 0 && length >= 0 && offset + length <= pcm.size)
    if (length == 0) return
    out.write(pcm, offset, length)
    dataBytes += length
  }

  override fun close() {
    if (closed) return
    closed = true
    out.flush()
    out.close()
    RandomAccessFile(file, "rw").use { raf ->
      raf.seek(0)
      raf.write(header(dataBytes))
    }
  }

  private fun bytesPerSecond(): Long = sampleRateHz.toLong() * channels * (bitsPerSample / 8)

  private fun header(dataSize: Long): ByteArray {
    val bytes = ByteArray(HEADER_SIZE)
    writeAscii(bytes, 0, "RIFF")
    writeLe32(bytes, 4, 36L + dataSize)
    writeAscii(bytes, 8, "WAVE")
    writeAscii(bytes, 12, "fmt ")
    writeLe32(bytes, 16, 16L)
    writeLe16(bytes, 20, 1)
    writeLe16(bytes, 22, channels)
    writeLe32(bytes, 24, sampleRateHz.toLong())
    writeLe32(bytes, 28, bytesPerSecond())
    writeLe16(bytes, 32, channels * (bitsPerSample / 8))
    writeLe16(bytes, 34, bitsPerSample)
    writeAscii(bytes, 36, "data")
    writeLe32(bytes, 40, dataSize)
    return bytes
  }

  private fun writeAscii(target: ByteArray, offset: Int, value: String) {
    val bytes = value.toByteArray(Charsets.US_ASCII)
    bytes.copyInto(target, offset)
  }

  private fun writeLe16(target: ByteArray, offset: Int, value: Int) {
    target[offset] = (value and 0xFF).toByte()
    target[offset + 1] = ((value shr 8) and 0xFF).toByte()
  }

  private fun writeLe32(target: ByteArray, offset: Int, value: Long) {
    target[offset] = (value and 0xFF).toByte()
    target[offset + 1] = ((value shr 8) and 0xFF).toByte()
    target[offset + 2] = ((value shr 16) and 0xFF).toByte()
    target[offset + 3] = ((value shr 24) and 0xFF).toByte()
  }

  companion object {
    const val HEADER_SIZE = 44
  }
}
