package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * [SqlDatabase] that can be closed under a running pass (issue #11 K1) and that can be told to
 * fail one kind of statement, so the "the database went away mid-loop" path is real.
 */
internal class ClosingSqlDatabase(
  private val db: JdbcSqlDatabase,
  private val failWhen: (String) -> Boolean = { false },
) : SqlDatabase {
  var closed = false
    private set

  private fun check(sql: String) {
    if (closed) throw IllegalStateException("attempt to re-open an already-closed object: SQLiteDatabase")
    if (failWhen(sql)) throw IllegalStateException("statement failed: $sql")
  }

  override fun exec(sql: String) {
    check(sql)
    db.exec(sql)
  }

  override fun update(sql: String, args: List<Any?>): Int {
    check(sql)
    return db.update(sql, args)
  }

  override fun query(sql: String, args: List<Any?>): List<Array<Any?>> {
    check(sql)
    return db.query(sql, args)
  }

  override fun transaction(block: () -> Unit) {
    check("BEGIN")
    db.transaction(block)
  }

  override fun close() {
    closed = true
    db.close()
  }
}

class UploadLoopTest {
  @get:Rule
  val temp = TemporaryFolder()

  private val clock = TestClock(1_700_000_000_000L)
  private val logs = mutableListOf<String>()
  private val wakeUps = mutableListOf<Long>()
  private var statusChanges = 0

  private fun loop(db: SqlDatabase, serverUrl: String = ""): UploadLoop {
    val queue = SegmentQueue(db)
    val uploader = QueueUploader(
      queue = queue,
      uploader = SegmentUploader({ serverUrl }, { "paired-token" }),
      clock = clock,
    )
    return UploadLoop(
      queue = queue,
      uploader = uploader,
      reconcileIfDue = {},
      onStatusChanged = { statusChanges += 1 },
      wakeLater = { delayMs, _ -> wakeUps += delayMs },
      nowMs = { clock.nowMs() },
      log = { message, _ -> logs += message },
      execute = { task -> task() },
    )
  }

  private fun addSegment(queue: SegmentQueue, id: String, nextAttemptAtMs: Long) {
    val wav = File(temp.root, "$id.wav")
    wav.writeBytes(ByteArray(32) { 1 })
    queue.enqueue(
      QueueEntry(
        segmentId = id,
        deviceId = "dev-1",
        wavPath = wav.absolutePath,
        startedAtMs = 1_000L,
        durationMs = 10_000L,
        prevGapMs = 0L,
        interruptionBefore = InterruptionBefore.NONE.wire,
        trigger = "continuous",
        status = QueueStatus.PENDING,
        attempts = 0,
        nextAttemptAtMs = nextAttemptAtMs,
        lastError = null,
        uploadedAtMs = null,
      ),
    )
  }

  @Test
  fun `a queue database closed under a pass stops the loop instead of throwing`() {
    val db = ClosingSqlDatabase(JdbcSqlDatabase.open(File(temp.root, "queue.db")))
    val loop = loop(db)
    db.close()

    loop.request()

    assertEquals(1, logs.size)
    // The loop released its "running" flag, so a later request still gets a pass.
    loop.request()
    assertEquals(2, logs.size)
  }

  @Test
  fun `pendingCount failing after a successful upload pass stops the loop instead of throwing`() {
    val db = ClosingSqlDatabase(
      JdbcSqlDatabase.open(File(temp.root, "queue.db")),
      failWhen = { sql -> sql.contains("COUNT(*)") },
    )
    val loop = loop(db)

    loop.request()

    assertEquals(1, logs.size)
    assertEquals("the status refresh never ran", 0, statusChanges)
  }

  @Test
  fun `a backed-off row wakes the loop when it becomes due`() {
    val db = ClosingSqlDatabase(JdbcSqlDatabase.open(File(temp.root, "queue.db")))
    val queue = SegmentQueue(db)
    val loop = loop(db)
    val nextAt = clock.nowMs() + 30_000L
    addSegment(queue, "dev-1-1", nextAt)

    loop.request()

    assertEquals(listOf(30_000L), wakeUps)
    assertTrue(logs.isEmpty())
  }
}
