package com.xpin.recording

/**
 * The recorder service's upload thread: drains due rows, reconciles when the queue is empty and
 * asks to be woken when a backed-off row becomes due.
 *
 * Passes are coalesced: [request] marks work as pending and only hands one task to [execute] while
 * no pass is running. Pure Kotlin on purpose, so the case that used to kill the app — `queue.db`
 * closed under a pass that is still inside `pendingCount()` — is covered by a JVM test instead of
 * the crash log (issue #11 K1).
 */
class UploadLoop(
  private val queue: SegmentQueue,
  private val uploader: QueueUploader,
  private val reconcileIfDue: () -> Unit,
  private val onStatusChanged: () -> Unit,
  private val wakeLater: (delayMs: Long, task: () -> Unit) -> Unit,
  private val nowMs: () -> Long,
  private val log: (String, Throwable?) -> Unit,
  private val execute: (task: () -> Unit) -> Unit,
) {
  private val lock = Any()
  private var requested = false
  private var running = false

  /** Asks for a pass; repeated calls while one is pending collapse into that one. */
  fun request() {
    synchronized(lock) {
      requested = true
      if (running) return
      running = true
    }
    execute { run() }
  }

  private fun run() {
    while (true) {
      synchronized(lock) {
        if (!requested) {
          running = false
          scheduleWakeUp()
          return
        }
        requested = false
      }
      val keepGoing = try {
        uploader.processDue()
        if (!uploader.unauthorized && queue.pendingCount() == 0) {
          reconcileIfDue()
        }
        onStatusChanged()
        !uploader.unauthorized
      } catch (e: Exception) {
        // The queue database can be closed under this thread (or a row can be unreadable):
        // one log line, then drop the loop. The next request() starts a fresh one.
        log("upload loop stopped", e)
        false
      }
      if (!keepGoing) {
        synchronized(lock) { running = false }
        return
      }
    }
  }

  /**
   * A row that is waiting out its backoff is picked up when it becomes due, so a segment that
   * failed while the phone was offline goes up without the next segment closing.
   */
  private fun scheduleWakeUp() {
    if (uploader.unauthorized) return
    // Nothing is uploaded while no computer address is configured, so there is no wake-up to
    // schedule either: the v0.1.2 loop re-armed itself every second (issue #11 K4).
    if (!uploader.isConfigured()) return
    try {
      val nextAt = uploader.nextDueAtMs() ?: return
      val waitMs = (nextAt - nowMs()).coerceAtLeast(MIN_WAKE_MS)
      wakeLater(waitMs) { request() }
    } catch (e: Exception) {
      // The queue is gone: there is nothing left to wake up for.
      log("upload loop wake-up failed", e)
    }
  }

  private companion object {
    const val MIN_WAKE_MS = 1_000L
  }
}
