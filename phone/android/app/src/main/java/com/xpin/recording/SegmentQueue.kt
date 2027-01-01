package com.xpin.recording

import java.util.TimeZone

/** Lifecycle of a queued segment, per module 4.1 in docs/04. */
enum class QueueStatus(val wire: String) {
  PENDING("pending"),
  UPLOADING("uploading"),
  DONE("done"),
  FAILED("failed"),

  /** The user deleted that day on the computer: the row is closed and keeps no local audio. */
  DROPPED("dropped");

  companion object {
    fun fromWire(value: String): QueueStatus? = entries.firstOrNull { it.wire == value }
  }
}

/** One row of the SQLite queue. */
data class QueueEntry(
  val segmentId: String,
  val deviceId: String,
  val wavPath: String,
  val startedAtMs: Long,
  val durationMs: Long,
  val prevGapMs: Long?,
  val interruptionBefore: String,
  val trigger: String,
  val status: QueueStatus,
  val attempts: Int,
  val nextAttemptAtMs: Long,
  val lastError: String?,
  val uploadedAtMs: Long?,
)

/**
 * SQLite-backed segment queue. Rows survive process death: the recorder enqueues every closed
 * segment, the uploader marks `done`/`failed` and schedules retries with `nextAttemptAtMs`, and
 * reconciliation puts lost segments back to `pending`.
 *
 * `pendingCount` counts everything that has not been confirmed by the computer, i.e. pending,
 * uploading and failed rows.
 */
class SegmentQueue(private val db: SqlDatabase) {
  init {
    db.exec(
      """
      CREATE TABLE IF NOT EXISTS segments (
        segment_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        wav_path TEXT NOT NULL,
        started_at_ms INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        prev_gap_ms INTEGER,
        interruption_before TEXT NOT NULL,
        trigger_kind TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL,
        next_attempt_at_ms INTEGER NOT NULL,
        last_error TEXT,
        uploaded_at_ms INTEGER
      )
      """.trimIndent(),
    )
  }

