package com.xpin.recording

/**
 * Ordered teardown of the recorder foreground service: one named step per resource, run in the
 * order given, so capture and upload stop before the SQLite queue they still read is closed.
 *
 * Every step is attempted even when an earlier one throws; a failed step is reported through
 * [log] instead of hiding the steps after it.
 */
class ServiceLifecycle(
  private val steps: List<Pair<String, () -> Unit>>,
  private val log: (String, Throwable?) -> Unit = { _, _ -> },
) {
  fun shutdown() {
    for ((name, step) in steps) {
      try {
        step()
      } catch (e: Exception) {
        log("shutdown step '$name' failed", e)
      }
    }
  }
}
