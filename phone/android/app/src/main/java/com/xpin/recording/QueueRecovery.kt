package com.xpin.recording

/**
 * Brings the durable segment queue back in line with the files on disk when the service starts.
 *
 * A row left in `uploading` by a killed process goes back to `pending`, and every `.meta` sidecar
 * that has no row is enqueued again. A segment the computer already confirmed keeps its `done` row
 * and simply loses the stale sidecar, so nothing is uploaded twice.
 */
object QueueRecovery {
  fun recover(queue: SegmentQueue, store: SegmentStore): Int {
    queue.resetStaleUploads()
    var added = 0
    for (segment in store.pendingSegments()) {
      val existing = queue.get(segment.info.segmentId)
      if (existing != null) {
        if (existing.status == QueueStatus.DONE) store.markUploaded(segment.info.segmentId)
        continue
      }
      val enqueued = queue.enqueue(
        QueueEntry(
          segmentId = segment.info.segmentId,
          deviceId = segment.deviceId,
          wavPath = segment.wavFile.absolutePath,
          startedAtMs = segment.info.startedAtMs,
          durationMs = segment.info.durationMs,
          prevGapMs = segment.info.prevGapMs,
          interruptionBefore = segment.info.interruptionBefore.wire,
          trigger = segment.trigger,
          status = QueueStatus.PENDING,
          attempts = 0,
          nextAttemptAtMs = 0L,
          lastError = null,
          uploadedAtMs = null,
        ),
      )
      if (enqueued) added += 1
    }
    return added
  }
}
