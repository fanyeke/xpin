package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.TimeZone

class SegmentStoreTest {
  @get:Rule
  val temp = TemporaryFolder()

  private fun store() = SegmentStore(File(temp.root, "segments"))

  private fun writeTempSegment(store: SegmentStore, segmentId: String, audioMillis: Long) {
    WavWriter(store.tempFile(segmentId)).use { writer ->
      writer.write(ByteArray((audioMillis * 32).toInt()) { 7 }, 0, (audioMillis * 32).toInt())
    }
  }

  private fun info(
    id: String,
    startedAtMs: Long = 1_700_000_000_000L,
    durationMs: Long = 20_000L,
    prevGapMs: Long? = null,
    interruptionBefore: InterruptionBefore = InterruptionBefore.NONE,
  ) = SegmentInfo(id, startedAtMs, durationMs, prevGapMs, interruptionBefore)

  @Test
  fun `finalize renames the tmp file to wav and leaves a pending segment`() {
    val store = store()
    val segmentId = "dev-1-1"
    writeTempSegment(store, segmentId, 1_000L)

    store.finalizeSegment(info(segmentId, durationMs = 1_000L), "dev")

    assertFalse(store.tempFile(segmentId).exists())
    assertTrue(store.wavFile(segmentId).exists())
    assertEquals(44L + 1_000L * 32L, store.wavFile(segmentId).length())
    assertEquals(1, store.pendingCount())
    assertEquals(0, store.uploadedCount())
    val pending = store.pendingSegments().single()
    assertEquals(info(segmentId, durationMs = 1_000L), pending.info)
    assertEquals("dev", pending.deviceId)
  }

  @Test
  fun `the trigger is written into the sidecar and read back`() {
    val store = store()
    val segmentId = "dev-3-1"
    writeTempSegment(store, segmentId, 1_000L)

    store.finalizeSegment(info(segmentId, durationMs = 1_000L).copy(gated = true), "dev")

    val pending = store.pendingSegments().single()
    assertEquals(SegmentTrigger.VAD, pending.trigger)
    assertTrue(pending.info.gated)
  }

  @Test
  fun `a sidecar written before the trigger existed still reads as continuous`() {
    val store = store()
    val segmentId = "dev-3-2"
    writeTempSegment(store, segmentId, 1_000L)
    store.finalizeSegment(info(segmentId, durationMs = 1_000L), "dev")
    val meta = store.metaFile(segmentId)
    assertTrue(meta.exists())
    meta.writeText(
      meta.readLines().filterNot { it.startsWith("trigger=") }.joinToString("\n") + "\n",
    )

    val pending = store.pendingSegments().single()

    assertEquals(SegmentTrigger.CONTINUOUS, pending.trigger)
    assertFalse(pending.info.gated)
  }

  @Test
  fun `meta round trip preserves gap and interruption reason`() {
    val store = store()
    val segmentId = "dev-2-7"
    writeTempSegment(store, segmentId, 500L)
    val original = info(
      segmentId,
      startedAtMs = 1_700_000_123_456L,
      durationMs = 500L,
      prevGapMs = 12_345L,
      interruptionBefore = InterruptionBefore.CALL,
    )
    val firstId = "dev-2-6"
    writeTempSegment(store, firstId, 500L)
    val noGap = info(firstId, startedAtMs = 1_699_999_000_000L, durationMs = 500L, prevGapMs = null)

    store.finalizeSegment(original, "dev")
    store.finalizeSegment(noGap, "dev")
    val reopened = store()
    val pending = reopened.pendingSegments().associateBy { it.info.segmentId }

    assertEquals(original, pending.getValue(segmentId).info)
    assertEquals("dev", pending.getValue(segmentId).deviceId)
    assertNull(pending.getValue(firstId).info.prevGapMs)
    assertEquals(InterruptionBefore.NONE, pending.getValue(firstId).info.interruptionBefore)
  }

  @Test
  fun `markUploaded keeps the audio file and drops it from pending`() {
    val store = store()
    val segmentId = "dev-1-2"
    writeTempSegment(store, segmentId, 1_000L)
    store.finalizeSegment(info(segmentId, durationMs = 1_000L), "dev")

    store.markUploaded(segmentId)

    assertTrue(store.wavFile(segmentId).exists())
    assertFalse(store.metaFile(segmentId).exists())
    assertEquals(0, store.pendingCount())
    assertEquals(1, store.uploadedCount())
  }

