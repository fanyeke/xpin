package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Test

class ServiceLifecycleTest {
  @Test
  fun `shutdown runs the steps in the order they were given`() {
    val order = mutableListOf<String>()

    ServiceLifecycle(
      listOf(
        "capture" to { order += "capture" },
        "upload-executor" to { order += "upload-executor" },
        "queue-db" to { order += "queue-db" },
      ),
    ).shutdown()

    assertEquals(listOf("capture", "upload-executor", "queue-db"), order)
  }

  @Test
  fun `a step that throws does not skip the steps after it`() {
    val order = mutableListOf<String>()
    val logs = mutableListOf<String>()

    ServiceLifecycle(
      listOf(
        "capture" to { order += "capture" },
        "upload-executor" to { throw IllegalStateException("interrupted") },
        "queue-db" to { order += "queue-db" },
      ),
      log = { message, _ -> logs += message },
    ).shutdown()

    assertEquals(listOf("capture", "queue-db"), order)
    assertEquals(1, logs.size)
  }
}
