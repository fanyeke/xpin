package com.xpin.recording

/**
 * Latest confirmed local save and the failure of the most recent save or queue step. A segment is
 * "saved" only once its WAV and sidecar are finalized on disk; an enqueue failure keeps the local
 * save timestamp but reports the queue failure, while a write failure leaves the old timestamp
 * untouched. A later fully successful save clears the error.
 */
class RecordingSignal(private val nowMs: () -> Long) {
  @Volatile
  var savedAtMs: Long? = null
    private set

  @Volatile
  var saveError: String? = null
    private set

  fun onLocalSaved() {
    savedAtMs = nowMs()
    saveError = null
  }

  fun onSaveFailed() {
    saveError = SAVE_FAILED
  }

  fun onQueueFailed() {
    saveError = QUEUE_FAILED
  }

  companion object {
    const val SAVE_FAILED = "保存失败"
    const val QUEUE_FAILED = "已存本机，但加入上传队列失败"
  }
}
