package com.xpin.recording

import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** `GET /v1/audio/{segmentId}` is a 16 kHz mono PCM16 WAV (docs/04 §3 SegmentMeta). */
class AudioRangeTest {
  @Test
  fun `slice starts after the 44 byte wav header`() {
    assertEquals("bytes=44-64043", AudioRange.header(offsetMs = 0, durationMs = 2_000))
  }

  @Test
  fun `offset moves the slice inside the segment`() {
    assertEquals("bytes=640044-672043", AudioRange.header(offsetMs = 20_000, durationMs = 1_000))
  }

  @Test
  fun `missing or negative duration falls back to the default 15 seconds`() {
    assertEquals("bytes=44-480043", AudioRange.header(offsetMs = -100, durationMs = 0))
    assertEquals("bytes=44-480043", AudioRange.header(offsetMs = 0, durationMs = -5))
  }
}

class AudioSliceClientTest {
  @get:Rule
  val temp = TemporaryFolder()

  private lateinit var server: MockWebServer

  private fun client(baseUrl: String, token: String = "token-a") = AudioSliceClient(
    serverUrlProvider = { baseUrl },
    tokenProvider = { token },
    httpClient = OkHttpClient(),
  )

  private fun startServer(response: MockResponse) {
    server = MockWebServer()
    server.enqueue(response)
    server.start()
  }

  private fun ascii(bytes: ByteArray, offset: Int, length: Int) =
    String(bytes, offset, length, Charsets.US_ASCII)

  private fun le16(bytes: ByteArray, offset: Int): Int =
    (bytes[offset].toInt() and 0xFF) or ((bytes[offset + 1].toInt() and 0xFF) shl 8)

  private fun le32(bytes: ByteArray, offset: Int): Long =
    (bytes[offset].toLong() and 0xFF) or
      ((bytes[offset + 1].toLong() and 0xFF) shl 8) or
      ((bytes[offset + 2].toLong() and 0xFF) shl 16) or
      ((bytes[offset + 3].toLong() and 0xFF) shl 24)

  private fun pcm(size: Int) = ByteArray(size) { index -> (index % 251).toByte() }

  @Test
  fun `asks for the range of the evidence window with the pairing token`() {
    startServer(MockResponse().setResponseCode(206).setBody(Buffer().write(pcm(32_000))))
    val dest = File(temp.root, "slice.wav")

    val outcome = client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest)

