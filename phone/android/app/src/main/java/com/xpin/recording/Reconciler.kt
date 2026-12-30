package com.xpin.recording

import java.io.File
import java.util.TimeZone

/** What one reconciliation pass changed. */
data class ReconcileReport(
  /** `done` segments of that day the computer did not list: they go back into the queue. */
  val requeued: List<String> = emptyList(),
  /** Local WAV files that were deleted: aged past the retention window or dropped with the day. */
  val deleted: List<String> = emptyList(),
  /** Segments the computer is missing but whose audio is already gone from the phone. */
  val missingLocal: List<String> = emptyList(),
  /**
   * Segments the user deleted on the computer: they keep their `done` row and are not pushed back.
   */
  val dropped: List<String> = emptyList(),
)

/**
 * Compares the computer's `GET /v1/status` answer for one day with the local queue:
 *
 * - a `done` segment of that day the computer does not list goes back to `pending`, so it is
 *   uploaded again (unless its WAV is already gone, which is reported but not requeued);
 * - a `done` segment the computer does list keeps its WAV until it is older than the retention
 *   window, then the WAV is deleted and the deletion logged;
 * - segments only the computer has, other days and rows that are still pending or failed are
 *   left untouched.
 */
class Reconciler(
  private val queue: SegmentQueue,
  private val clock: Clock,
  private val timeZone: TimeZone = TimeZone.getDefault(),
  private val deleteFile: (File) -> Boolean = { it.delete() },
  private val log: (String) -> Unit = {},
) {
  fun reconcile(
    day: String,
    status: StatusResult.Loaded,
    retentionMs: Long = DEFAULT_RETENTION_MS,
  ): ReconcileReport {
    val serverIds = status.segmentIds.toSet()
    val requeued = mutableListOf<String>()
    val deleted = mutableListOf<String>()
    val missingLocal = mutableListOf<String>()
    val dropped = mutableListOf<String>()
    val now = clock.nowMs()

    for (entry in queue.doneEntries()) {
      if (TimeFormats.dayKey(entry.startedAtMs, timeZone) != day) continue
      val file = File(entry.wavPath)
      if (entry.segmentId !in serverIds) {
        if (wasDeletedOnComputer(entry, status)) {
          // The user threw that day away on the computer after this upload; pushing it back would
          // resurrect data they deleted (issue #11 K5). The row keeps its `done` status so nothing
          // is uploaded again, and the local WAV goes with the day.
          dropped += entry.segmentId
          if (file.isFile && deleteFile(file)) deleted += entry.segmentId
          log("reconciler: ${entry.segmentId} was deleted on the computer, dropped")
          continue
        }
        if (file.isFile) {
          queue.requeue(entry.segmentId)
          requeued += entry.segmentId
          log("reconciler: ${entry.segmentId} missing on the computer, requeued")
        } else {
          missingLocal += entry.segmentId
          log("reconciler: ${entry.segmentId} missing on the computer and no local wav left")
        }
        continue
      }
      val uploadedAtMs = entry.uploadedAtMs ?: entry.startedAtMs
      if (now - uploadedAtMs >= retentionMs && file.isFile) {
        if (deleteFile(file)) {
          deleted += entry.segmentId
          log("reconciler: deleted uploaded wav ${file.name} (${(now - uploadedAtMs) / 3_600_000L} h old)")
        } else {
          log("reconciler: could not delete uploaded wav ${file.name}")
        }
      }
    }
    return ReconcileReport(requeued, deleted, missingLocal, dropped)
  }

  /**
   * True when the segment was recorded before the computer deleted that day: it is gone because the
   * user removed the day, not because an upload was lost. The computer judges a segment by when it
   * was recorded (`startedAt <= deletedAt`), so the phone has to use the same field — a backlog
   * uploaded after the deletion would otherwise be requeued every ten minutes forever (#27 O1).
   */
  private fun wasDeletedOnComputer(entry: QueueEntry, status: StatusResult.Loaded): Boolean {
    val deletedAt = status.deletedAt ?: return false
    return entry.startedAtMs < deletedAt
  }

  companion object {
    /** Uploaded WAVs stay 24 hours by default; the settings screen can shorten or extend it. */
    const val DEFAULT_RETENTION_MS: Long = 24L * 60 * 60 * 1000L

    fun retentionMsFromHours(hours: Int): Long = maxOf(1, hours) * 60L * 60L * 1000L
  }
}
