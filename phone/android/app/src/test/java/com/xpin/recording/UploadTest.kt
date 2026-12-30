package com.xpin.recording

import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.TimeZone

class ServerUrlTest {
  @Test
  fun `bare host and port get an http scheme`() {
    assertEquals("http://10.0.2.2:8790", ServerUrl.normalize("10.0.2.2:8790"))
    assertEquals("http://192.168.1.5:8787", ServerUrl.normalize("  http://192.168.1.5:8787/  "))
    assertEquals("https://xpin.local", ServerUrl.normalize("https://xpin.local/"))
  }

  @Test
  fun `blank input means no server configured`() {
    assertEquals("", ServerUrl.normalize(""))
    assertEquals("", ServerUrl.normalize("   "))
  }
}

class SegmentUploaderTest {
  @get:Rule
  val temp = TemporaryFolder()

  private lateinit var server: MockWebServer
  private val client = OkHttpClient()

  private val shanghai = TimeZone.getTimeZone("Asia/Shanghai")

  private fun uploader(baseUrl: String, token: String = "secret-token") = SegmentUploader(
    serverUrlProvider = { baseUrl },
    tokenProvider = { token },
    timeZone = shanghai,
  )

  private fun meta(
    prevGapMs: Long? = 12_345L,
    interruptionBefore: InterruptionBefore = InterruptionBefore.CALL,
  ) = UploadMeta(
    deviceId = "dev-1",
    segmentId = "dev-1-1",
    startedAtMs = 1_700_000_000_000L,
    durationMs = 300_000L,
    prevGapMs = prevGapMs,
    interruptionBefore = interruptionBefore,
  )

  private fun wavFile(): File {
    val file = File(temp.root, "dev-1-1.wav")
    file.writeBytes(ByteArray(100) { it.toByte() })
    return file
  }

  @Before
  fun setUp() {
    server = MockWebServer()
    server.start()
  }

  @After
  fun tearDown() {
    server.shutdown()
  }

  @Test
  fun `sends a PUT with the full v0_1_1 metadata header set and wav body`() {
    server.enqueue(MockResponse().setResponseCode(200))
    val file = wavFile()

    val outcome = uploader(server.url("/").toString()).upload(file, meta())

    assertEquals(UploadOutcome.SUCCESS, outcome)
    val request = server.takeRequest()
    assertEquals("PUT", request.method)
    assertEquals("/v1/segments/dev-1-1", request.path)
    assertEquals("Bearer secret-token", request.getHeader("Authorization"))
    assertEquals("audio/wav", request.getHeader("Content-Type"))
    assertEquals("dev-1", request.getHeader("X-Xpin-Device-Id"))
    assertEquals("2023-11-15T06:13:20.000+08:00", request.getHeader("X-Xpin-Started-At"))
    assertEquals("300000", request.getHeader("X-Xpin-Duration-Ms"))
    assertEquals("wav", request.getHeader("X-Xpin-Format"))
    assertEquals("16000", request.getHeader("X-Xpin-Sample-Rate"))
    assertEquals("continuous", request.getHeader("X-Xpin-Trigger"))
    assertEquals("call", request.getHeader("X-Xpin-Interruption-Before"))
    assertEquals("12345", request.getHeader("X-Xpin-Prev-Gap-Ms"))
    assertArrayEquals(file.readBytes(), request.body.readByteArray())
  }

  @Test
  fun `omits prev gap when the segment has no predecessor`() {
    server.enqueue(MockResponse().setResponseCode(200))

    val outcome = uploader(server.url("/").toString()).upload(
      wavFile(),
      meta(prevGapMs = null, interruptionBefore = InterruptionBefore.NONE),
    )

    assertEquals(UploadOutcome.SUCCESS, outcome)
    val request = server.takeRequest()
    assertNull(request.getHeader("X-Xpin-Prev-Gap-Ms"))
    assertEquals("none", request.getHeader("X-Xpin-Interruption-Before"))
  }

  @Test
  fun `maps server responses to upload outcomes`() {
    val baseUrl = server.url("/").toString()

    server.enqueue(MockResponse().setResponseCode(409))
    assertEquals(UploadOutcome.SUCCESS, uploader(baseUrl).upload(wavFile(), meta()))

    server.enqueue(MockResponse().setResponseCode(401))
    assertEquals(UploadOutcome.UNAUTHORIZED, uploader(baseUrl).upload(wavFile(), meta()))

    server.enqueue(MockResponse().setResponseCode(413))
    assertEquals(UploadOutcome.TOO_LARGE, uploader(baseUrl).upload(wavFile(), meta()))

    server.enqueue(MockResponse().setResponseCode(500))
    assertEquals(UploadOutcome.RETRYABLE_FAILURE, uploader(baseUrl).upload(wavFile(), meta()))

    server.enqueue(MockResponse().setResponseCode(400))
    assertEquals(UploadOutcome.RETRYABLE_FAILURE, uploader(baseUrl).upload(wavFile(), meta()))
  }

  @Test
  fun `a 204 carrying the dropped header means the day was deleted, not delivered`() {
    val baseUrl = server.url("/").toString()

    // A plain 204 is the idempotent re-upload: the segment is on the computer.
    server.enqueue(MockResponse().setResponseCode(204))
    assertEquals(UploadOutcome.SUCCESS, uploader(baseUrl).upload(wavFile(), meta()))

    // The same status with the drop header: the user deleted that day, the audio is gone.
    server.enqueue(
      MockResponse().setResponseCode(204).setHeader("X-Xpin-Dropped", "day-deleted"),
    )
    assertEquals(UploadOutcome.DROPPED, uploader(baseUrl).upload(wavFile(), meta()))

    // An unknown drop reason is not treated as a drop: only the value this client knows does.
    server.enqueue(MockResponse().setResponseCode(204).setHeader("X-Xpin-Dropped", "who-knows"))
    assertEquals(UploadOutcome.SUCCESS, uploader(baseUrl).upload(wavFile(), meta()))
  }

  @Test
  fun `blank server url fails fast without a request`() {
    assertEquals(UploadOutcome.NOT_CONFIGURED, uploader("").upload(wavFile(), meta()))
    assertEquals(0, server.requestCount)
  }

  @Test
  fun `trailing slash and bare host both reach the segment path`() {
    val baseUrl = server.url("/").toString()
    server.enqueue(MockResponse().setResponseCode(200))
    assertEquals(UploadOutcome.SUCCESS, uploader("$baseUrl/").upload(wavFile(), meta()))
    assertEquals("/v1/segments/dev-1-1", server.takeRequest().path)

    server.enqueue(MockResponse().setResponseCode(200))
    val port = server.port
    assertEquals(
      UploadOutcome.SUCCESS,
      uploader("127.0.0.1:$port").upload(wavFile(), meta()),
    )
    assertEquals("/v1/segments/dev-1-1", server.takeRequest().path)
  }
}
