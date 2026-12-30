package com.xpin.recording

/**
 * One maintenance start of [RecorderService] (issue #27 N2): the app came back to the foreground
 * while paired, so the phone uploads what is queued and asks the computer once whether today and
 * yesterday are still there — without capturing audio and without the recording notification. The
 * run ends when the queue is empty and the reconcile has reported back, or at the deadline.
 */
class MaintenanceRun(
  waitMs: Long,
  nowMs: () -> Long,
  log: (String) -> Unit = {},
) {
  private val drain = StopDrain(waitMs, nowMs, log).also { it.begin() }
  private var reconcileDone = false

  /** The reconcile pass returned (found, requeued or skipped): the run owes nothing more. */
  fun reconcileFinished() {
    reconcileDone = true
  }

  /** True while the run has to keep the service alive: rows to upload, or an owed reconcile. */
  fun shouldStay(pendingUploads: Int): Boolean =
    drain.shouldStay(pendingUploads, extraWork = !reconcileDone)
}