    val request = server.takeRequest()
    assertEquals("/v1/audio/seg-7", request.path)
    assertEquals("Bearer token-a", request.getHeader("Authorization"))
    assertEquals("bytes=44-64043", request.getHeader("Range"))
    assertEquals("audio/wav", request.getHeader("Accept"))
    assertEquals(AudioSliceOutcome.OK, outcome)
    server.shutdown()
  }

  @Test
  fun `a partial slice gets a riff header in front of the raw pcm`() {
    val body = pcm(32_000)
    startServer(MockResponse().setResponseCode(206).setBody(Buffer().write(body)))
    val dest = File(temp.root, "slice.wav")

    val outcome = client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest)

    assertEquals(AudioSliceOutcome.OK, outcome)
    val bytes = dest.readBytes()
    assertEquals(44 + body.size, bytes.size)
    assertEquals("RIFF", ascii(bytes, 0, 4))
    assertEquals("WAVE", ascii(bytes, 8, 4))
    assertEquals("fmt ", ascii(bytes, 12, 4))
    assertEquals("data", ascii(bytes, 36, 4))
    assertEquals(36L + body.size, le32(bytes, 4))
    assertEquals(16L, le32(bytes, 16))
    assertEquals(1, le16(bytes, 20))
    assertEquals(1, le16(bytes, 22))
    assertEquals(16_000L, le32(bytes, 24))
    assertEquals(32_000L, le32(bytes, 28))
    assertEquals(2, le16(bytes, 32))
    assertEquals(16, le16(bytes, 34))
    assertEquals(body.size.toLong(), le32(bytes, 40))
    assertArrayEquals(body, bytes.copyOfRange(44, bytes.size))
    server.shutdown()
  }

  @Test
  fun `a server that ignores the range still plays`() {
    val wav = riffWav(dataBytes = 64)
    startServer(MockResponse().setResponseCode(200).setBody(Buffer().write(wav)))
    val dest = File(temp.root, "full.wav")

    assertEquals(AudioSliceOutcome.OK, client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest))
    assertArrayEquals(wav, dest.readBytes())
    server.shutdown()
  }

  @Test
  fun `a body without a riff header gets one even on 200`() {
    val body = pcm(1_000)
    startServer(MockResponse().setResponseCode(200).setBody(Buffer().write(body)))
    val dest = File(temp.root, "raw.wav")

    assertEquals(AudioSliceOutcome.OK, client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest))
    val bytes = dest.readBytes()
    assertEquals(44 + body.size, bytes.size)
    assertEquals("RIFF", ascii(bytes, 0, 4))
    assertArrayEquals(body, bytes.copyOfRange(44, bytes.size))
    server.shutdown()
  }

  @Test
  fun `an empty slice leaves no file behind`() {
    startServer(MockResponse().setResponseCode(206).setBody(Buffer().write(ByteArray(0))))
    val dest = File(temp.root, "empty.wav")

    assertEquals(
      AudioSliceOutcome.FAILED,
      client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest),
    )
    assertFalse(dest.exists())
    server.shutdown()
  }

  private fun riffWav(dataBytes: Int): ByteArray {
    val wav = ByteArray(44 + dataBytes)
    "RIFF".toByteArray(Charsets.US_ASCII).copyInto(wav, 0)
    putLe32(wav, 4, 36L + dataBytes)
    "WAVE".toByteArray(Charsets.US_ASCII).copyInto(wav, 8)
    "fmt ".toByteArray(Charsets.US_ASCII).copyInto(wav, 12)
    putLe32(wav, 16, 16L)
    putLe16(wav, 20, 1)
    putLe16(wav, 22, 1)
    putLe32(wav, 24, 16_000L)
    putLe32(wav, 28, 32_000L)
    putLe16(wav, 32, 2)
    putLe16(wav, 34, 16)
    "data".toByteArray(Charsets.US_ASCII).copyInto(wav, 36)
    putLe32(wav, 40, dataBytes.toLong())
    for (index in 0 until dataBytes) wav[44 + index] = (index % 251).toByte()
    return wav
  }

  private fun putLe16(target: ByteArray, offset: Int, value: Int) {
    target[offset] = (value and 0xFF).toByte()
    target[offset + 1] = ((value shr 8) and 0xFF).toByte()
  }

  private fun putLe32(target: ByteArray, offset: Int, value: Long) {
    target[offset] = (value and 0xFF).toByte()
    target[offset + 1] = ((value shr 8) and 0xFF).toByte()
    target[offset + 2] = ((value shr 16) and 0xFF).toByte()
    target[offset + 3] = ((value shr 24) and 0xFF).toByte()
  }

  @Test
  fun `401 means the token is stale`() {
    startServer(MockResponse().setResponseCode(401))
    val dest = File(temp.root, "unauthorized.wav")

    assertEquals(
      AudioSliceOutcome.UNAUTHORIZED,
      client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest),
    )
    assertFalse(dest.exists())
    server.shutdown()
  }

  @Test
  fun `404 means the computer does not have that audio`() {
    startServer(MockResponse().setResponseCode(404))
    val dest = File(temp.root, "missing.wav")

    assertEquals(
      AudioSliceOutcome.MISSING,
      client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest),
    )
    server.shutdown()
  }

  @Test
  fun `410 means the original audio was purged by retention`() {
    startServer(MockResponse().setResponseCode(410))
    val dest = File(temp.root, "purged.wav")

    assertEquals(
      AudioSliceOutcome.PURGED,
      client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest),
    )
    assertFalse(dest.exists())
    server.shutdown()
  }

  @Test
  fun `a cancelled call aborts the download and leaves no file`() {
    val dest = File(temp.root, "cancelled.wav")

    val outcome = client("http://127.0.0.1:1/").fetch("seg-7", 0, 2_000, dest) { call ->
      call.cancel()
    }

    assertEquals(AudioSliceOutcome.FAILED, outcome)
    assertFalse(dest.exists())
  }

  @Test
  fun `5xx leaves no half written file behind`() {
    startServer(MockResponse().setResponseCode(500))
    val dest = File(temp.root, "failed.wav")

    assertEquals(
      AudioSliceOutcome.FAILED,
      client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest),
    )
    assertFalse(dest.exists())
    server.shutdown()
  }

  @Test
  fun `no server configured means nothing to download`() {
    val dest = File(temp.root, "none.wav")
    assertEquals(AudioSliceOutcome.NOT_CONFIGURED, client("").fetch("seg-7", 0, 2_000, dest))
  }

  @Test
  fun `segment ids are url encoded`() {
    startServer(MockResponse().setResponseCode(206).setBody("RIFF"))
    val dest = File(temp.root, "encoded.wav")

    client(server.url("/").toString()).fetch("seg/7#1", 0, 1_000, dest)

    assertEquals("/v1/audio/seg%2F7%231", server.takeRequest().path)
    server.shutdown()
  }
}
