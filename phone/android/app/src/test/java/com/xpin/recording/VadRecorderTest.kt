package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val VAD_TEST_FRAME_BYTES = 1_024

private const val VAD_TEST_FRAME_MS = 32L

private fun vadSilenceFrame(): ByteArray = ByteArray(VAD_TEST_FRAME_BYTES)

/** Square wave at amplitude 8000 (~-12 dBFS RMS); the energy detector counts it as speech. */
private fun vadVoiceFrame(): ByteArray {
  val frame = ByteArray(VAD_TEST_FRAME_BYTES)
  for (i in 0 until VAD_TEST_FRAME_BYTES / 2) {
    val sample = if (i % 2 == 0) 8000 else -8000
    frame[2 * i] = (sample and 0xFF).toByte()
    frame[2 * i + 1] = ((sample shr 8) and 0xFF).toByte()
  }
  return frame
}

private class VadTestClock(var nowMs: Long) : Clock {
  override fun nowMs(): Long = nowMs

  fun advance(ms: Long) {
    nowMs += ms
  }
}

private class VadRecordingSink : SegmentSink {
  val started = mutableListOf<SegmentInfo>()
  val closed = mutableListOf<SegmentInfo>()
  val discarded = mutableListOf<SegmentInfo>()
  val gaps = mutableListOf<GapRecord>()
  var audioBytes: Long = 0L

  override fun onSegmentStarted(info: SegmentInfo) {
    started += info
  }

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
    audioBytes += length
  }

  override fun onSegmentClosed(info: SegmentInfo) {
    closed += info
  }

  override fun onSegmentDiscarded(info: SegmentInfo) {
    discarded += info
  }

  override fun onGap(gap: GapRecord) {
    gaps += gap
  }
}

class VadRecorderTest {
  private val t0 = 1_700_000_000_000L

  private fun engine(
    clock: VadTestClock,
    sink: VadRecordingSink,
    vad: VadGate?,
    segmentDurationMs: Long = 300_000L,
  ) = RecorderEngine(
    RecorderConfig(segmentDurationMs = segmentDurationMs),
    clock,
    SegmentIdGenerator("dev", 1),
    sink,
    vad,
  )

  private fun feed(engine: RecorderEngine, clock: VadTestClock, frame: ByteArray, times: Int) {
    repeat(times) {
      engine.onAudioFrame(frame, frame.size)
      clock.advance(VAD_TEST_FRAME_MS)
    }
  }

  private fun gated(): VadGate = VadGate(VadConfig(), EnergySpeechDetector())

  @Test
  fun `silence never opens a segment while the vad is on`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val engine = engine(clock, sink, gated())
    engine.start()

    feed(engine, clock, vadSilenceFrame(), 320)

