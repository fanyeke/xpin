package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeClock(var nowMs: Long) : Clock {
  override fun nowMs(): Long = nowMs

  fun advance(ms: Long) {
    nowMs += ms
  }
}

private class RecordingSink : SegmentSink {
  val started = mutableListOf<SegmentInfo>()
  val closed = mutableListOf<SegmentInfo>()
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
}

class RecorderEngineTest {
  private val t0 = 1_700_000_000_000L

  private fun engine(
    clock: FakeClock,
    sink: RecordingSink,
    segmentDurationMs: Long = 300_000L,
    deviceId: String = "dev",
    bootSeq: Long = 1,
  ) = RecorderEngine(
    RecorderConfig(segmentDurationMs = segmentDurationMs),
    clock,
    SegmentIdGenerator(deviceId, bootSeq),
    sink,
  )

  private fun feed(engine: RecorderEngine, clock: FakeClock, audioMs: Long, frameMs: Long = 100L) {
    val frameBytes = (frameMs * 32).toInt()
    val frame = ByteArray(frameBytes) { 1 }
    var remaining = audioMs
    while (remaining > 0) {
      val step = minOf(frameMs, remaining)
      val length = (step * 32).toInt()
      engine.onAudioFrame(frame, length)
      clock.advance(step)
      remaining -= step
    }
  }

  @Test
  fun `cuts a segment every five minutes and stamps starts from the injected clock`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    assertTrue(engine.start())
    assertEquals(RecorderState.RECORDING, engine.state)
    assertEquals(0, sink.started.size)

    feed(engine, clock, audioMs = 300_000L)

    assertEquals(1, sink.closed.size)
    assertEquals("dev-1-1", sink.closed[0].segmentId)
    assertEquals(t0, sink.closed[0].startedAtMs)
    assertEquals(300_000L, sink.closed[0].durationMs)
    assertNull(sink.closed[0].prevGapMs)
    assertEquals(InterruptionBefore.NONE, sink.closed[0].interruptionBefore)

