package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * Acceptance regression for the trial feedback: while recording with VAD on, silence has no WAV
 * bytes, yet "今日累计" must still advance with recording wall-clock time; pause stops it and resume
 * continues from the paused total.
 */
class TrialRecordingTimerTest {
  @get:Rule
  val temp = TemporaryFolder()

  @Test
  fun `silent gated recording advances today total, pause holds it and resume continues`() {
    val clock = TestClock(1_700_000_000_000L)
    val store = MapStore()
    val db = JdbcSqlDatabase.open(File(temp.root, "queue.db"))
    try {
      val queue = SegmentQueue(db)
      val vad = VadGate(VadConfig(), EnergySpeechDetector())
      val sink = object : SegmentSink {
        override fun onSegmentStarted(info: SegmentInfo) = Unit
        override fun onAudio(bytes: ByteArray, offset: Int, length: Int) = Unit
        override fun onSegmentClosed(info: SegmentInfo) = Unit
      }
      val engine = RecorderEngine(
        RecorderConfig(),
        clock,
        SegmentIdGenerator("dev-1", 1),
        sink,
        vad,
      )
      fun snapshot(): RecorderStatus = StatusSnapshot.build(
        engine = engine,
        stats = RecorderStats(store),
        queue = queue,
        settings = RecorderSettings(store),
        gapLog = GapLog(store),
        unauthorized = false,
        nowMs = clock.nowMs(),
      )

      engine.start()
      val silence = ByteArray(1024)
      repeat(100) {
        engine.onAudioFrame(silence, silence.size)
        clock.advance(32)
      }
      val whileRecording = snapshot()
      assertTrue(
        "recording with no speech must still advance today total, got ${whileRecording.todayRecordedMs}",
        whileRecording.todayRecordedMs >= 3_000L,
      )

      engine.pause(InterruptionBefore.PAUSE)
      clock.advance(5_000)
      val paused = snapshot()
      assertEquals(whileRecording.todayRecordedMs, paused.todayRecordedMs)

      engine.resume()
      repeat(100) {
        engine.onAudioFrame(silence, silence.size)
        clock.advance(32)
      }
      val afterResume = snapshot()
      assertTrue(
        "resume must continue from the paused total, got ${afterResume.todayRecordedMs}",
        afterResume.todayRecordedMs >= whileRecording.todayRecordedMs + 3_000L,
      )
    } finally {
      db.close()
    }
  }
}
