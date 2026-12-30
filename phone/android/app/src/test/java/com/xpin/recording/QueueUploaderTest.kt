package com.xpin.recording

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.TimeZone

class QueueUploaderTest {
  @get:Rule
  val temp = TemporaryFolder()

  private lateinit var server: MockWebServer
  private lateinit var db: JdbcSqlDatabase
  private lateinit var queue: SegmentQueue
  private val clock = TestClock(1_700_000_000_000L)
  private val shanghai = TimeZone.getTimeZone("Asia/Shanghai")
  private var baseUrl = ""
  private var token = "paired-token"
  private val unauthorizedCalls = mutableListOf<Long>()

  @Before
  fun setUp() {
    server = MockWebServer()
    server.start()
    baseUrl = server.url("/").toString()
    db = JdbcSqlDatabase.open(File(temp.root, "queue.db"))
    queue = SegmentQueue(db)
  }

  @After
  fun tearDown() {
    db.close()
    server.shutdown()
  }

  private fun addSegment(id: String, startedAtMs: Long = 1_000L) {
    val wav = File(temp.root, "$id.wav")
    wav.writeBytes(ByteArray(64) { 7 })
    queue.enqueue(
      QueueEntry(
        segmentId = id,
        deviceId = "dev-1",
        wavPath = wav.absolutePath,
        startedAtMs = startedAtMs,
        durationMs = 20_000L,
        prevGapMs = 0L,
        interruptionBefore = InterruptionBefore.NONE.wire,
        trigger = "continuous",
        status = QueueStatus.PENDING,
        attempts = 0,
        nextAttemptAtMs = 0L,
        lastError = null,
        uploadedAtMs = null,
      ),
    )
  }

  private fun uploader(baseUrlProvider: () -> String = { baseUrl }) = QueueUploader(
    queue = queue,
    uploader = SegmentUploader(baseUrlProvider, { token }, shanghai),
    clock = clock,
    onUnauthorized = { unauthorizedCalls += clock.nowMs() },
  )

