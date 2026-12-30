package com.xpin.recording

import java.io.File

/**
 * Drains the SQLite segment queue: each pass offers every due `pending` row to the computer.
 *
 * - 2xx/409: the row becomes `done` with the upload timestamp.
 * - 5xx, other 4xx and network errors: the attempt count grows and the row is scheduled by
 *   [UploadBackoff]; [UploadBackoff.MAX_ATTEMPTS] failures mark it `failed` for a human.
 * - 401: the run stops at once and [onUnauthorized] fires; nothing else is attempted until the
 *   phone is paired again and [clearUnauthorized] is called.
 * - 413: that one row is `failed` with the status recorded, the run continues.
 * - No server configured: the run stops without burning an attempt.
 */
class QueueUploader(
  private val queue: SegmentQueue,
  private val uploader: SegmentUploader,
  private val clock: Clock,
  private val onUnauthorized: () -> Unit = {},
  /** Where the `.meta` sidecars live; a delivered segment loses its sidecar. */
  private val store: SegmentStore? = null,
) {
  /** True after the computer rejected the token; the caller must re-pair before uploading. */
  var unauthorized: Boolean = false
    private set

  fun clearUnauthorized() {
    unauthorized = false
  }

  /** Another request (the status check) came back 401: stop uploading until the phone re-pairs. */
  fun markUnauthorizedByServer() {
    if (unauthorized) return
    unauthorized = true
    onUnauthorized()
  }

  fun processDue(): Int {
    if (unauthorized) return 0
    // No computer address yet: there is nobody to upload to, so not even a row is touched. The
    // v0.1.2 loop marked each row `uploading` and restored it on every tick, which wrote to
    // SQLite once a second (issue #11 K4).
    if (!isConfigured()) return 0
    var delivered = 0
    for (entry in queue.due(clock.nowMs())) {
      when (step(entry)) {
        Step.DELIVERED -> delivered += 1
        Step.CONTINUE -> Unit
        Step.STOP -> return delivered
      }
    }
    return delivered
  }

  /** Earliest moment a pending row becomes due again, or null when nothing is waiting. */
  fun nextDueAtMs(): Long? = queue.nextPendingAtMs()

  /** False while no computer address is configured: the loop has nothing to wait for. */
  fun isConfigured(): Boolean = uploader.isConfigured()

  private fun step(entry: QueueEntry): Step {
    val file = File(entry.wavPath)
    if (!file.isFile) {
      queue.markFailed(entry.segmentId, "missing wav: ${file.name}")
      return Step.CONTINUE
    }
    queue.markUploading(entry.segmentId)
    return when (uploader.upload(file, entry.toUploadMeta())) {
      UploadOutcome.SUCCESS -> {
        queue.markDone(entry.segmentId, clock.nowMs())
        // The sidecar only marks a segment as still to upload: once the computer has it, the
        // queue row is the record and the sidecar goes (issue #11 K8).
        store?.markUploaded(entry.segmentId)
        Step.DELIVERED
      }
      UploadOutcome.NOT_CONFIGURED -> {
        restore(entry)
        Step.STOP
      }
      UploadOutcome.UNAUTHORIZED -> {
        restore(entry)
        unauthorized = true
        onUnauthorized()
        Step.STOP
      }
      UploadOutcome.TOO_LARGE -> {
        queue.markFailed(entry.segmentId, "413 payload too large")
        Step.CONTINUE
      }
      UploadOutcome.DROPPED -> {
        // The user deleted that day on the computer: the row is closed without an upload and the
        // phone keeps neither the audio nor the pending sidecar (issue #27 O1).
        queue.markDropped(entry.segmentId)
        store?.dropSegment(entry.segmentId)
        file.delete()
        Step.CONTINUE
      }
      UploadOutcome.RETRYABLE_FAILURE -> {
        retry(entry)
        Step.CONTINUE
      }
    }
  }

  private fun restore(entry: QueueEntry) {
    queue.markRetry(entry.segmentId, entry.attempts, entry.nextAttemptAtMs, entry.lastError)
  }

  private fun retry(entry: QueueEntry) {
    val attempts = entry.attempts + 1
    val error = "upload failed (attempt $attempts)"
    if (UploadBackoff.exhausted(attempts)) {
      queue.markRetry(entry.segmentId, attempts, entry.nextAttemptAtMs, error)
      queue.markFailed(entry.segmentId, "gave up after $attempts attempts: $error")
      return
    }
    val nextAt = clock.nowMs() + UploadBackoff.delayAfterFailure(attempts)
    queue.markRetry(entry.segmentId, attempts, nextAt, error)
  }

  private enum class Step { DELIVERED, CONTINUE, STOP }
}

private fun QueueEntry.toUploadMeta() = UploadMeta(
  deviceId = deviceId,
  segmentId = segmentId,
  startedAtMs = startedAtMs,
  durationMs = durationMs,
  prevGapMs = prevGapMs,
  interruptionBefore = InterruptionBefore.entries.firstOrNull { it.wire == interruptionBefore }
    ?: InterruptionBefore.NONE,
  trigger = trigger,
)
