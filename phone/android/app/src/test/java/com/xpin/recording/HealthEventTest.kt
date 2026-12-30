package com.xpin.recording

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HealthEventTest {
  private val deviceId = "dev-1"

  @Test
  fun `a self-check event carries the check map and its overall verdict`() {
    val result = SelfCheck.evaluate(selfCheckInput(nowMs = 42_000L, batteryPct = 9))

    val event = HealthEvent.selfCheck(result, deviceId)

    assertEquals(42_000L, event.ts)
    assertEquals(deviceId, event.deviceId)
    assertEquals(HealthEventType.SELFCHECK, event.type)
    assertFalse(event.ok)
    assertEquals(result.checks, event.checks)
    assertNull(event.gap)
  }

  @Test
  fun `a killed event carries the app-killed gap and is not ok`() {
    val gap = GapRecord(startedAtMs = 10_000L, endedAtMs = 70_000L, reason = GapReason.APP_KILLED)

    val event = HealthEvent.killed(gap, deviceId, ts = 90_000L)

    assertEquals(HealthEventType.KILLED, event.type)
    assertFalse(event.ok)
    assertEquals(HealthGap(10_000L, 70_000L, "app-killed"), event.gap)
    assertEquals(emptyMap<String, Boolean>(), event.checks)
  }

  @Test
  fun `a killed gap from the session watch becomes a killed health event`() {
    val store = MapStore()
    SessionWatch(store).beginSession(10_000L)
    SessionWatch(store).markAlive(40_000L)

    val gap = SessionWatch(store).beginSession(100_000L)
    assertEquals(
      HealthEvent(
        ts = 100_000L,
        deviceId = deviceId,
        type = HealthEventType.KILLED,
        ok = false,
        gap = HealthGap(40_000L, 100_000L, "app-killed"),
      ),
      gap?.let { HealthEvent.killed(it, deviceId, 100_000L) },
    )
  }

  @Test
  fun `a boot event is informational`() {
    val event = HealthEvent.booted(deviceId, ts = 5_000L)

    assertEquals(HealthEventType.BOOTED, event.type)
    assertTrue(event.ok)
  }

  @Test
  fun `the wire payload matches the POST v1 health contract`() {
    val result = SelfCheck.evaluate(selfCheckInput(nowMs = 42_000L))
    val json = JSONObject(HealthEvent.selfCheck(result, deviceId).toJson())

    assertEquals(
      setOf("ts", "deviceId", "type", "ok", "checks"),
      json.keys().asSequence().toSet(),
    )
    assertEquals("selfcheck", json.getString("type"))
    assertEquals("dev-1", json.getString("deviceId"))
    assertTrue(json.getBoolean("ok"))
    assertTrue(json.getJSONObject("checks").getBoolean("service"))
    assertFalse(json.has("gap"))
  }

  @Test
  fun `a killed payload adds the gap object`() {
    val event = HealthEvent.killed(
      GapRecord(10_000L, 70_000L, GapReason.APP_KILLED),
      deviceId,
      ts = 90_000L,
    )
    val json = JSONObject(event.toJson())

    assertEquals("killed", json.getString("type"))
    assertFalse(json.getBoolean("ok"))
    val gap = json.getJSONObject("gap")
    assertEquals(10_000L, gap.getLong("startedAtMs"))
    assertEquals(70_000L, gap.getLong("endedAtMs"))
    assertEquals("app-killed", gap.getString("reason"))
  }

  @Test
  fun `events round-trip through json and unknown types stay out`() {
    val event = HealthEvent.killed(
      GapRecord(10_000L, 70_000L, GapReason.APP_KILLED),
      deviceId,
      ts = 90_000L,
    )
    assertEquals(event, HealthEvent.fromJson(event.toJson()))

    assertNull(HealthEvent.fromJson("not json"))
    assertNull(HealthEvent.fromJson("{\"ts\":1,\"deviceId\":\"d\",\"type\":\"meltdown\",\"ok\":true}"))
  }
}

class HealthQueueTest {
  private val store = MapStore()
  private val queue = HealthQueue(store)

  private fun event(ts: Long, type: HealthEventType = HealthEventType.SELFCHECK) = HealthEvent(
    ts = ts,
    deviceId = "dev-1",
    type = type,
    ok = true,
  )

  @Test
  fun `queued events come back oldest first and survive a restart`() {
    queue.enqueue(event(1_000L))
    queue.enqueue(event(2_000L, HealthEventType.KILLED))

    val reopened = HealthQueue(store)
    assertEquals(listOf(1_000L, 2_000L), reopened.pending().map { it.ts })
    assertEquals(2, reopened.size())
  }

  @Test
  fun `a sent event leaves the queue and the rest stay`() {
    queue.enqueue(event(1_000L))
    queue.enqueue(event(2_000L))

    queue.markSent(queue.pending().first())

    assertEquals(listOf(2_000L), HealthQueue(store).pending().map { it.ts })
  }

  @Test
  fun `the queue keeps at most twenty events and drops the oldest`() {
    repeat(25) { index -> queue.enqueue(event((index + 1) * 1_000L)) }

    val pending = HealthQueue(store).pending()
    assertEquals(20, pending.size)
    assertEquals(6_000L, pending.first().ts)
    assertEquals(25_000L, pending.last().ts)
  }

  @Test
  fun `an empty queue is empty and corrupt rows are skipped`() {
    assertEquals(0, HealthQueue(MapStore()).size())
    assertEquals(emptyList<HealthEvent>(), HealthQueue(MapStore()).pending())

    store.putString("health_queue", "{\"ts\":1,\"deviceId\":\"d\",\"type\":\"booted\",\"ok\":true}\nnoise")
    val reopened = HealthQueue(store)
    assertEquals(1, reopened.size())
    assertEquals(HealthEventType.BOOTED, reopened.pending().first().type)
  }

  @Test
  fun `clearing the queue keeps the store empty`() {
    queue.enqueue(event(1_000L))
    queue.clear()

    assertEquals(0, HealthQueue(store).size())
  }
}
