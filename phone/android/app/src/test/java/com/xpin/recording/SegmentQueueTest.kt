package com.xpin.recording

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

class SegmentQueueTest {
  @get:Rule
  val temp = TemporaryFolder()

  private lateinit var dbFile: File
  private lateinit var db: JdbcSqlDatabase
  private lateinit var queue: SegmentQueue

  @Before
  fun setUp() {
    dbFile = File(temp.root, "queue.db")
    db = JdbcSqlDatabase.open(dbFile)
    queue = SegmentQueue(db)
  }

  @After
  fun tearDown() {
    db.close()
  }

  private fun entry(
    id: String,
    startedAtMs: Long = 1_000L,
    prevGapMs: Long? = 500L,
    trigger: String = "continuous",
    interruption: InterruptionBefore = InterruptionBefore.NONE,
  ) = QueueEntry(
    segmentId = id,
    deviceId = "dev-1",
    wavPath = "/tmp/segments/$id.wav",
    startedAtMs = startedAtMs,
    durationMs = 20_000L,
    prevGapMs = prevGapMs,
    interruptionBefore = interruption.wire,
    trigger = trigger,
    status = QueueStatus.PENDING,
    attempts = 0,
    nextAttemptAtMs = 0L,
    lastError = null,
    uploadedAtMs = null,
  )

  @Test
  fun `an enqueued segment survives closing and reopening the database`() {
    queue.enqueue(entry("dev-1-1-1", startedAtMs = 1_000L, prevGapMs = null))

    db.close()
    db = JdbcSqlDatabase.open(dbFile)
    val restored = SegmentQueue(db)

    val entries = restored.all()
    assertEquals(1, entries.size)
    val restoredEntry = entries.single()
    assertEquals("dev-1-1-1", restoredEntry.segmentId)
    assertEquals("dev-1", restoredEntry.deviceId)
    assertEquals("/tmp/segments/dev-1-1-1.wav", restoredEntry.wavPath)
    assertEquals(1_000L, restoredEntry.startedAtMs)
    assertEquals(20_000L, restoredEntry.durationMs)
    assertNull(restoredEntry.prevGapMs)
    assertEquals("none", restoredEntry.interruptionBefore)
    assertEquals("continuous", restoredEntry.trigger)
    assertEquals(QueueStatus.PENDING, restoredEntry.status)
    assertEquals(0, restoredEntry.attempts)
  }

  @Test
  fun `enqueue ignores a segment id that is already queued`() {
    assertTrue(queue.enqueue(entry("dev-1-1-1")))
    assertFalse(queue.enqueue(entry("dev-1-1-1", startedAtMs = 9_999L)))

    assertEquals(1, queue.all().size)
    assertEquals(1_000L, queue.get("dev-1-1-1")!!.startedAtMs)
  }

  @Test
  fun `due returns pending rows whose wait has elapsed in start-time order`() {
    queue.enqueue(entry("dev-1-1-2", startedAtMs = 2_000L))
    queue.enqueue(entry("dev-1-1-1", startedAtMs = 1_000L))
    queue.enqueue(entry("dev-1-1-3", startedAtMs = 3_000L))
    queue.markRetry("dev-1-1-3", attempts = 1, nextAttemptAtMs = 10_000L, error = "500")
    queue.markDone("dev-1-1-2", uploadedAtMs = 5_000L)

    assertEquals(listOf("dev-1-1-1"), queue.due(nowMs = 1_000L).map { it.segmentId })
    assertEquals(listOf("dev-1-1-1"), queue.due(nowMs = 9_999L).map { it.segmentId })
    assertEquals(listOf("dev-1-1-1", "dev-1-1-3"), queue.due(nowMs = 10_000L).map { it.segmentId })
  }

