package com.xpin.recording

interface Sleeper {
  fun sleep(delayMs: Long)
}

object ThreadSleeper : Sleeper {
  override fun sleep(delayMs: Long) {
    try {
      Thread.sleep(delayMs)
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }
}

data class UploadPolicy(
  val retryDelayMs: Long = 5_000L,
  val maxRetries: Int = 6,
)

/**
 * Sequential uploader: pending segments go up in start-time order; a retryable failure waits
 * [UploadPolicy.retryDelayMs] and tries again up to [UploadPolicy.maxRetries] times. Segments that
 * still fail stay pending on disk for the next service start; `forgetAbandoned` resets that
 * session-local give-up set (e.g. after the user saves new server settings).
 */
class UploadQueue(
  private val store: SegmentStore,
  private val uploader: SegmentUploader,
  private val policy: UploadPolicy = UploadPolicy(),
  private val sleeper: Sleeper = ThreadSleeper,
  private val onChanged: () -> Unit = {},
) {
  private val abandoned = mutableSetOf<String>()
  private val lock = Any()

  fun processPending(): Int {
    var uploaded = 0
    for (segment in store.pendingSegments()) {
      val id = segment.info.segmentId
      val skip = synchronized(lock) { id in abandoned }
      if (skip) continue
      when (uploadWithRetries(segment)) {
        UploadOutcome.SUCCESS -> {
          store.markUploaded(id)
          uploaded += 1
          onChanged()
        }
        UploadOutcome.TERMINAL_FAILURE, UploadOutcome.RETRYABLE_FAILURE -> {
          synchronized(lock) { abandoned += id }
          onChanged()
        }
        UploadOutcome.NOT_CONFIGURED -> return uploaded
      }
    }
    return uploaded
  }

  fun forgetAbandoned() {
    synchronized(lock) { abandoned.clear() }
  }

  private fun uploadWithRetries(segment: StoredSegment): UploadOutcome {
    var retries = 0
    while (true) {
      val outcome = uploader.upload(segment.wavFile, segment.toUploadMeta())
      if (outcome != UploadOutcome.RETRYABLE_FAILURE) return outcome
      if (retries >= policy.maxRetries) return UploadOutcome.RETRYABLE_FAILURE
      sleeper.sleep(policy.retryDelayMs)
      if (Thread.currentThread().isInterrupted) return UploadOutcome.RETRYABLE_FAILURE
      retries += 1
    }
  }

  private fun StoredSegment.toUploadMeta() = UploadMeta(
    deviceId = deviceId,
    segmentId = info.segmentId,
    startedAtMs = info.startedAtMs,
    durationMs = info.durationMs,
    prevGapMs = info.prevGapMs,
    interruptionBefore = info.interruptionBefore,
  )
}