  /** Returns false when the segment id is already queued; the first enqueue wins. */
  fun enqueue(entry: QueueEntry): Boolean {
    val changed = db.update(
      "INSERT OR IGNORE INTO segments (segment_id, device_id, wav_path, started_at_ms, " +
        "duration_ms, prev_gap_ms, interruption_before, trigger_kind, status, attempts, " +
        "next_attempt_at_ms, last_error, uploaded_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      listOf(
        entry.segmentId,
        entry.deviceId,
        entry.wavPath,
        entry.startedAtMs,
        entry.durationMs,
        entry.prevGapMs,
        entry.interruptionBefore,
        entry.trigger,
        entry.status.wire,
        entry.attempts.toLong(),
        entry.nextAttemptAtMs,
        entry.lastError,
        entry.uploadedAtMs,
      ),
    )
    return changed > 0
  }

  fun get(segmentId: String): QueueEntry? =
    db.query("$SELECT WHERE segment_id = ?", listOf(segmentId)).firstOrNull()?.let { mapRow(it) }

  fun all(): List<QueueEntry> =
    db.query("$SELECT ORDER BY started_at_ms, segment_id").map { mapRow(it) }

  fun due(nowMs: Long): List<QueueEntry> =
    db.query(
      "$SELECT WHERE status = ? AND next_attempt_at_ms <= ? ORDER BY started_at_ms, segment_id",
      listOf(QueueStatus.PENDING.wire, nowMs),
    ).map { mapRow(it) }

  /** Rows still waiting to go up: pending, uploading and failed. */
  fun pendingCount(): Int =
    count("WHERE status NOT IN (?, ?)", listOf(QueueStatus.DONE.wire, QueueStatus.DROPPED.wire))

  /** Pending, uploading and failed rows whose recording started on local day [dayKey]. */
  fun pendingCountOnDay(
    dayKey: String,
    timeZone: TimeZone = TimeZone.getDefault(),
  ): Int {
    val rows = db.query(
      "SELECT started_at_ms FROM segments WHERE status NOT IN (?, ?)",
      listOf(QueueStatus.DONE.wire, QueueStatus.DROPPED.wire),
    )
    return rows.count { row ->
      val startedAtMs = (row[0] as? Number)?.toLong() ?: return@count false
      TimeFormats.dayKey(startedAtMs, timeZone) == dayKey
    }
  }

  /** Rows the computer confirmed: what the home screen's "已上传 N 段" shows. */
  fun doneCount(): Int = count("WHERE status = ?", listOf(QueueStatus.DONE.wire))

  /** Earliest `next_attempt_at_ms` among pending rows, or null when no row is waiting. */
  fun nextPendingAtMs(): Long? =
    db.query(
      "SELECT MIN(next_attempt_at_ms) FROM segments WHERE status = ?",
      listOf(QueueStatus.PENDING.wire),
    ).firstOrNull()?.get(0)?.let { (it as? Number)?.toLong() }

  fun failedEntries(): List<QueueEntry> =
    db.query(
      "$SELECT WHERE status = ? ORDER BY started_at_ms, segment_id",
      listOf(QueueStatus.FAILED.wire),
    ).map { mapRow(it) }

  fun doneEntries(): List<QueueEntry> =
    db.query(
      "$SELECT WHERE status = ? ORDER BY started_at_ms, segment_id",
      listOf(QueueStatus.DONE.wire),
    ).map { mapRow(it) }

  fun markUploading(segmentId: String) {
    db.update(
      "UPDATE segments SET status = ?, last_error = NULL WHERE segment_id = ?",
      listOf(QueueStatus.UPLOADING.wire, segmentId),
    )
  }

  fun markDone(segmentId: String, uploadedAtMs: Long) {
    db.update(
      "UPDATE segments SET status = ?, uploaded_at_ms = ?, last_error = NULL " +
        "WHERE segment_id = ?",
      listOf(QueueStatus.DONE.wire, uploadedAtMs, segmentId),
    )
  }

  fun markRetry(segmentId: String, attempts: Int, nextAttemptAtMs: Long, error: String?) {
    db.update(
      "UPDATE segments SET status = ?, attempts = ?, next_attempt_at_ms = ?, last_error = ? " +
        "WHERE segment_id = ?",
      listOf(
        QueueStatus.PENDING.wire,
        attempts.toLong(),
        nextAttemptAtMs,
        error,
        segmentId,
      ),
    )
  }

  fun markFailed(segmentId: String, error: String?) {
    db.update(
      "UPDATE segments SET status = ?, last_error = ? WHERE segment_id = ?",
      listOf(QueueStatus.FAILED.wire, error, segmentId),
    )
  }

  /** The day was deleted on the computer: the row is closed without an upload. */
  fun markDropped(segmentId: String) {
    db.update(
      "UPDATE segments SET status = ?, last_error = NULL WHERE segment_id = ?",
      listOf(QueueStatus.DROPPED.wire, segmentId),
    )
  }

  /** Rows left `uploading` by a killed process go back to `pending` for the next run. */
  fun resetStaleUploads(): Int =
    db.update(
      "UPDATE segments SET status = ? WHERE status = ?",
      listOf(QueueStatus.PENDING.wire, QueueStatus.UPLOADING.wire),
    )

  /**
   * Network is back: rows that were waiting out a backoff become due now. Attempt counts stay,
   * so a segment that already failed a lot still runs into the [UploadBackoff] limit.
   */
  fun acceleratePending(nowMs: Long): Int =
    db.update(
      "UPDATE segments SET next_attempt_at_ms = ? WHERE status = ? AND next_attempt_at_ms > ?",
      listOf(nowMs, QueueStatus.PENDING.wire, nowMs),
    )

  fun requeue(segmentId: String) {
    db.update(
      "UPDATE segments SET status = ?, attempts = 0, next_attempt_at_ms = 0, last_error = NULL " +
        "WHERE segment_id = ?",
      listOf(QueueStatus.PENDING.wire, segmentId),
    )
  }

  fun delete(segmentId: String): Int =
    db.update("DELETE FROM segments WHERE segment_id = ?", listOf(segmentId))

  /**
   * Removes rows whose local audio the user deleted, in one transaction, so pending rows stop
   * being retried and the queue counts drop. Returns the number of rows removed; missing ids are
   * ignored so repeating a deletion stays idempotent.
   */
  fun deleteAll(segmentIds: List<String>): Int {
    if (segmentIds.isEmpty()) return 0
    var removed = 0
    db.transaction {
      for (segmentId in segmentIds) removed += delete(segmentId)
    }
    return removed
  }

  private fun count(where: String, args: List<Any?>): Int =
    (db.query("SELECT COUNT(*) FROM segments $where", args).firstOrNull()?.get(0) as? Number)
      ?.toInt() ?: 0

  private fun mapRow(row: Array<Any?>): QueueEntry = QueueEntry(
    segmentId = row[0] as String,
    deviceId = row[1] as String,
    wavPath = row[2] as String,
    startedAtMs = (row[3] as Number).toLong(),
    durationMs = (row[4] as Number).toLong(),
    prevGapMs = (row[5] as? Number)?.toLong(),
    interruptionBefore = row[6] as String,
    trigger = row[7] as String,
    status = QueueStatus.fromWire(row[8] as String) ?: QueueStatus.PENDING,
    attempts = (row[9] as Number).toInt(),
    nextAttemptAtMs = (row[10] as Number).toLong(),
    lastError = row[11] as? String,
    uploadedAtMs = (row[12] as? Number)?.toLong(),
  )

  private companion object {
    const val SELECT =
      "SELECT segment_id, device_id, wav_path, started_at_ms, duration_ms, prev_gap_ms, " +
        "interruption_before, trigger_kind, status, attempts, next_attempt_at_ms, last_error, " +
        "uploaded_at_ms FROM segments"
  }
}
