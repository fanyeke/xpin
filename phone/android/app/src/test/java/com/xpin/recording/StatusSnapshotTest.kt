package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class StatusSnapshotTest {
  @get:Rule
  val temp = TemporaryFolder()

  private val clock = TestClock(1_700_000_000_000L)
  private lateinit var store: MapStore
  private lateinit var db: JdbcSqlDatabase
  private lateinit var queue: SegmentQueue

  private fun open() {
    store = MapStore()
    db = JdbcSqlDatabase.open(File(temp.root, "queue.db"))
    queue = SegmentQueue(db)
  }

  private fun enqueue(id: String, status: QueueStatus) {
    queue.enqueue(
      QueueEntry(
        segmentId = id,
        deviceId = "dev-1",
        wavPath = File(temp.root, "$id.wav").absolutePath,
        startedAtMs = clock.nowMs(),
        durationMs = 10_000L,
        prevGapMs = 0L,
        interruptionBefore = InterruptionBefore.NONE.wire,
        trigger = SegmentTrigger.VAD,
        status = status,
        attempts = 0,
        nextAttemptAtMs = 0L,
        lastError = null,
        uploadedAtMs = if (status == QueueStatus.DONE) clock.nowMs() else null,
      ),
    )
  }

  private fun status(unauthorized: Boolean = false) = StatusSnapshot.build(
    engine = null,
    stats = RecorderStats(store),
    queue = queue,
    settings = RecorderSettings(store),
    gapLog = GapLog(store),
    unauthorized = unauthorized,
    nowMs = clock.nowMs(),
  )

  @Test
  fun `uploaded segments are the rows the queue marked done`() {
    open()
    enqueue("dev-1-1", QueueStatus.DONE)
    enqueue("dev-1-2", QueueStatus.DONE)
    enqueue("dev-1-3", QueueStatus.PENDING)

    val snapshot = status()

    assertEquals(2, snapshot.uploadedCount)
    assertEquals(1, snapshot.pendingUploads)
    assertFalse(snapshot.needsPairing)
  }

  @Test
  fun `a rejected token still asks for pairing and an empty queue counts nothing`() {
    open()

    val snapshot = status(unauthorized = true)

    assertEquals(0, snapshot.uploadedCount)
    assertEquals(0, snapshot.pendingUploads)
    assertTrue(snapshot.needsPairing)
  }
}
