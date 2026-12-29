package com.xpin.recording

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class WavWriterTest {
  @get:Rule
  val temp = TemporaryFolder()

  private fun le32(bytes: ByteArray, offset: Int): Long =
    (bytes[offset].toLong() and 0xFF) or
      ((bytes[offset + 1].toLong() and 0xFF) shl 8) or
      ((bytes[offset + 2].toLong() and 0xFF) shl 16) or
      ((bytes[offset + 3].toLong() and 0xFF) shl 24)

  private fun le16(bytes: ByteArray, offset: Int): Int =
    (bytes[offset].toInt() and 0xFF) or ((bytes[offset + 1].toInt() and 0xFF) shl 8)

  private fun text(bytes: ByteArray, offset: Int, length: Int): String =
    String(bytes, offset, length, Charsets.US_ASCII)

  @Test
  fun `writes a RIFF PCM16 mono 16k header followed by the exact audio payload`() {
    val file = File(temp.root, "segment.wav")
    val payload = ByteArray(32_000) { index -> (index % 251).toByte() }

    WavWriter(file).use { writer ->
      writer.write(payload, 0, payload.size)
    }

    assertEquals(44 + 32_000L, file.length())
    val bytes = file.readBytes()
    assertEquals("RIFF", text(bytes, 0, 4))
    assertEquals(36L + 32_000L, le32(bytes, 4))
    assertEquals("WAVE", text(bytes, 8, 4))
    assertEquals("fmt ", text(bytes, 12, 4))
    assertEquals(16L, le32(bytes, 16))
    assertEquals(1, le16(bytes, 20))
    assertEquals(1, le16(bytes, 22))
    assertEquals(16_000L, le32(bytes, 24))
    assertEquals(32_000L, le32(bytes, 28))
    assertEquals(2, le16(bytes, 32))
    assertEquals(16, le16(bytes, 34))
    assertEquals("data", text(bytes, 36, 4))
    assertEquals(32_000L, le32(bytes, 40))
    assertArrayEquals(payload, bytes.copyOfRange(44, bytes.size))
  }

  @Test
  fun `patches lengths after several writes and reports audio duration`() {
    val file = File(temp.root, "multi.wav")

    val writer = WavWriter(file)
    writer.write(ByteArray(16_000) { 1 }, 0, 16_000)
    writer.write(ByteArray(16_000) { 2 }, 0, 16_000)
    assertEquals(32_000L, writer.bytesWritten)
    assertEquals(1_000L, writer.durationMs)
    writer.close()

    val header = file.readBytes().copyOfRange(0, 44)
    assertEquals(44 + 32_000L, file.length())
    assertEquals(36L + 32_000L, le32(header, 4))
    assertEquals(32_000L, le32(header, 40))
  }

  @Test
  fun `empty writer still closes as a valid 44 byte wav header`() {
    val file = File(temp.root, "empty.wav")

    WavWriter(file).use { writer ->
      assertEquals(0L, writer.bytesWritten)
      assertEquals(0L, writer.durationMs)
    }

    assertEquals(44L, file.length())
    val header = file.readBytes()
    assertEquals(36L, le32(header, 4))
    assertEquals(0L, le32(header, 40))
  }
}

class RecorderConfigTest {
  @Test
  fun `pcm16 mono 16k is 32 bytes per millisecond`() {
    val config = RecorderConfig()
    assertEquals(32_000L, config.bytesPerSecond)
    assertEquals(300_000L, config.segmentDurationMs)
    assertEquals(9_600_000L, config.segmentBytes)
  }

  @Test
  fun `short smoke segments scale the byte budget`() {
    val config = RecorderConfig(segmentDurationMs = 20_000L)
    assertEquals(640_000L, config.segmentBytes)
  }
}
