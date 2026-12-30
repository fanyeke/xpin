package com.xpin.recording

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.TimeZone

private const val DAY_MS = 24 * 60 * 60 * 1000L
private const val DAY = "2026-12-30"

class StatusClientTest {
  private lateinit var server: MockWebServer
  private var baseUrl = ""
  private var token = "paired-token"

  @Before
  fun setUp() {
    server = MockWebServer()
    server.start()
    baseUrl = server.url("/").toString()
  }

  @After
  fun tearDown() {
    server.shutdown()
  }

  private fun client(url: String = baseUrl) = StatusClient({ url }, { token })

  @Test
  fun `day status comes back with the segment ids the computer holds`() {
    server.enqueue(
      MockResponse().setResponseCode(200).setBody(
        """{"day":"2026-12-30","received":2,"transcribed":1,"segmentIds":["dev-1-1","dev-1-2"]}""",
      ),
    )

    val result = client().fetch("2026-12-30")

    assertEquals(
      StatusResult.Loaded("2026-12-30", 2, 1, listOf("dev-1-1", "dev-1-2")),
      result,
    )
    val request = server.takeRequest()
    assertEquals("GET", request.method)
    assertEquals("/v1/status?day=2026-12-30", request.path)
    assertEquals("Bearer paired-token", request.getHeader("Authorization"))
  }

  @Test
  fun `a day the user deleted on the computer comes back with its deletion time`() {
    server.enqueue(
      MockResponse().setResponseCode(200).setBody(
        """{"day":"2026-12-30","received":0,"transcribed":0,"segmentIds":[],"deletedAt":1767040000000}""",
      ),
    )

    val result = client().fetch("2026-12-30")

    assertEquals(
      StatusResult.Loaded("2026-12-30", 0, 0, emptyList(), deletedAt = 1_767_040_000_000L),
      result,
    )
  }

  @Test
  fun `an absent or unreadable deletedAt is read as nothing deleted`() {
    server.enqueue(
      MockResponse().setResponseCode(200)
        .setBody("""{"day":"2026-12-30","segmentIds":["dev-1-1"],"deletedAt":null}"""),
    )
    server.enqueue(
      MockResponse().setResponseCode(200)
        .setBody("""{"day":"2026-12-30","segmentIds":["dev-1-1"],"deletedAt":"yesterday"}"""),
    )

    assertEquals(
      StatusResult.Loaded("2026-12-30", 1, 0, listOf("dev-1-1"), deletedAt = null),
      client().fetch("2026-12-30"),
    )
    assertEquals(
      StatusResult.Loaded("2026-12-30", 1, 0, listOf("dev-1-1"), deletedAt = null),
      client().fetch("2026-12-30"),
    )
  }

  @Test
  fun `a 401 means the token is stale and the phone must pair again`() {
    server.enqueue(MockResponse().setResponseCode(401))

    assertEquals(StatusResult.Unauthorized, client().fetch("2026-12-30"))
  }

  @Test
  fun `an unreachable computer and a garbage body are reported apart`() {
    assertEquals(StatusResult.Unreachable, client("http://127.0.0.1:1").fetch("2026-12-30"))

    server.enqueue(MockResponse().setResponseCode(200).setBody("not json"))
    assertEquals(StatusResult.BadResponse, client().fetch("2026-12-30"))

    server.enqueue(MockResponse().setResponseCode(200).setBody("""{"received":1}"""))
    assertEquals(StatusResult.BadResponse, client().fetch("2026-12-30"))
  }
}

class ReconcilerTest {
  @get:Rule
  val temp = TemporaryFolder()

  private val shanghai = TimeZone.getTimeZone("Asia/Shanghai")
  private val clock = TestClock(shanghaiHour("2026-12-30", 20))
  private lateinit var db: JdbcSqlDatabase
  private lateinit var queue: SegmentQueue

