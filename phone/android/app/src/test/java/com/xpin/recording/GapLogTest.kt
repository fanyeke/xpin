package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GapRecordTest {
  @Test
  fun `duration comes from the recorded end and start`() {
    val gap = GapRecord(startedAtMs = 1_000L, endedAtMs = 4_500L, reason = GapReason.PAUSE)
    assertEquals(3_500L, gap.durationMs)
    assertEquals("pause", gap.reason.wire)
  }

  @Test
  fun `every documented reason has a stable wire value`() {
    assertEquals(
      listOf(
        "pause",
        "call",
        "focus-loss",
        "app-killed",
        "silent",
        "system-silenced",
        "unknown",
        "permission",
      ),
      GapReason.entries.map { it.wire },
    )
    GapReason.entries.forEach { assertEquals(it, GapReason.fromWire(it.wire)) }
  }
}

class GapLogTest {
  private val store = MapStore()
  private val log = GapLog(store)

  @Test
  fun `records start, end and reason and reads them back`() {
    log.add(GapRecord(1_000L, 5_000L, GapReason.CALL))

    val recent = log.recent(5)
    assertEquals(1, recent.size)
    assertEquals(GapRecord(1_000L, 5_000L, GapReason.CALL), recent[0])
  }

  @Test
  fun `returns the newest five events first`() {
    for (i in 1..7) {
      log.add(GapRecord(i * 1_000L, i * 1_000L + 500L, GapReason.SILENT))
    }

    val recent = log.recent(5)
    assertEquals(5, recent.size)
    assertEquals(listOf(7_000L, 6_000L, 5_000L, 4_000L, 3_000L), recent.map { it.startedAtMs })
  }

  @Test
  fun `the log survives a process restart`() {
    log.add(GapRecord(1_000L, 2_000L, GapReason.FOCUS_LOSS))
    log.add(GapRecord(3_000L, 9_000L, GapReason.APP_KILLED))

    val restarted = GapLog(store)
    assertEquals(
      listOf(GapReason.APP_KILLED, GapReason.FOCUS_LOSS),
      restarted.recent(5).map { it.reason },
    )
  }

  @Test
  fun `all reasons round-trip through storage`() {
    GapReason.entries.forEachIndexed { index, reason ->
      log.add(GapRecord(index * 10L, index * 10L + 5L, reason))
    }
    val reloaded = GapLog(store).recent(10)
    assertEquals(GapReason.entries.toSet(), reloaded.map { it.reason }.toSet())
    assertEquals(GapReason.entries.size, reloaded.size)
  }

  @Test
  fun `unreadable rows are skipped instead of guessed`() {
    store.putString("gap_log", "1000|2000|pause\nbroken row\n3000|4000|silent")

    val recent = GapLog(store).recent(5)
    assertEquals(2, recent.size)
    assertEquals(listOf(GapReason.SILENT, GapReason.PAUSE), recent.map { it.reason })
  }

  @Test
  fun `old entries fall out of the stored window`() {
    val small = GapLog(store, limit = 3)
    repeat(6) { i -> small.add(GapRecord(i * 1_000L, i * 1_000L + 100L, GapReason.SILENT)) }

    assertEquals(3, small.recent(10).size)
    assertEquals(5_000L, small.recent(10).first().startedAtMs)
  }
}

class SessionWatchTest {
  private val store = MapStore()

  @Test
  fun `a session that never stopped reports an app-killed gap on the next start`() {
    val first = SessionWatch(store)
    first.beginSession(10_000L)
    first.markAlive(40_000L)

    val second = SessionWatch(store)
    val gap = second.beginSession(100_000L)

    assertEquals(GapRecord(40_000L, 100_000L, GapReason.APP_KILLED), gap)
  }

  @Test
  fun `a clean stop produces no app-killed gap`() {
    val first = SessionWatch(store)
    first.beginSession(10_000L)
    first.markAlive(40_000L)
    first.endSession()

    assertNull(SessionWatch(store).beginSession(100_000L))
  }

  @Test
  fun `the first start on a fresh install produces no gap`() {
    assertNull(SessionWatch(store).beginSession(100_000L))
  }

  @Test
  fun `the same crashed session is reported only once`() {
    val first = SessionWatch(store)
    first.beginSession(10_000L)
    first.markAlive(40_000L)

    val second = SessionWatch(store)
    assertEquals(GapRecord(40_000L, 100_000L, GapReason.APP_KILLED), second.beginSession(100_000L))
    second.endSession()
    assertNull(SessionWatch(store).beginSession(200_000L))
  }

  @Test
  fun `a session that dies before any heartbeat reports a gap from its own start`() {
    SessionWatch(store).beginSession(10_000L)

    assertEquals(
      GapRecord(10_000L, 100_000L, GapReason.APP_KILLED),
      SessionWatch(store).beginSession(100_000L),
    )
  }
}
