package com.xpin.recording

import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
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

  @Test
  fun `asks for the range of the evidence window with the pairing token`() {
    startServer(MockResponse().setResponseCode(206).setBody(Buffer().write(ByteArray(32_000))))
    val dest = File(temp.root, "slice.wav")

    val outcome = client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest)

    val request = server.takeRequest()
    assertEquals("/v1/audio/seg-7", request.path)
    assertEquals("Bearer token-a", request.getHeader("Authorization"))
    assertEquals("bytes=44-64043", request.getHeader("Range"))
    assertEquals("audio/wav", request.getHeader("Accept"))
    assertEquals(AudioSliceOutcome.OK, outcome)
    assertEquals(32_000L, dest.length())
    server.shutdown()
  }

  @Test
  fun `a server that ignores the range still plays`() {
    startServer(MockResponse().setResponseCode(200).setBody("RIFFffffWAVE"))
    val dest = File(temp.root, "full.wav")

    assertEquals(AudioSliceOutcome.OK, client(server.url("/").toString()).fetch("seg-7", 0, 2_000, dest))
    assertTrue(dest.length() > 0)
    server.shutdown()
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