  /** A wall-clock instant on [day] at [hour] in Shanghai time, where the tests do their days. */
  private fun shanghaiHour(day: String, hour: Int): Long =
    java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.US)
      .apply { timeZone = shanghai }
      .parse("$day $hour:00")!!
      .time

  @Before
  fun setUp() {
    db = JdbcSqlDatabase.open(File(temp.root, "queue.db"))
    queue = SegmentQueue(db)
  }

  @After
  fun tearDown() {
    db.close()
  }

  private fun uploadedSegment(id: String, startedAtMs: Long): File {
    val wav = File(temp.root, "$id.wav")
    wav.writeBytes(ByteArray(32) { 5 })
    queue.enqueue(
      QueueEntry(
        segmentId = id,
        deviceId = "dev-1",
        wavPath = wav.absolutePath,
        startedAtMs = startedAtMs,
        durationMs = 10_000L,
        prevGapMs = 0L,
        interruptionBefore = "none",
        trigger = "continuous",
        status = QueueStatus.DONE,
        attempts = 0,
        nextAttemptAtMs = 0L,
        lastError = null,
        uploadedAtMs = startedAtMs + 10_000L,
      ),
    )
    return wav
  }

  private fun reconciler(log: MutableList<String> = mutableListOf()) = Reconciler(
    queue = queue,
    clock = clock,
    timeZone = shanghai,
    log = { log += it },
  )

  @Test
  fun `a segment the computer is missing goes back into the queue`() {
    uploadedSegment("dev-1-1", shanghaiHour(DAY, 10))
    uploadedSegment("dev-1-2", shanghaiHour(DAY, 19))
    val day = DAY

    val report = reconciler().reconcile(day, StatusResult.Loaded(day, 1, 1, listOf("dev-1-1")))

    assertEquals(listOf("dev-1-2"), report.requeued)
    val row = queue.get("dev-1-2")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals(0, row.attempts)
    assertEquals(0L, row.nextAttemptAtMs)
    assertEquals(QueueStatus.DONE, queue.get("dev-1-1")!!.status)
  }

  @Test
  fun `segments only the computer has are left alone`() {
    uploadedSegment("dev-1-1", shanghaiHour(DAY, 19))
    val day = DAY

    val report = reconciler().reconcile(
      day,
      StatusResult.Loaded(day, 3, 3, listOf("dev-1-1", "dev-9-9", "dev-9-10")),
    )

    assertTrue(report.requeued.isEmpty())
    assertEquals(1, queue.all().size)
    assertEquals(QueueStatus.DONE, queue.get("dev-1-1")!!.status)
  }

  @Test
  fun `a wav the computer has is deleted once it is older than the retention window`() {
    val old = uploadedSegment("dev-1-1", shanghaiHour(DAY, 10))
    val fresh = uploadedSegment("dev-1-2", shanghaiHour(DAY, 19))
    val log = mutableListOf<String>()

    val report = reconciler(log).reconcile(
      DAY,
      StatusResult.Loaded(DAY, 2, 2, listOf("dev-1-1", "dev-1-2")),
      5L * 60 * 60 * 1000L,
    )

    assertEquals(listOf("dev-1-1"), report.deleted)
    assertFalse(old.exists())
    assertTrue(fresh.exists())
    assertEquals(1, log.count { it.contains("dev-1-1") })
  }

  @Test
  fun `a segment missing on the computer but already deleted locally is left done`() {
    val wav = uploadedSegment("dev-1-1", shanghaiHour(DAY, 10))
    assertTrue(wav.delete())

    val report = reconciler().reconcile(DAY, StatusResult.Loaded(DAY, 0, 0, emptyList()))

    assertTrue(report.requeued.isEmpty())
    assertEquals(listOf("dev-1-1"), report.missingLocal)
    assertEquals(QueueStatus.DONE, queue.get("dev-1-1")!!.status)
  }

  @Test
  fun `a day the computer deleted does not push back what was uploaded before the deletion`() {
    val wav = uploadedSegment("dev-1-1", shanghaiHour(DAY, 10))
    val deletedAt = shanghaiHour(DAY, 12)

    val report = reconciler().reconcile(
      DAY,
      StatusResult.Loaded(DAY, 0, 0, emptyList(), deletedAt = deletedAt),
    )

    assertTrue("nothing is requeued: ${report.requeued}", report.requeued.isEmpty())
    assertEquals(listOf("dev-1-1"), report.dropped)
    assertEquals(QueueStatus.DONE, queue.get("dev-1-1")!!.status)
    assertFalse("the wav of a deleted day is cleaned up", wav.exists())
  }

  @Test
  fun `a segment uploaded after the computer deleted the day goes back into the queue`() {
    uploadedSegment("dev-1-2", shanghaiHour(DAY, 12) + 30 * 60 * 1000L)
    val deletedAt = shanghaiHour(DAY, 12)

    val report = reconciler().reconcile(
      DAY,
      StatusResult.Loaded(DAY, 0, 0, emptyList(), deletedAt = deletedAt),
    )

    assertEquals(listOf("dev-1-2"), report.requeued)
    assertTrue(report.dropped.isEmpty())
    assertEquals(QueueStatus.PENDING, queue.get("dev-1-2")!!.status)
  }

  @Test
  fun `a backlog segment recorded before the delete is dropped even though it uploaded after it`() {
    // Recorded at 10:00 offline, uploaded at 13:00 — an hour after the day was deleted at 12:00.
    // The computer drops it as pre-delete data (startedAt <= deletedAt), so judging by upload
    // time would requeue it every ten minutes forever (issue #27 O1).
    val wav = File(temp.root, "dev-1-3.wav").apply { writeBytes(ByteArray(32) { 5 }) }
    queue.enqueue(
      QueueEntry(
        segmentId = "dev-1-3",
        deviceId = "dev-1",
        wavPath = wav.absolutePath,
        startedAtMs = shanghaiHour(DAY, 10),
        durationMs = 10_000L,
        prevGapMs = 0L,
        interruptionBefore = "none",
        trigger = "continuous",
        status = QueueStatus.DONE,
        attempts = 0,
        nextAttemptAtMs = 0L,
        lastError = null,
        uploadedAtMs = shanghaiHour(DAY, 13),
      ),
    )

    val report = reconciler().reconcile(
      DAY,
      StatusResult.Loaded(DAY, 0, 0, emptyList(), deletedAt = shanghaiHour(DAY, 12)),
    )

    assertTrue("nothing goes back into the queue: ${report.requeued}", report.requeued.isEmpty())
    assertEquals(listOf("dev-1-3"), report.dropped)
    assertFalse("the wav of a deleted day goes", wav.exists())
  }

  @Test
  fun `rows from another day are not touched`() {
    val yesterday = uploadedSegment("dev-1-1", shanghaiHour(DAY, 10) - DAY_MS)

    val report = reconciler().reconcile(DAY, StatusResult.Loaded(DAY, 0, 0, emptyList()))

    assertTrue(report.requeued.isEmpty())
    assertTrue(yesterday.exists())
  }

  @Test
  fun `pending rows are never requeued or deleted by reconciliation`() {
    val wav = File(temp.root, "dev-1-9.wav")
    wav.writeBytes(ByteArray(32) { 5 })
    queue.enqueue(
      QueueEntry(
        segmentId = "dev-1-9",
        deviceId = "dev-1",
        wavPath = wav.absolutePath,
        startedAtMs = shanghaiHour(DAY, 10),
        durationMs = 10_000L,
        prevGapMs = 0L,
        interruptionBefore = "none",
        trigger = "continuous",
        status = QueueStatus.PENDING,
        attempts = 3,
        nextAttemptAtMs = 12_345L,
        lastError = "boom",
        uploadedAtMs = null,
      ),
    )

    val report = reconciler().reconcile(
      DAY,
      StatusResult.Loaded(DAY, 1, 1, listOf("dev-1-9")),
      1L,
    )

    assertTrue(report.deleted.isEmpty())
    val row = queue.get("dev-1-9")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals(3, row.attempts)
    assertTrue(wav.exists())
  }
}
