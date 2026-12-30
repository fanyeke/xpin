package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every check normal unless a test overrides it. */
internal fun selfCheckInput(
  nowMs: Long = 1_000_000L,
  serviceRunning: Boolean = true,
  notificationPresent: Boolean = true,
  ignoringBatteryOptimizations: Boolean = true,
  recording: Boolean = true,
  lastSegmentAtMs: Long? = nowMs - 60_000L,
  batteryPct: Int? = 80,
  vadEnabled: Boolean = false,
  lastSpeechAtMs: Long? = null,
  localNetworkGranted: Boolean? = null,
): SelfCheckInput = SelfCheckInput(
  nowMs = nowMs,
  serviceRunning = serviceRunning,
  notificationPresent = notificationPresent,
  ignoringBatteryOptimizations = ignoringBatteryOptimizations,
  recording = recording,
  lastSegmentAtMs = lastSegmentAtMs,
  batteryPct = batteryPct,
  vadEnabled = vadEnabled,
  lastSpeechAtMs = lastSpeechAtMs,
  localNetworkGranted = localNetworkGranted,
)

class SelfCheckTest {
  private val normal = selfCheckInput()

  @Test
  fun `android 17 reports a missing local network permission as its own failure`() {
    val result = SelfCheck.evaluate(selfCheckInput(localNetworkGranted = false))

    assertFalse(result.ok)
    assertEquals(listOf("local_network"), result.failures)
    assertEquals(6, result.checks.size)
  }

  @Test
  fun `granting the local network permission passes on android 17`() {
    val result = SelfCheck.evaluate(selfCheckInput(localNetworkGranted = true))

    assertTrue(result.ok)
    assertEquals(SelfCheck.CHECK_LOCAL_NETWORK, result.checks.keys.last())
  }

  @Test
  fun `below android 17 the local network check does not exist`() {
    val result = SelfCheck.evaluate(selfCheckInput(localNetworkGranted = null))

    assertEquals(5, result.checks.size)
    assertFalse(result.checks.containsKey(SelfCheck.CHECK_LOCAL_NETWORK))
  }

  @Test
  fun `five checks run and all normal is ok`() {
    val result = SelfCheck.evaluate(normal)

    assertEquals(
      listOf("service", "notification", "battery_optimization", "recent_segment", "battery"),
      result.checks.keys.toList(),
    )
    assertEquals(5, result.checks.size)
    assertTrue(result.ok)
    assertEquals(emptyList<String>(), result.failures)
    assertEquals(normal.nowMs, result.ts)
  }

  @Test
  fun `a foreground service that is not running is the only failure`() {
    val result = SelfCheck.evaluate(selfCheckInput(serviceRunning = false))

    assertFalse(result.ok)
    assertEquals(listOf("service"), result.failures)
  }

  @Test
  fun `a missing ongoing notification is reported`() {
    val result = SelfCheck.evaluate(selfCheckInput(notificationPresent = false))

    assertFalse(result.ok)
    assertEquals(listOf("notification"), result.failures)
  }

  @Test
  fun `not being on the battery optimization allowlist is reported`() {
    val result = SelfCheck.evaluate(selfCheckInput(ignoringBatteryOptimizations = false))

    assertFalse(result.ok)
    assertEquals(listOf("battery_optimization"), result.failures)
  }

  @Test
  fun `a segment older than twenty minutes is stale only while recording`() {
    val stale = selfCheckInput(lastSegmentAtMs = 1_000_000L - 20 * 60 * 1000L - 1L)
    assertEquals(listOf("recent_segment"), SelfCheck.evaluate(stale).failures)

    val onTime = selfCheckInput(lastSegmentAtMs = 1_000_000L - 20 * 60 * 1000L)
    assertTrue(SelfCheck.evaluate(onTime).ok)

    val notRecording = stale.copy(recording = false)
    assertTrue(SelfCheck.evaluate(notRecording).ok)
  }

  @Test
  fun `no segment written yet in this session is not counted as stale`() {
    val fresh = selfCheckInput(lastSegmentAtMs = null, nowMs = 1_000_000L + 60 * 60 * 1000L)

    assertTrue(SelfCheck.evaluate(fresh).ok)
  }

