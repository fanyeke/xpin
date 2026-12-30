package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

private const val SINK_FRAME_BYTES = 1_024
private const val SINK_FRAME_MS = 32L

private fun sinkSilenceFrame(): ByteArray = ByteArray(SINK_FRAME_BYTES)

private fun sinkVoiceFrame(): ByteArray {
  val frame = ByteArray(SINK_FRAME_BYTES)
  for (i in 0 until SINK_FRAME_BYTES / 2) {
    val sample = if (i % 2 == 0) 8000 else -8000
    frame[2 * i] = (sample and 0xFF).toByte()
    frame[2 * i + 1] = ((sample shr 8) and 0xFF).toByte()
  }
  return frame
}

/** Engine + [SegmentRecorder] wired the way [RecorderService] wires them, minus the Android parts. */
private class SinkHarness(root: File, vadEnabled: Boolean) {
  val store = SegmentStore(File(root, "segments"))
  val db = JdbcSqlDatabase.open(File(root, "queue.db"))
  val queue = SegmentQueue(db)
  val stats = RecorderStats(MapStore())
  val clock = TestClock(1_700_000_000_000L)
  val queued = mutableListOf<SegmentInfo>()
  val gaps = mutableListOf<GapRecord>()
  val gate = VadGate(VadConfig(), EnergySpeechDetector(), enabled = vadEnabled)
  val sink = SegmentRecorder(
    store = store,
    stats = stats,
    queue = queue,
    config = RecorderConfig(),
    deviceId = { "dev-1" },
    nowMs = { clock.nowMs() },
    onSegmentQueued = { queued += it },
    onStateChanged = {},
    onGapRecorded = { gaps += it },
  )
  val engine = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
    gate,
  )

  fun feed(frame: ByteArray, times: Int) {
    repeat(times) {
      engine.onAudioFrame(frame, frame.size)
      clock.advance(SINK_FRAME_MS)
    }
  }

  fun close() {
    db.close()
  }
}

class SegmentRecorderTest {
  @get:Rule
  val temp = TemporaryFolder()

  @Test
  fun `a segment the VAD opened is queued with trigger vad`() {
    val harness = SinkHarness(temp.root, vadEnabled = true)
    harness.engine.start()

    harness.feed(sinkVoiceFrame(), 60)
    harness.feed(sinkSilenceFrame(), 80)

    val row = harness.queue.all().single()
    assertEquals(SegmentTrigger.VAD, row.trigger)
    assertEquals(60 * SINK_FRAME_MS, row.durationMs)
    assertTrue(harness.store.wavFile(row.segmentId).exists())
    assertEquals(listOf(row.segmentId), harness.queued.map { it.segmentId })
    assertFalse(harness.store.metaFile(row.segmentId).exists() && row.wavPath.isBlank())
    harness.close()
  }

  @Test
  fun `a segment recorded with the VAD off is queued with trigger continuous`() {
    val harness = SinkHarness(temp.root, vadEnabled = false)
    harness.engine.start()

    harness.feed(sinkSilenceFrame(), 50)
    harness.engine.stop()

    val row = harness.queue.all().single()
    assertEquals(SegmentTrigger.CONTINUOUS, row.trigger)
    assertEquals(50 * SINK_FRAME_MS, row.durationMs)
    harness.close()
  }

  @Test
  fun `a discarded burst does not count as speech for the self-check`() {
    val harness = SinkHarness(temp.root, vadEnabled = true)
    harness.engine.start()
    harness.clock.advance(60_000L)

    harness.feed(sinkVoiceFrame(), 20)
    harness.feed(sinkSilenceFrame(), 80)

    // Nothing was kept, so the "20 minutes without a new segment" clock must not be reset.
    assertEquals(null, harness.stats.lastSpeechAtMs())
    harness.close()
  }

  @Test
  fun `a kept segment marks the time of the newest speech`() {
    val harness = SinkHarness(temp.root, vadEnabled = true)
    harness.engine.start()

    harness.feed(sinkVoiceFrame(), 60)
    harness.feed(sinkSilenceFrame(), 80)

    val marked = harness.stats.lastSpeechAtMs()
    assertTrue("speech inside a kept segment counts", marked != null && marked >= 1_700_000_000_000L)
    harness.close()
  }

  @Test
  fun `a burst the VAD discards never reaches the queue or the stats`() {
    val harness = SinkHarness(temp.root, vadEnabled = true)
    harness.engine.start()

    harness.feed(sinkVoiceFrame(), 20)
    harness.feed(sinkSilenceFrame(), 80)

    assertTrue(harness.queue.all().isEmpty())
    assertTrue(harness.queued.isEmpty())
    assertEquals(0L, harness.stats.todayRecordedMs(harness.clock.nowMs()))
    assertFalse(harness.store.tempFile("dev-1-1-1").exists())
    harness.close()
  }
}
