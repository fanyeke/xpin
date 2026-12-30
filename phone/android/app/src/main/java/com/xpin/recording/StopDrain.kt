package com.xpin.recording

/**
 * The wait before [RecorderService] lets go of itself (issue #27): after 停止 the last segment is
 * only queued, and after a maintenance start the queue still has to drain and be reconciled. The
 * service stays alive while that work is left and goes at the deadline, so a queue that cannot be
 * emptied never keeps it running.
 */
class StopDrain(
  private val waitMs: Long,
  private val nowMs: () -> Long,
  private val log: (String) -> Unit = {},
) {
  private var deadlineAtMs: Long? = null
  private var abandoned = false

  /** Starts the wait; a deadline already set is kept, so a repeated ask cannot stretch it. */
  fun begin() {
    if (deadlineAtMs == null) deadlineAtMs = nowMs() + waitMs
  }

  /**
   * True while the service has to stay alive for [pendingUploads] rows, or for [extraWork] — a step
   * that is still outstanding with an empty queue. At the deadline the wait is abandoned once and
   * reported through [log].
   */
  fun shouldStay(pendingUploads: Int, extraWork: Boolean = false): Boolean {
    if (pendingUploads <= 0 && !extraWork) return false
    val deadline = deadlineAtMs ?: return true
    if (nowMs() < deadline) return true
    if (!abandoned) {
      abandoned = true
      log("gave up waiting after $waitMs ms with $pendingUploads segment(s) still pending")
    }
    return false
  }
}