  @Test
  fun `a quiet VAD session writes no segment and is not reported as stale`() {
    val quiet = selfCheckInput(
      lastSegmentAtMs = 1_000_000L - 3 * 60 * 60 * 1000L,
      vadEnabled = true,
      lastSpeechAtMs = null,
    )

    val result = SelfCheck.evaluate(quiet)

    assertTrue(result.ok)
    assertEquals(emptyList<String>(), result.failures)
  }

  @Test
  fun `VAD gated speech inside twenty minutes without a segment is stale`() {
    val result = SelfCheck.evaluate(
      selfCheckInput(
        lastSegmentAtMs = 1_000_000L - 25 * 60 * 1000L,
        vadEnabled = true,
        lastSpeechAtMs = 1_000_000L - 5 * 60 * 1000L,
      ),
    )

    assertFalse(result.ok)
    assertEquals(listOf("recent_segment"), result.failures)
  }

  @Test
  fun `with VAD off twenty quiet minutes are still stale`() {
    val result = SelfCheck.evaluate(
      selfCheckInput(
        lastSegmentAtMs = 1_000_000L - 25 * 60 * 1000L,
        vadEnabled = false,
        lastSpeechAtMs = 1_000_000L - 5 * 60 * 1000L,
      ),
    )

    assertEquals(listOf("recent_segment"), result.failures)
  }

  @Test
  fun `speech older than twenty minutes is quiet enough to be normal`() {
    val quiet = selfCheckInput(
      lastSegmentAtMs = 1_000_000L - 3 * 60 * 60 * 1000L,
      vadEnabled = true,
      lastSpeechAtMs = 1_000_000L - 20 * 60 * 1000L - 1L,
    )

    assertTrue(SelfCheck.evaluate(quiet).ok)

    val atEdge = quiet.copy(lastSpeechAtMs = 1_000_000L - 20 * 60 * 1000L)
    assertEquals(listOf("recent_segment"), SelfCheck.evaluate(atEdge).failures)
  }

  @Test
  fun `low battery warns but an unknown battery level stays normal`() {
    assertEquals(
      listOf("battery"),
      SelfCheck.evaluate(selfCheckInput(batteryPct = 14)).failures,
    )
    assertTrue(SelfCheck.evaluate(selfCheckInput(batteryPct = 15)).ok)
    assertTrue(SelfCheck.evaluate(selfCheckInput(batteryPct = null)).ok)
  }

  @Test
  fun `failures keep the documented check order`() {
    val result = SelfCheck.evaluate(
      selfCheckInput(
        serviceRunning = false,
        ignoringBatteryOptimizations = false,
        batteryPct = 5,
      ),
    )

    assertEquals(listOf("service", "battery_optimization", "battery"), result.failures)
    assertEquals(2, result.checks.values.count { it })
  }
}

class SelfCheckStoreTest {
  private val store = MapStore()
  private val results = SelfCheckStore(store)

  private fun result(ts: Long, ok: Boolean = true): SelfCheckResult =
    SelfCheck.evaluate(selfCheckInput(nowMs = ts, serviceRunning = ok))

  @Test
  fun `the latest check and the history read back after a restart`() {
    results.save(result(10_000L))
    results.save(result(20_000L, ok = false))

    val reopened = SelfCheckStore(store)
    val latest = reopened.latest()
    assertEquals(20_000L, latest?.ts)
    assertEquals(false, latest?.ok)
    assertEquals(listOf("service"), latest?.failures)
    assertEquals(listOf(20_000L, 10_000L), reopened.history().map { it.ts })
  }

  @Test
  fun `history keeps the fifty newest checks`() {
    repeat(60) { index -> results.save(result(index * 1_000L)) }

    val history = SelfCheckStore(store).history()
    assertEquals(50, history.size)
    assertEquals(59_000L, history.first().ts)
    assertEquals(10_000L, history.last().ts)
  }

  @Test
  fun `a store with no checks yet reports unknown`() {
    assertNull(SelfCheckStore(MapStore()).latest())
    assertEquals(emptyList<SelfCheckResult>(), SelfCheckStore(MapStore()).history())
  }

  @Test
  fun `corrupt rows are skipped instead of guessed`() {
    store.putString("selfcheck_history", "1000|service=1\nnonsense\n3000|service=0,battery=1")
    store.putString("selfcheck_latest", "broken")

    val reopened = SelfCheckStore(store)
    assertNull(reopened.latest())
    assertEquals(listOf(3_000L, 1_000L), reopened.history().map { it.ts })
  }
}
