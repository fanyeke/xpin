package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Fake microphone: hands out the scripted read results, then repeats the last one. */
internal class FakeAudioSource(
  private val reads: List<Int>,
  private val failStart: Boolean = false,
) : AudioSource {
  var started = false
    private set
  var stopped = false
    private set
  var released = false
    private set
  private var index = 0

  override fun start() {
    if (failStart) throw IllegalStateException("microphone busy")
    started = true
  }

  override fun read(buffer: ByteArray): Int {
    val value = reads.getOrElse(index) { reads.lastOrNull() ?: 0 }
    index += 1
    return value
  }

  override fun stop() {
    stopped = true
  }

  override fun release() {
    released = true
  }
}

private class CaptureTestSink : SegmentSink {
  val closed = mutableListOf<SegmentInfo>()
  val gaps = mutableListOf<GapRecord>()

  override fun onSegmentStarted(info: SegmentInfo) = Unit

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) = Unit

  override fun onSegmentClosed(info: SegmentInfo) {
    closed += info
  }

  override fun onGap(gap: GapRecord) {
    gaps += gap
  }
}

class CapturePumpTest {
  @Test
  fun `a negative read ends the run with the device code and releases the microphone`() {
    val source = FakeAudioSource(listOf(3_200, 3_200, -1))
    var frames = 0

    val outcome = CapturePump(
      sourceFactory = { source },
      shouldContinue = { true },
      onFrame = { _, _ -> frames += 1 },
    ).run()

    assertEquals(CaptureOutcome.DeviceError(-1), outcome)
    assertEquals(2, frames)
    assertTrue(source.stopped)
    assertTrue(source.released)
  }

  @Test
  fun `a run that is asked to stop ends as stopped even with a read error in flight`() {
    val source = FakeAudioSource(listOf(-3))
    var running = true

    val outcome = CapturePump(
      sourceFactory = { source },
      shouldContinue = { running },
      onFrame = { _, _ -> running = false },
    ).run()

    assertEquals(CaptureOutcome.DeviceError(-3), outcome)
    assertTrue(source.released)
  }

  @Test
  fun `a microphone that cannot be opened is a failure, not a stop`() {
    val outcome = CapturePump(
      sourceFactory = { FakeAudioSource(emptyList(), failStart = true) },
      shouldContinue = { true },
      onFrame = { _, _ -> },
    ).run()

    assertEquals(CaptureOutcome.Failed("microphone busy"), outcome)
  }
}

class CaptureRecoveryTest {
  private val t0 = 1_700_000_000_000L

  private fun engine(clock: TestClock, sink: CaptureTestSink) = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
  )

  @Test
  fun `a read error pauses the recording, reports the gap and restarts thirty seconds later`() {
    val clock = TestClock(t0)
    val sink = CaptureTestSink()
    val engine = engine(clock, sink)
    engine.start()
    engine.onAudioFrame(ByteArray(3_200), 3_200)

    val restarts = mutableListOf<Pair<Long, () -> Unit>>()
    val recovery = CaptureRecovery(
      engine = engine,
      onRestart = {},
      scheduleRestart = { delayMs, task -> restarts += delayMs to task },
    )

    // The microphone behind the capture thread returns -1 and the thread ends by itself.
    val outcome = CapturePump(
      sourceFactory = { FakeAudioSource(listOf(3_200, -1)) },
      shouldContinue = { true },
      onFrame = { bytes, length -> engine.onAudioFrame(bytes, length) },
    ).run()
    assertEquals(CaptureOutcome.DeviceError(-1), outcome)
    assertEquals(RecorderState.RECORDING, engine.state)

    assertTrue(recovery.onCaptureFailed())

    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(listOf(30_000L to restarts[0].second), restarts)

    clock.advance(30_000L)
    restarts[0].second()

    assertEquals(RecorderState.RECORDING, engine.state)
    assertEquals(1, sink.gaps.size)
    assertEquals(GapReason.FOCUS_LOSS, sink.gaps[0].reason)
    assertEquals(30_000L, sink.gaps[0].durationMs)
  }

  @Test
  fun `a manual pause is never restarted`() {
    val clock = TestClock(t0)
    val sink = CaptureTestSink()
    val engine = engine(clock, sink)
    engine.start()
    engine.pause(InterruptionBefore.PAUSE)

    val restarts = mutableListOf<Pair<Long, () -> Unit>>()
    val recovery = CaptureRecovery(
      engine = engine,
      onRestart = {},
      scheduleRestart = { delayMs, task -> restarts += delayMs to task },
    )

    assertFalse(recovery.onCaptureFailed())

    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PAUSE, engine.pauseReason)
    assertTrue(restarts.isEmpty())
  }

  @Test
  fun `the restart stops after the third capture failure in one session`() {
    val clock = TestClock(t0)
    val sink = CaptureTestSink()
    val engine = engine(clock, sink)
    engine.start()

    val restarts = mutableListOf<Pair<Long, () -> Unit>>()
    val recovery = CaptureRecovery(
      engine = engine,
      onRestart = {},
      scheduleRestart = { delayMs, task -> restarts += delayMs to task },
    )

    repeat(3) { attempt ->
      assertTrue("attempt ${attempt + 1} should restart", recovery.onCaptureFailed())
      assertEquals(RecorderState.PAUSED, engine.state)
      clock.advance(30_000L)
      restarts.removeAt(0).second()
      assertEquals(RecorderState.RECORDING, engine.state)
    }

    assertFalse("the fourth failure must not restart", recovery.onCaptureFailed())

    assertEquals(3, recovery.restartsUsed)
    assertEquals(RecorderState.PAUSED, engine.state)
    assertTrue(restarts.isEmpty())
  }
}
