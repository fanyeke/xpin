package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StopDrainTest {
  private val clock = TestClock(1_700_000_000_000L)
  private val logs = mutableListOf<String>()

  private fun drain(waitMs: Long = 30_000L) =
    StopDrain(waitMs, { clock.nowMs() }, log = { logs += it })

  @Test
  fun `the service stays alive while the last segments are still uploading`() {
    val drain = drain()
    drain.begin()

    assertTrue("pending rows keep the service up", drain.shouldStay(2))
    clock.advance(10_000L)
    assertTrue("still within the thirty second window", drain.shouldStay(1))

    assertFalse("the queue is empty, the service can go", drain.shouldStay(0))
    assertTrue(logs.isEmpty())
  }

  @Test
  fun `nothing to upload lets the service stop at once`() {
    val drain = drain()
    drain.begin()

    assertFalse(drain.shouldStay(0))
    assertTrue(logs.isEmpty())
  }

  @Test
  fun `a queue that cannot be emptied is given up at the deadline and logged once`() {
    val drain = drain()
    drain.begin()
    clock.advance(29_999L)
    assertTrue(drain.shouldStay(1))

    clock.advance(1L)
    assertFalse("the deadline passed", drain.shouldStay(1))
    assertEquals(1, logs.size)
    assertTrue("the event names the row it gave up on: ${logs[0]}", logs[0].contains("1"))
    assertTrue(logs[0].contains("30000"))

    // The next pass must not turn one abandoned wait into a stream of log lines.
    assertFalse(drain.shouldStay(1))
    assertEquals(1, logs.size)
  }

  @Test
  fun `asking again cannot stretch a deadline already set`() {
    val drain = drain()
    drain.begin()
    clock.advance(20_000L)
    drain.begin()
    clock.advance(10_000L)

    assertFalse("the first deadline still holds", drain.shouldStay(1))
  }

  @Test
  fun `an extra step in the same wait keeps the service up until it is done`() {
    val drain = drain()
    drain.begin()

    // A maintenance run is not finished while it still has to ask the computer about the day.
    assertTrue(drain.shouldStay(0, extraWork = true))
    assertFalse(drain.shouldStay(0, extraWork = false))
  }
}
