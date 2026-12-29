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

class UploadQueue(
  private val store: SegmentStore,
  private val uploader: SegmentUploader,
  private val policy: UploadPolicy = UploadPolicy(),
  private val sleeper: Sleeper = ThreadSleeper,
  private val onChanged: () -> Unit = {},
) {
  fun processPending(): Int = 0

  fun forgetAbandoned() {}
}
