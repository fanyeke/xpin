package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Calendar
import java.util.TimeZone

/** Wall-clock "今日累计" behavior around pause, call, stop, a fresh start and a cold app start. */
class RecordingTimerTest {
  @get:Rule
  val temp = TemporaryFolder()

  private class Harness(root: File, private val store: MapStore = MapStore()) {
    val clock = TestClock(1_700_000_000_000L)
    val stats = RecorderStats(store)
    private val db = JdbcSqlDatabase.open(File(root, "queue.db"))
    private val queue = SegmentQueue(db)
    private val settings = RecorderSettings(store)
    private val gapLog = GapLog(store)
    private val vad = VadGate(VadConfig(), EnergySpeechDetector())
    private val sink = object : SegmentSink {
      override fun onSegmentStarted(info: SegmentInfo) = Unit
      override fun onAudio(bytes: ByteArray, offset: Int, length: Int) = Unit
      override fun onSegmentClosed(info: SegmentInfo) = Unit
    }
    var engine = RecorderEngine(
      RecorderConfig(),
      clock,
      SegmentIdGenerator("dev-1", 1),
      sink,
      vad,
    )

    fun newEngine() {
      engine = RecorderEngine(
        RecorderConfig(),
        clock,
        SegmentIdGenerator("dev-1", 2),
        sink,
        VadGate(VadConfig(), EnergySpeechDetector()),
      )
    }

    fun snapshot(nowMs: Long = clock.nowMs()): RecorderStatus = StatusSnapshot.build(
      engine = engine,
      stats = stats,
      queue = queue,
      settings = settings,
      gapLog = gapLog,
      unauthorized = false,
      nowMs = nowMs,
    )

    fun recordSilence(ms: Long) {
      val silence = ByteArray(1_024)
      var elapsed = 0L
      while (elapsed < ms) {
        engine.onAudioFrame(silence, silence.size)
        clock.advance(32)
        elapsed += 32
      }
    }

    fun close() {
      db.close()
    }
  }

  @Test
  fun `call interruption holds the total and resume keeps growing`() {
    val h = Harness(temp.root)
    try {
      h.engine.start()
      h.recordSilence(3_200)
      val beforeCall = h.snapshot().todayRecordedMs
      assertTrue(beforeCall >= 3_000)

      h.engine.onFocusLost()
      h.clock.advance(4_000)
      assertEquals(beforeCall, h.snapshot().todayRecordedMs)

      h.engine.onFocusGained()
      h.recordSilence(3_200)
      val afterResume = h.snapshot().todayRecordedMs
      assertTrue(afterResume >= beforeCall + 3_000)
    } finally {
      h.close()
    }
  }

  @Test
  fun `stop holds the total and a fresh session keeps adding to today`() {
    val store = MapStore()
    val h = Harness(temp.root, store)
    try {
      h.engine.start()
      h.recordSilence(3_200)
      h.engine.stop()
      val stopped = h.snapshot().todayRecordedMs
      h.clock.advance(10_000)
      assertEquals(stopped, h.snapshot().todayRecordedMs)

      h.newEngine()
      h.engine.start()
      h.recordSilence(2_000)
      val second = h.snapshot().todayRecordedMs
      assertTrue("a new start continues today's accumulation", second >= stopped + 1_700)

      // A cold app start only has the persisted stats to go on.
      assertEquals(second, RecorderStats(store).todayRecordedMs(h.clock.nowMs()))
    } finally {
      h.close()
    }
  }

  @Test
  fun `wall time crossing local midnight lands in both day buckets`() {
    val zone = TimeZone.getTimeZone("Asia/Shanghai")
    val store = MapStore()
    val stats = RecorderStats(store, zone)
    val midnight = Calendar.getInstance(zone).apply {
      timeInMillis = 1_700_000_000_000L
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      add(Calendar.DAY_OF_YEAR, 1)
    }.timeInMillis

    stats.addRecordedInterval(midnight - 2_000, midnight + 3_000)

    assertEquals(2_000L, stats.todayRecordedMs(midnight - 1_000))
    assertEquals(3_000L, stats.todayRecordedMs(midnight + 1_000))
    assertEquals(3_000L, RecorderStats(store, zone).todayRecordedMs(midnight + 1_000))
    assertEquals(2_000L, RecorderStats(store, zone).todayRecordedMs(midnight - 1_000))
  }
}
