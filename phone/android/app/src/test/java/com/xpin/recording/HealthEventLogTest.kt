package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HealthEventLogTest {
  private val store = MapStore()
  private val log = HealthEventLog(store)

  private fun event(ts: Long, type: HealthEventType) = HealthEvent(
    ts = ts,
    deviceId = "dev-1",
    type = type,
    ok = type != HealthEventType.KILLED,
  )

  @Test
  fun `events are remembered newest first for the status screen`() {
    log.add(event(1_000L, HealthEventType.SELFCHECK))
    log.add(event(2_000L, HealthEventType.KILLED))

    val recent = HealthEventLog(store).recent(5)

    assertEquals(listOf(2_000L, 1_000L), recent.map { it.ts })
    assertEquals(HealthEventType.KILLED, recent.first().type)
  }

  @Test
  fun `the log keeps the ten newest events`() {
    repeat(14) { index ->
      log.add(event((index + 1) * 1_000L, HealthEventType.SELFCHECK))
    }

    val recent = HealthEventLog(store).recent(20)
    assertEquals(10, recent.size)
    assertEquals(14_000L, recent.first().ts)
    assertEquals(5_000L, recent.last().ts)
  }

  @Test
  fun `an empty or corrupt log is empty`() {
    assertEquals(emptyList<HealthEvent>(), HealthEventLog(MapStore()).recent(5))

    store.putString("health_log", "garbage\n{\"ts\":5,\"deviceId\":\"d\",\"type\":\"booted\",\"ok\":true}")
    val recent = HealthEventLog(store).recent(5)
    assertEquals(1, recent.size)
    assertTrue(recent.first().ok)
  }
}
