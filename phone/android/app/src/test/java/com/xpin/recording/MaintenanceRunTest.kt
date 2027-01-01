package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MaintenanceRunTest {
  private val clock = TestClock(1_700_000_000_000L)
  private val logs = mutableListOf<String>()

  private fun run(waitMs: Long = 30_000L) = MaintenanceRun(waitMs, { clock.nowMs() }, { logs += it })

  @Test
  fun `a maintenance run keeps the service up until the reconcile has run`() {
    val run = run()

    // Nothing left to upload, but the computer has not been asked about the day yet.
    assertTrue(run.shouldStay(0))

    run.reconcileFinished()

    assertFalse("the queue is empty and the day was checked", run.shouldStay(0))
    assertTrue(logs.isEmpty())
  }

  @Test
  fun `rows still waiting keep the maintenance run alive after the reconcile`() {
    val run = run()
    run.reconcileFinished()

    assertTrue(run.shouldStay(1))
    assertFalse(run.shouldStay(0))
  }

  @Test
  fun `a maintenance run that cannot finish is given up at the deadline and logged`() {
    val run = run()
    clock.advance(30_000L)

    assertFalse("the deadline passed", run.shouldStay(0))
    assertEquals(1, logs.size)
    assertTrue(logs[0].contains("30000"))
  }

  @Test
  fun `a standing reconcile keeps the run up until it reports back`() {
    val run = run()
    clock.advance(10_000L)

    assertTrue(run.shouldStay(0))
    run.reconcileFinished()
    assertFalse(run.shouldStay(0))
  }
}

class ServiceStartTest {
  @Test
  fun `the intent extra turns a start into a maintenance run`() {
    assertEquals(ServiceStart.MAINTENANCE, ServiceStarts.of(null, ServiceStarts.MODE_MAINTENANCE))
    // The mode wins over any action: the phone must never start recording by accident.
    assertEquals(
      ServiceStart.MAINTENANCE,
      ServiceStarts.of(ServiceStarts.ACTION_START, ServiceStarts.MODE_MAINTENANCE),
    )
  }

  @Test
  fun `the actions keep their meaning`() {
    assertEquals(ServiceStart.RECORD, ServiceStarts.of(ServiceStarts.ACTION_START, null))
    assertEquals(ServiceStart.PAUSE, ServiceStarts.of(ServiceStarts.ACTION_PAUSE, null))
    assertEquals(ServiceStart.RESUME, ServiceStarts.of(ServiceStarts.ACTION_RESUME, null))
    assertEquals(ServiceStart.STOP, ServiceStarts.of(ServiceStarts.ACTION_STOP, null))
    assertEquals(
      ServiceStart.CONFIG_CHANGED,
      ServiceStarts.of(ServiceStarts.ACTION_CONFIG_CHANGED, null),
    )
    assertEquals(
      ServiceStart.PLAYBACK_STARTED,
      ServiceStarts.of(ServiceStarts.ACTION_PLAYBACK_STARTED, null),
    )
    assertEquals(
      ServiceStart.PLAYBACK_ENDED,
      ServiceStarts.of(ServiceStarts.ACTION_PLAYBACK_ENDED, null),
    )
    assertEquals(ServiceStart.NOTHING, ServiceStarts.of(null, null))
    assertEquals(ServiceStart.NOTHING, ServiceStarts.of("com.xpin.recording.action.UNKNOWN", null))
    // An unknown mode is not maintenance: it falls back to the action it came with.
    assertEquals(ServiceStart.STOP, ServiceStarts.of(ServiceStarts.ACTION_STOP, "something-else"))
  }

  @Test
  fun `only a recording start drives the microphone`() {
    assertTrue(ServiceStarts.startsCapture(ServiceStart.RECORD))
    assertTrue(ServiceStarts.startsCapture(ServiceStart.RESUME))
    assertFalse("维护模式不采集", ServiceStarts.startsCapture(ServiceStart.MAINTENANCE))
    assertFalse(ServiceStarts.startsCapture(ServiceStart.STOP))
    assertFalse(ServiceStarts.startsCapture(ServiceStart.PAUSE))
    assertFalse(ServiceStarts.startsCapture(ServiceStart.PLAYBACK_STARTED))
    assertFalse(ServiceStarts.startsCapture(ServiceStart.PLAYBACK_ENDED))
    assertFalse(ServiceStarts.startsCapture(ServiceStart.NOTHING))
  }
}