    assertEquals(2, sink.started.size)
    assertEquals("dev-1-2", sink.started[1].segmentId)
    assertEquals(t0 + 300_000L, sink.started[1].startedAtMs)
    assertEquals(0L, sink.started[1].prevGapMs)
    assertEquals(InterruptionBefore.NONE, sink.started[1].interruptionBefore)
    assertEquals(9_600_000L, sink.audioBytes)
  }

  @Test
  fun `a frame crossing the boundary splits cleanly into the next segment`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink, segmentDurationMs = 1_000L)

    engine.start()
    engine.onAudioFrame(ByteArray(20_000), 20_000)
    engine.onAudioFrame(ByteArray(20_000), 20_000)

    assertEquals(1, sink.closed.size)
    assertEquals(1_000L, sink.closed[0].durationMs)
    assertEquals(t0 + 1_000L, sink.started[1].startedAtMs)
    assertEquals(40_000L, sink.audioBytes)
    assertEquals(250L, engine.currentSegmentDurationMs())
  }

  @Test
  fun `pause closes the current segment and resume opens a new one with the gap`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.start()
    feed(engine, clock, audioMs = 30_000L)
    assertTrue(engine.pause())

    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PAUSE, engine.pauseReason)
    assertEquals(1, sink.closed.size)
    assertEquals(30_000L, sink.closed[0].durationMs)
    assertEquals(t0, sink.closed[0].startedAtMs)
    assertEquals(0L, engine.currentSegmentDurationMs())

    clock.advance(12_000L)
    assertTrue(engine.resume())
    assertEquals(RecorderState.RECORDING, engine.state)
    assertNull(engine.pauseReason)

    feed(engine, clock, audioMs = 100L)

    assertEquals(2, sink.started.size)
    assertEquals("dev-1-2", sink.started[1].segmentId)
    assertEquals(t0 + 42_000L, sink.started[1].startedAtMs)
    assertEquals(12_000L, sink.started[1].prevGapMs)
    assertEquals(InterruptionBefore.PAUSE, sink.started[1].interruptionBefore)
  }

  @Test
  fun `stop closes the open segment and a later start is a fresh session`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.start()
    feed(engine, clock, audioMs = 2_000L)
    assertTrue(engine.stop())

    assertEquals(RecorderState.STOPPED, engine.state)
    assertEquals(1, sink.closed.size)
    assertEquals(2_000L, sink.closed[0].durationMs)

    clock.advance(60_000L)
    assertTrue(engine.start())
    feed(engine, clock, audioMs = 100L)

    assertEquals(2, sink.started.size)
    assertEquals("dev-1-2", sink.started[1].segmentId)
    assertNull(sink.started[1].prevGapMs)
    assertEquals(InterruptionBefore.NONE, sink.started[1].interruptionBefore)
    assertEquals(t0 + 62_000L, sink.started[1].startedAtMs)
  }

  @Test
  fun `state machine rejects transitions that do not apply`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    assertEquals(RecorderState.IDLE, engine.state)
    assertFalse(engine.pause())
    assertFalse(engine.resume())
    assertFalse(engine.stop())
    assertFalse(engine.onFocusLost())
    assertFalse(engine.onFocusGained())

    assertTrue(engine.start())
    assertFalse(engine.start())
    assertFalse(engine.resume())
    assertEquals(RecorderState.RECORDING, engine.state)

    assertTrue(engine.pause())
    assertFalse(engine.pause())
    assertFalse(engine.start())
    assertTrue(engine.stop())
    assertEquals(RecorderState.STOPPED, engine.state)
    assertFalse(engine.stop())
  }

  @Test
  fun `audio is ignored while paused or stopped`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals(0L, sink.audioBytes)

    engine.start()
    engine.pause()
    engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals(0L, sink.audioBytes)

    engine.resume()
    engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals(3_200L, sink.audioBytes)

    engine.stop()
    engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals(3_200L, sink.audioBytes)
  }

  @Test
  fun `focus loss auto pauses as a call and focus gain resumes with call interruption`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.start()
    feed(engine, clock, audioMs = 10_000L)
    assertTrue(engine.onFocusLost())

    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.CALL, engine.pauseReason)
    assertEquals(1, sink.closed.size)
    assertEquals(10_000L, sink.closed[0].durationMs)

    clock.advance(5_000L)
    assertTrue(engine.onFocusGained())
    assertEquals(RecorderState.RECORDING, engine.state)
    assertNull(engine.pauseReason)

    feed(engine, clock, audioMs = 100L)

    assertEquals(2, sink.started.size)
    assertEquals(InterruptionBefore.CALL, sink.started[1].interruptionBefore)
    assertEquals(5_000L, sink.started[1].prevGapMs)
    assertEquals(t0 + 15_000L, sink.started[1].startedAtMs)
  }

  @Test
  fun `manual pause is not undone by focus gain`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.start()
    feed(engine, clock, audioMs = 1_000L)
    assertTrue(engine.pause())

    assertFalse(engine.onFocusLost())
    assertFalse(engine.onFocusGained())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PAUSE, engine.pauseReason)

    engine.start()
    assertTrue(engine.resume())
    feed(engine, clock, audioMs = 100L)
    assertEquals(InterruptionBefore.PAUSE, sink.started[1].interruptionBefore)
  }

  @Test
  fun `focus loss before any audio does not emit an empty segment`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.start()
    clock.advance(3_000L)
    assertTrue(engine.onFocusLost())

    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(0, sink.closed.size)
    assertEquals(0, sink.started.size)

    clock.advance(7_000L)
    assertTrue(engine.onFocusGained())
    feed(engine, clock, audioMs = 100L)

    assertEquals(1, sink.started.size)
    assertEquals(InterruptionBefore.CALL, sink.started[0].interruptionBefore)
    assertEquals(7_000L, sink.started[0].prevGapMs)
    assertEquals(t0 + 10_000L, sink.started[0].startedAtMs)
  }

  @Test
  fun `open segment duration tracks audio bytes`() {
    val clock = FakeClock(t0)
    val sink = RecordingSink()
    val engine = engine(clock, sink)

    engine.start()
    assertEquals(0L, engine.currentSegmentDurationMs())
    feed(engine, clock, audioMs = 1_500L)
    assertEquals(1_500L, engine.currentSegmentDurationMs())

    engine.pause()
    assertEquals(0L, engine.currentSegmentDurationMs())
    engine.resume()
    feed(engine, clock, audioMs = 500L)
    assertEquals(500L, engine.currentSegmentDurationMs())
  }
}