  @Test
  fun `a due segment is uploaded and marked done`() {
    addSegment("dev-1-1-1")
    server.enqueue(MockResponse().setResponseCode(200))

    val delivered = uploader().processDue()

    assertEquals(1, delivered)
    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.DONE, row.status)
    assertEquals(clock.nowMs(), row.uploadedAtMs)
    assertEquals(0, queue.pendingCount())
    assertEquals(1, server.requestCount)
  }

  @Test
  fun `a 5xx response schedules the first retry five seconds later`() {
    addSegment("dev-1-1-1")
    server.enqueue(MockResponse().setResponseCode(503))

    val worker = uploader()
    assertEquals(0, worker.processDue())

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals(1, row.attempts)
    assertEquals(clock.nowMs() + 5_000L, row.nextAttemptAtMs)
    assertNotNull(row.lastError)

    assertEquals(0, worker.processDue())
    assertEquals("still backing off, no second request", 1, server.requestCount)

    clock.advance(5_000L)
    server.enqueue(MockResponse().setResponseCode(200))
    assertEquals(1, worker.processDue())
    assertEquals(2, server.requestCount)
    assertEquals(QueueStatus.DONE, queue.get("dev-1-1-1")!!.status)
  }

  @Test
  fun `retries follow 5s 10s 30s 2min 10min`() {
    addSegment("dev-1-1-1")
    val worker = uploader()
    val delays = mutableListOf<Long>()
    repeat(5) {
      server.enqueue(MockResponse().setResponseCode(500))
      val before = queue.get("dev-1-1-1")!!.nextAttemptAtMs
      worker.processDue()
      val after = queue.get("dev-1-1-1")!!.nextAttemptAtMs
      delays += after - maxOf(before, clock.nowMs())
      clock.advance(after - clock.nowMs())
    }

    assertEquals(listOf(5_000L, 10_000L, 30_000L, 120_000L, 600_000L), delays)
  }

  @Test
  fun `ten failed attempts mark the segment failed for a human`() {
    addSegment("dev-1-1-1")
    val worker = uploader()
    repeat(10) {
      server.enqueue(MockResponse().setResponseCode(500))
      worker.processDue()
      clock.advance(600_000L)
    }

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.FAILED, row.status)
    assertEquals(10, row.attempts)
    assertEquals(1, queue.pendingCount())
    assertEquals(10, server.requestCount)

    assertEquals("failed rows are never retried automatically", 0, worker.processDue())
    assertEquals(10, server.requestCount)
  }

  @Test
  fun `a 401 stops the run and reports that the phone needs re-pairing`() {
    addSegment("dev-1-1-1", startedAtMs = 1_000L)
    addSegment("dev-1-1-2", startedAtMs = 2_000L)
    server.enqueue(MockResponse().setResponseCode(401))

    val worker = uploader()
    assertEquals(0, worker.processDue())

    assertEquals("a 401 stops the whole run", 1, server.requestCount)
    assertTrue(worker.unauthorized)
    assertEquals(listOf(clock.nowMs()), unauthorizedCalls)
    assertEquals(QueueStatus.PENDING, queue.get("dev-1-1-1")!!.status)
    assertEquals(QueueStatus.PENDING, queue.get("dev-1-1-2")!!.status)
    assertEquals(2, queue.pendingCount())

    worker.clearUnauthorized()
    assertFalse(worker.unauthorized)
  }

  @Test
  fun `a 413 marks one segment failed and uploads the next`() {
    addSegment("dev-1-1-1", startedAtMs = 1_000L)
    addSegment("dev-1-1-2", startedAtMs = 2_000L)
    server.enqueue(MockResponse().setResponseCode(413))
    server.enqueue(MockResponse().setResponseCode(200))

    val delivered = uploader().processDue()

    assertEquals(1, delivered)
    val rejected = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.FAILED, rejected.status)
    assertTrue(rejected.lastError!!.contains("413"))
    assertEquals(QueueStatus.DONE, queue.get("dev-1-1-2")!!.status)
    assertEquals(2, server.requestCount)
  }

  @Test
  fun `a missing wav file is marked failed without a request`() {
    addSegment("dev-1-1-1")
    File(queue.get("dev-1-1-1")!!.wavPath).delete()

    assertEquals(0, uploader().processDue())

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.FAILED, row.status)
    assertTrue(row.lastError!!.contains("missing"))
    assertEquals(0, server.requestCount)
  }

  @Test
  fun `no server configured leaves the queue untouched`() {
    addSegment("dev-1-1-1")
    val worker = uploader { "" }

    assertEquals(0, worker.processDue())

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals("no attempts are burned while unpaired", 0, row.attempts)
    assertEquals(0, server.requestCount)
    assertFalse(worker.unauthorized)
  }

  @Test
  fun `segments go up in start-time order`() {
    addSegment("dev-1-1-2", startedAtMs = 2_000L)
    addSegment("dev-1-1-1", startedAtMs = 1_000L)
    server.enqueue(MockResponse().setResponseCode(200))
    server.enqueue(MockResponse().setResponseCode(200))

    assertEquals(2, uploader().processDue())

    assertEquals("/v1/segments/dev-1-1-1", server.takeRequest().path)
    assertEquals("/v1/segments/dev-1-1-2", server.takeRequest().path)
  }

  @Test
  fun `a delivered segment loses its meta sidecar so the home screen can count it`() {
    addSegment("dev-1-1")
    val store = SegmentStore(File(temp.root, "segments"))
    store.wavFile("dev-1-1").writeBytes(ByteArray(64) { 1 })
    store.metaFile("dev-1-1").writeText("segmentId=dev-1-1\n")
    server.enqueue(MockResponse().setResponseCode(200))
    val worker = QueueUploader(
      queue,
      SegmentUploader({ baseUrl }, { token }, shanghai),
      clock,
      store = store,
    )

    assertEquals(1, worker.processDue())

    assertFalse("the sidecar is only a pending marker", store.metaFile("dev-1-1").exists())
    assertEquals(1, queue.doneCount())
    assertEquals(0, queue.pendingCount())
  }

  @Test
  fun `without a server address no row is written and nothing is attempted`() {
    addSegment("dev-1-1")
    val counting = CountingSqlDatabase(JdbcSqlDatabase.open(File(temp.root, "queue.db")))
    val counted = SegmentQueue(counting)
    val worker = QueueUploader(counted, SegmentUploader({ "" }, { token }, shanghai), clock)

    assertEquals(0, worker.processDue())

    assertEquals("the queue is not written to while there is nowhere to upload", 0, counting.updates)
    assertEquals(0, server.requestCount)
    val row = counted.get("dev-1-1")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals(0, row.attempts)
    assertEquals(0L, row.nextAttemptAtMs)
    counting.close()
  }

  @Test
  fun `a dropped segment closes its row and takes the audio with it`() {
    addSegment("dev-1-1")
    val wav = File(temp.root, "dev-1-1.wav")
    val store = SegmentStore(File(temp.root, "segments"))
    store.wavFile("dev-1-1").writeBytes(ByteArray(64) { 1 })
    store.metaFile("dev-1-1").writeText("segmentId=dev-1-1\n")
    server.enqueue(
      MockResponse().setResponseCode(204).setHeader("X-Xpin-Dropped", "day-deleted"),
    )
    val worker = QueueUploader(
      queue,
      SegmentUploader({ baseUrl }, { token }, shanghai),
      clock,
      store = store,
    )

    assertEquals("a dropped segment is not a delivery", 0, worker.processDue())

    val row = queue.get("dev-1-1")!!
    assertEquals(QueueStatus.DROPPED, row.status)
    // Not `done`: the computer never stored it, so "已上传 N 段" must not count it.
    assertNull(row.uploadedAtMs)
    assertEquals(0, queue.doneCount())
    // Nothing is left to send: neither the queue nor the disk keeps the segment.
    assertEquals(0, queue.pendingCount())
    assertFalse("the local wav goes with the deleted day", wav.exists())
    assertFalse("the sidecar goes too", store.metaFile("dev-1-1").exists())
    assertTrue(queue.due(clock.nowMs() + 600_000L).isEmpty())
  }

  @Test
  fun `409 counts as delivered and 2xx bodies do not matter`() {
    addSegment("dev-1-1-1", startedAtMs = 1_000L)
    addSegment("dev-1-1-2", startedAtMs = 2_000L)
    server.enqueue(MockResponse().setResponseCode(409))
    server.enqueue(MockResponse().setResponseCode(201))

    assertEquals(2, uploader().processDue())
    assertEquals(0, queue.pendingCount())
  }
}