  @Test
  fun `mark done records the upload time and leaves the queue`() {
    queue.enqueue(entry("dev-1-1-1"))
    queue.markUploading("dev-1-1-1")
    assertEquals(QueueStatus.UPLOADING, queue.get("dev-1-1-1")!!.status)

    queue.markDone("dev-1-1-1", uploadedAtMs = 7_000L)

    val done = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.DONE, done.status)
    assertEquals(7_000L, done.uploadedAtMs)
    assertEquals(emptyList<String>(), queue.due(nowMs = 99_999L).map { it.segmentId })
    assertEquals(0, queue.pendingCount())
    assertEquals(listOf("dev-1-1-1"), queue.doneEntries().map { it.segmentId })
  }

  @Test
  fun `mark retry keeps the attempt count and the next attempt time`() {
    queue.enqueue(entry("dev-1-1-1"))

    queue.markRetry("dev-1-1-1", attempts = 3, nextAttemptAtMs = 42_000L, error = "503")

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals(3, row.attempts)
    assertEquals(42_000L, row.nextAttemptAtMs)
    assertEquals("503", row.lastError)
    assertEquals(1, queue.pendingCount())
  }

  @Test
  fun `mark failed keeps the row for a human and stops it from being retried`() {
    queue.enqueue(entry("dev-1-1-1"))

    queue.markFailed("dev-1-1-1", error = "413 too large")

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.FAILED, row.status)
    assertEquals("413 too large", row.lastError)
    assertEquals(emptyList<String>(), queue.due(99_999L).map { it.segmentId })
    assertEquals(1, queue.failedEntries().size)
    assertEquals(1, queue.pendingCount())
  }

  @Test
  fun `requeue resets a failed segment to the front of the queue`() {
    queue.enqueue(entry("dev-1-1-1"))
    queue.markFailed("dev-1-1-1", error = "413 too large")

    queue.requeue("dev-1-1-1")

    val row = queue.get("dev-1-1-1")!!
    assertEquals(QueueStatus.PENDING, row.status)
    assertEquals(0, row.attempts)
    assertEquals(0L, row.nextAttemptAtMs)
    assertNull(row.lastError)
    assertEquals(listOf("dev-1-1-1"), queue.due(nowMs = 1_000L).map { it.segmentId })
  }

  @Test
  fun `pending counts cover pending uploading and failed rows`() {
    queue.enqueue(entry("dev-1-1-1", startedAtMs = 1_000L))
    queue.enqueue(entry("dev-1-1-2", startedAtMs = 2_000L))
    queue.enqueue(entry("dev-1-1-3", startedAtMs = 3_000L))
    queue.enqueue(entry("dev-1-1-4", startedAtMs = 4_000L))
    queue.markUploading("dev-1-1-2")
    queue.markFailed("dev-1-1-3", error = "413")
    queue.markDone("dev-1-1-4", uploadedAtMs = 9_000L)

    assertEquals(3, queue.pendingCount())
  }

  @Test
  fun `an interruption reason and trigger survive the round trip`() {
    queue.enqueue(
      entry(
        "dev-1-1-1",
        prevGapMs = 12_345L,
        trigger = "vad",
        interruption = InterruptionBefore.CALL,
      ),
    )

    val row = queue.get("dev-1-1-1")!!
    assertEquals(12_345L, row.prevGapMs)
    assertEquals("vad", row.trigger)
    assertEquals("call", row.interruptionBefore)
  }

  @Test
  fun `unknown segment ids are null rather than an error`() {
    assertNull(queue.get("missing"))
    assertNotNull(queue.get("missing") ?: "null-is-expected")
  }

  @Test
  fun `a stale uploading row goes back to pending on recovery`() {
    queue.enqueue(entry("dev-1-1-1"))
    queue.markUploading("dev-1-1-1")

    assertEquals(1, queue.resetStaleUploads())

    assertEquals(QueueStatus.PENDING, queue.get("dev-1-1-1")!!.status)
    assertEquals(0, queue.resetStaleUploads())
  }

  @Test
  fun `network coming back makes backed-off rows due without resetting attempts`() {
    queue.enqueue(entry("dev-1-1-1"))
    queue.enqueue(entry("dev-1-1-2"))
    queue.markRetry("dev-1-1-1", attempts = 3, nextAttemptAtMs = 900_000L, error = "offline")
    queue.markRetry("dev-1-1-2", attempts = 2, nextAttemptAtMs = 500L, error = "offline")

    assertEquals(1, queue.acceleratePending(1_000L))

    assertEquals(1_000L, queue.get("dev-1-1-1")!!.nextAttemptAtMs)
    assertEquals(3, queue.get("dev-1-1-1")!!.attempts)
    assertEquals(500L, queue.get("dev-1-1-2")!!.nextAttemptAtMs)
    assertEquals(2, queue.due(1_000L).size)
  }

  @Test
  fun `doneCount counts only the rows the computer confirmed`() {
    queue.enqueue(entry("dev-1-1-1"))
    queue.enqueue(entry("dev-1-1-2"))
    queue.enqueue(entry("dev-1-1-3"))
    queue.markDone("dev-1-1-1", 5_000L)
    queue.markUploading("dev-1-1-2")
    queue.markFailed("dev-1-1-3", "boom")

    assertEquals(1, queue.doneCount())
    assertEquals(2, queue.pendingCount())
  }

  @Test
  fun `pendingCountOnDay separates yesterday from today and ignores done or dropped rows`() {
    val zone = java.util.TimeZone.getDefault()
    val now = 1_700_000_000_000L
    val calendar = java.util.Calendar.getInstance(zone)
    calendar.timeInMillis = now
    calendar.add(java.util.Calendar.DAY_OF_YEAR, -1)
    val yesterday = calendar.timeInMillis
    val todayKey = TimeFormats.dayKey(now, zone)
    val yesterdayKey = TimeFormats.dayKey(yesterday, zone)

    queue.enqueue(entry("today-pending", startedAtMs = now))
    queue.enqueue(entry("today-failed", startedAtMs = now))
    queue.enqueue(entry("today-done", startedAtMs = now))
    queue.enqueue(entry("yesterday-pending", startedAtMs = yesterday))
    queue.enqueue(entry("yesterday-uploading", startedAtMs = yesterday))
    queue.enqueue(entry("yesterday-dropped", startedAtMs = yesterday))
    queue.enqueue(entry("yesterday-done", startedAtMs = yesterday))
    queue.markFailed("today-failed", "413")
    queue.markDone("today-done", now)
    queue.markUploading("yesterday-uploading")
    queue.markDropped("yesterday-dropped")
    queue.markDone("yesterday-done", now)

    assertEquals(2, queue.pendingCountOnDay(todayKey, zone))
    assertEquals(2, queue.pendingCountOnDay(yesterdayKey, zone))
  }

  @Test
  fun `deleteAll removes local deletions from retries and counts in one pass`() {
    queue.enqueue(entry("dev-1-1-1"))
    queue.enqueue(entry("dev-1-1-2"))
    queue.enqueue(entry("dev-1-1-3"))
    queue.markDone("dev-1-1-3", uploadedAtMs = 5_000L)
    queue.markFailed("dev-1-1-2", error = "boom")

    assertEquals(2, queue.deleteAll(listOf("dev-1-1-1", "dev-1-1-2", "missing")))

    assertNull(queue.get("dev-1-1-1"))
    assertNull(queue.get("dev-1-1-2"))
    assertNotNull(queue.get("dev-1-1-3"))
    assertEquals(0, queue.pendingCount())
    assertEquals(1, queue.doneCount())
    assertEquals(emptyList<String>(), queue.due(nowMs = 99_999L).map { it.segmentId })
    assertEquals(0, queue.deleteAll(emptyList()))
  }
}