    assertTrue("no segment from silence: ${sink.started}", sink.started.isEmpty())
    assertEquals(0L, sink.audioBytes)
    assertTrue(sink.closed.isEmpty())
  }

  @Test
  fun `speech opens a segment whose head is the 300ms pre-roll`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val engine = engine(clock, sink, gated())
    engine.start()

    feed(engine, clock, vadSilenceFrame(), 30)
    assertEquals(emptyList<SegmentInfo>(), sink.started)

    feed(engine, clock, vadVoiceFrame(), 10)

    assertEquals(1, sink.started.size)
    val segment = sink.started[0]
    val openedAt = t0 + 30 * VAD_TEST_FRAME_MS
    assertEquals(openedAt - 300L, segment.startedAtMs)
    // 300 ms of pre-roll plus the ten speech frames.
    assertEquals(300L * 32 + 10 * VAD_TEST_FRAME_BYTES.toLong(), sink.audioBytes)
  }

  @Test
  fun `two seconds of silence close the segment and the next speech reports a silent gap`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val engine = engine(clock, sink, gated())
    engine.start()

    feed(engine, clock, vadVoiceFrame(), 60)
    assertEquals(1, sink.started.size)
    assertEquals(0, sink.closed.size)

    feed(engine, clock, vadSilenceFrame(), 80)
    assertEquals(1, sink.closed.size)
    assertTrue(sink.discarded.isEmpty())
    assertEquals(60 * VAD_TEST_FRAME_MS, sink.closed[0].durationMs)

    feed(engine, clock, vadVoiceFrame(), 5)
    assertEquals(2, sink.started.size)
    assertEquals(1, sink.gaps.size)
    assertEquals(GapReason.SILENT, sink.gaps[0].reason)
    val gap = sink.gaps[0]
    assertEquals(sink.started[1].startedAtMs, gap.endedAtMs)
    assertEquals(gap.endedAtMs - gap.startedAtMs, sink.started[1].prevGapMs)
  }

  @Test
  fun `a burst shorter than one second is discarded instead of uploaded`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val engine = engine(clock, sink, gated())
    engine.start()

    feed(engine, clock, vadVoiceFrame(), 20)
    feed(engine, clock, vadSilenceFrame(), 80)

    assertTrue(sink.closed.isEmpty())
    assertEquals(1, sink.discarded.size)
    assertEquals(20 * VAD_TEST_FRAME_MS, sink.discarded[0].durationMs)
  }

  @Test
  fun `switching the vad off records silence again`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val gate = gated()
    val engine = engine(clock, sink, gate)
    engine.start()

    feed(engine, clock, vadSilenceFrame(), 100)
    assertTrue(sink.started.isEmpty())

    gate.enabled = false
    feed(engine, clock, vadSilenceFrame(), 10)

    assertEquals(1, sink.started.size)
    assertTrue(sink.audioBytes > 0L)
  }

  @Test
  fun `a pause resets the vad gate so the resumed segment starts clean`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val gate = gated()
    val engine = engine(clock, sink, gate)
    engine.start()

    feed(engine, clock, vadVoiceFrame(), 60)
    // 1.28 s of silence stays in the gate's pending buffer, then the user pauses.
    feed(engine, clock, vadSilenceFrame(), 40)
    assertEquals(0, sink.closed.size)
    engine.pause(InterruptionBefore.PAUSE)
    assertEquals(1, sink.closed.size)
    engine.resume()
    val beforeResume = sink.audioBytes

    feed(engine, clock, vadVoiceFrame(), 40)
    feed(engine, clock, vadSilenceFrame(), 80)

    // Only the forty frames recorded after the resume belong to the new segment.
    assertEquals(1_280L, sink.closed[1].durationMs)
    assertEquals(beforeResume + 40 * VAD_TEST_FRAME_BYTES.toLong(), sink.audioBytes)
  }

  @Test
  fun `turning the vad on in the middle of a segment keeps the audio already written`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val gate = VadGate(VadConfig(), EnergySpeechDetector(), enabled = false)
    val engine = engine(clock, sink, gate)
    engine.start()

    // Two minutes with the gate off: one open segment, all of it audio the user recorded.
    feed(engine, clock, vadSilenceFrame(), 3_750)
    assertEquals(1, sink.started.size)
    assertEquals(0, sink.closed.size)
    assertEquals(120_000L, engine.currentSegmentDurationMs())
    val beforeSwitch = sink.audioBytes

    // Switching the gate on resets its own byte counter; a short burst then closes it again.
    gate.enabled = true
    feed(engine, clock, vadVoiceFrame(), 10)
    feed(engine, clock, vadSilenceFrame(), 80)

    assertTrue("the recorded segment was discarded: ${sink.discarded}", sink.discarded.isEmpty())
    assertEquals(1, sink.closed.size)
    assertEquals(120_000L + 10 * VAD_TEST_FRAME_MS, sink.closed[0].durationMs)
    assertEquals(beforeSwitch + 10 * VAD_TEST_FRAME_BYTES.toLong(), sink.audioBytes)
  }

  @Test
  fun `a gated segment still ends without the pause and the trailing silence`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val gate = gated()
    val engine = engine(clock, sink, gate)
    engine.start()

    feed(engine, clock, vadSilenceFrame(), 100)
    feed(engine, clock, vadVoiceFrame(), 40)
    feed(engine, clock, vadSilenceFrame(), 80)

    assertEquals(1, sink.closed.size)
    // 300 ms pre-roll plus the forty speech frames; the two seconds of silence stay out.
    assertEquals(300L + 40 * VAD_TEST_FRAME_MS, sink.closed[0].durationMs)
    assertEquals(300L * 32 + 40 * VAD_TEST_FRAME_BYTES.toLong(), sink.audioBytes)
  }

  @Test
  fun `the segment cap still rotates long speech with the vad on`() {
    val clock = VadTestClock(t0)
    val sink = VadRecordingSink()
    val engine = engine(clock, sink, gated(), segmentDurationMs = 10_000L)
    engine.start()

    feed(engine, clock, vadVoiceFrame(), 400)

    assertEquals(2, sink.started.size)
    assertEquals(1, sink.closed.size)
    assertTrue(sink.discarded.isEmpty())
  }
}