  @Test
  fun `pending segments are ordered by start time`() {
    val store = store()
    listOf("dev-1-2" to 2_000L, "dev-1-1" to 1_000L, "dev-1-3" to 3_000L).forEach { (id, start) ->
      writeTempSegment(store, id, 100L)
      store.finalizeSegment(info(id, startedAtMs = start, durationMs = 100L), "dev")
    }

    assertEquals(listOf("dev-1-1", "dev-1-2", "dev-1-3"), store.pendingSegments().map { it.info.segmentId })
  }

  @Test
  fun `cleanupTempFiles removes leftover temp files only`() {
    val store = store()
    writeTempSegment(store, "dev-1-9", 100L)
    writeTempSegment(store, "dev-1-8", 100L)
    store.finalizeSegment(info("dev-1-8", durationMs = 100L), "dev")

    store.cleanupTempFiles()

    assertFalse(store.tempFile("dev-1-9").exists())
    assertTrue(store.wavFile("dev-1-8").exists())
  }

  @Test
  fun `corrupt meta is treated as unknown instead of a guessed pending segment`() {
    val store = store()
    store.directory.mkdirs()
    File(store.directory, "broken.meta").writeText("not-a-properties-file")

    assertEquals(0, store.pendingCount())
    assertNull(store.pendingSegments().firstOrNull { it.info.segmentId == "broken" })
  }
}

class TimeFormatsTest {
  @Test
  fun `started-at renders iso8601 with the local offset`() {
    val epochMs = 1_700_000_000_000L

    assertEquals(
      "2023-11-15T06:13:20.000+08:00",
      TimeFormats.iso8601(epochMs, TimeZone.getTimeZone("Asia/Shanghai")),
    )
    assertEquals(
      "2023-11-14T17:13:20.000-05:00",
      TimeFormats.iso8601(epochMs, TimeZone.getTimeZone("America/New_York")),
    )
  }

  @Test
  fun `day key follows the supplied time zone`() {
    val epochMs = 1_700_000_000_000L

    assertEquals("2023-11-15", TimeFormats.dayKey(epochMs, TimeZone.getTimeZone("Asia/Shanghai")))
    assertEquals("2023-11-14", TimeFormats.dayKey(epochMs, TimeZone.getTimeZone("America/New_York")))
    assertEquals("2023-11-14", TimeFormats.dayKey(epochMs, TimeZone.getTimeZone("UTC")))
  }

  @Test
  fun `notification duration renders hours minutes and seconds`() {
    assertEquals("0:00:00", TimeFormats.formatDuration(0L))
    assertEquals("0:01:01", TimeFormats.formatDuration(61_000L))
    assertEquals("1:01:05", TimeFormats.formatDuration(3_665_000L))
    assertEquals("0:00:00", TimeFormats.formatDuration(-5_000L))
  }
}

class RecorderStatsTest {
  private class FakeStore : KeyValueStore {
    val values = mutableMapOf<String, String>()
    override fun getString(key: String): String? = values[key]
    override fun putString(key: String, value: String) {
      values[key] = value
    }
  }

  private val shanghai = TimeZone.getTimeZone("Asia/Shanghai")

  @Test
  fun `recorded durations accumulate per local day`() {
    val store = FakeStore()
    val stats = RecorderStats(store, shanghai)
    val morning = 1_700_000_000_000L // 2023-11-15 06:13:20 +08:00

    stats.addRecordedMs(morning, 20_000L)
    stats.addRecordedMs(morning + 60_000L, 20_000L)

    assertEquals(40_000L, stats.todayRecordedMs(morning))
    assertEquals(40_000L, RecorderStats(store, shanghai).todayRecordedMs(morning + 3_600_000L))
  }

  @Test
  fun `a new local day starts from zero`() {
    val store = FakeStore()
    val stats = RecorderStats(store, shanghai)
    val morning = 1_700_000_000_000L
    stats.addRecordedMs(morning, 20_000L)

    val nextDay = morning + 24L * 3_600_000L
    assertEquals(0L, stats.todayRecordedMs(nextDay))
    stats.addRecordedMs(nextDay, 5_000L)
    assertEquals(5_000L, stats.todayRecordedMs(nextDay))
    assertEquals(20_000L, stats.todayRecordedMs(morning))
  }
}
