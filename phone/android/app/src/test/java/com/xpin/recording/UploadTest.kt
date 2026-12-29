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
    assertEquals(UploadOutcome.TERMINAL_FAILURE, uploader(baseUrl).upload(wavFile(), meta()))

    server.enqueue(MockResponse().setResponseCode(500))
    assertEquals(UploadOutcome.RETRYABLE_FAILURE, uploader(baseUrl).upload(wavFile(), meta()))

    server.enqueue(MockResponse().setResponseCode(400))
    assertEquals(UploadOutcome.RETRYABLE_FAILURE, uploader(baseUrl).upload(wavFile(), meta()))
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

class UploadQueueTest {
  @get:Rule
  val temp = TemporaryFolder()

  private lateinit var server: MockWebServer
  private lateinit var store: SegmentStore
  private val shanghai = TimeZone.getTimeZone("Asia/Shanghai")

  private class RecordingSleeper : Sleeper {
    val delays = mutableListOf<Long>()

    override fun sleep(delayMs: Long) {
      delays += delayMs
    }
  }

  @Before
  fun setUp() {
    server = MockWebServer()
    server.start()
    store = SegmentStore(File(temp.root, "segments"))
  }

  @After
  fun tearDown() {
    server.shutdown()
  }

  private fun addSegment(id: String, startedAtMs: Long, prevGapMs: Long? = null) {
    val bytes = ByteArray(320) { 3 }
    WavWriter(store.tempFile(id)).use { it.write(bytes, 0, bytes.size) }
    store.finalizeSegment(
      SegmentInfo(id, startedAtMs, 10L, prevGapMs, InterruptionBefore.NONE),
      "dev-1",
    )
  }

  private fun queue(
    baseUrl: String = server.url("/").toString(),
    sleeper: Sleeper = RecordingSleeper(),
    changed: () -> Unit = {},
  ) = UploadQueue(
    store = store,
    uploader = SegmentUploader({ baseUrl }, { "secret-token" }, shanghai),
    policy = UploadPolicy(retryDelayMs = 5_000L, maxRetries = 6),
    sleeper = sleeper,
    onChanged = changed,
  )

  @Test
  fun `uploads a pending segment immediately and clears it from the queue`() {
    addSegment("dev-1-1", 1_000L)
    server.enqueue(MockResponse().setResponseCode(200))
    val sleeper = RecordingSleeper()

    val uploaded = queue(sleeper = sleeper).processPending()

    assertEquals(1, uploaded)
    assertEquals(0, store.pendingCount())
    assertEquals(1, store.uploadedCount())
    assertEquals(1, server.requestCount)
    assertEquals(emptyList<Long>(), sleeper.delays)
  }

  @Test
  fun `retries after five seconds until the server accepts the segment`() {
    addSegment("dev-1-1", 1_000L)
    server.enqueue(MockResponse().setResponseCode(500))
    server.enqueue(MockResponse().setResponseCode(503))
    server.enqueue(MockResponse().setResponseCode(200))
    val sleeper = RecordingSleeper()

    val uploaded = queue(sleeper = sleeper).processPending()

    assertEquals(1, uploaded)
    assertEquals(0, store.pendingCount())
    assertEquals(3, server.requestCount)
    assertEquals(listOf(5_000L, 5_000L), sleeper.delays)
  }

  @Test
  fun `gives up after six retries and keeps the segment for the next service start`() {
    addSegment("dev-1-1", 1_000L)
    repeat(7) { server.enqueue(MockResponse().setResponseCode(500)) }
    val sleeper = RecordingSleeper()
    val queue = queue(sleeper = sleeper)

    assertEquals(0, queue.processPending())

    assertEquals(7, server.requestCount)
    assertEquals(listOf(5_000L, 5_000L, 5_000L, 5_000L, 5_000L, 5_000L), sleeper.delays)
    assertEquals(1, store.pendingCount())
    assertEquals(0, store.uploadedCount())

    assertEquals(0, queue.processPending())
    assertEquals(7, server.requestCount)

    server.enqueue(MockResponse().setResponseCode(200))
    val restarted = queue(sleeper = RecordingSleeper())
    assertEquals(1, restarted.processPending())
    assertEquals(0, store.pendingCount())
    assertEquals(8, server.requestCount)
  }

  @Test
  fun `uploads pending segments in start-time order`() {
    addSegment("dev-1-2", 2_000L)
    addSegment("dev-1-1", 1_000L)
    server.enqueue(MockResponse().setResponseCode(200))
    server.enqueue(MockResponse().setResponseCode(200))

    assertEquals(2, queue().processPending())

    assertEquals("/v1/segments/dev-1-1", server.takeRequest().path)
    assertEquals("/v1/segments/dev-1-2", server.takeRequest().path)
  }

  @Test
  fun `409 conflict counts as delivered`() {
    addSegment("dev-1-1", 1_000L)
    server.enqueue(MockResponse().setResponseCode(409))

    assertEquals(1, queue().processPending())
    assertEquals(0, store.pendingCount())
    assertEquals(1, store.uploadedCount())
  }

  @Test
  fun `401 stops retrying immediately and keeps the segment`() {
    addSegment("dev-1-1", 1_000L)
    server.enqueue(MockResponse().setResponseCode(401))
    val sleeper = RecordingSleeper()
    val queue = queue(sleeper = sleeper)

    assertEquals(0, queue.processPending())

    assertEquals(1, server.requestCount)
    assertEquals(emptyList<Long>(), sleeper.delays)
    assertEquals(1, store.pendingCount())
    assertEquals(0, queue.processPending())
    assertEquals(1, server.requestCount)
  }

  @Test
  fun `no server configured keeps everything pending without sleeping and retries once configured`() {
    addSegment("dev-1-1", 1_000L)
    var baseUrl = ""
    val changed = mutableListOf<Int>()
    val sleeper = RecordingSleeper()
    val queue = UploadQueue(
      store = store,
      uploader = SegmentUploader({ baseUrl }, { "secret-token" }, shanghai),
      policy = UploadPolicy(retryDelayMs = 5_000L, maxRetries = 6),
      sleeper = sleeper,
      onChanged = { changed += store.pendingCount() },
    )

    assertEquals(0, queue.processPending())
    assertEquals(0, server.requestCount)
    assertEquals(1, store.pendingCount())
    assertEquals(emptyList<Long>(), sleeper.delays)

    baseUrl = server.url("/").toString()
    server.enqueue(MockResponse().setResponseCode(200))
    assertEquals(1, queue.processPending())
    assertEquals(0, store.pendingCount())
    assertEquals(1, server.requestCount)
  }
}
