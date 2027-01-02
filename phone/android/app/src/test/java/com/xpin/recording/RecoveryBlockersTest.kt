package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class BlockerSink : SegmentSink {
  val gaps = mutableListOf<GapRecord>()
  var audioBytes = 0L

  override fun onSegmentStarted(info: SegmentInfo) = Unit

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
    audioBytes += length
  }

  override fun onSegmentClosed(info: SegmentInfo) = Unit

  override fun onGap(gap: GapRecord) {
    gaps += gap
  }
}

private class BlockerRestarts {
  val pending = mutableListOf<Pair<Long, () -> Unit>>()

  fun schedule(delayMs: Long, task: () -> Unit) {
    pending += delayMs to task
  }

  fun runNext() {
    pending.removeAt(0).second()
  }
}

private class BlockerFixture {
  val clock = TestClock(1_700_000_000_000L)
  val sink = BlockerSink()
  val engine = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
  )
  val restarts = BlockerRestarts()
  var restartCalls = 0
  val recovery = CaptureRecovery(
    engine = engine,
    onRestart = {
      restartCalls += 1
      engine.resumeFromRecovery()
    },
    scheduleRestart = restarts::schedule,
  )
}

class RecoveryBlockersTest {
  @Test
  fun `manual pause playback and call blockers stack and only explicit resume clears the manual choice`() {
    val fixture = BlockerFixture()
    fixture.engine.start()
    assertTrue(fixture.recovery.onCaptureFailed())

    val guard = PlaybackGuard { fixture.engine }
    assertFalse(guard.onPlaybackStarted())
    assertTrue(fixture.engine.onFocusLost())
    assertTrue(fixture.engine.pause(InterruptionBefore.PAUSE))

    assertTrue(fixture.engine.hasBlocker(InterruptionBefore.FOCUS_LOSS))
    assertTrue(fixture.engine.hasBlocker(InterruptionBefore.PLAYBACK))
    assertTrue(fixture.engine.hasBlocker(InterruptionBefore.CALL))
    assertTrue(fixture.engine.hasBlocker(InterruptionBefore.PAUSE))
    assertEquals(InterruptionBefore.PAUSE, fixture.engine.pauseReason)

    fixture.clock.advance(30_000)
    fixture.restarts.runNext()
    assertEquals(RecorderState.PAUSED, fixture.engine.state)
    assertEquals(0, fixture.restartCalls)

    assertFalse(guard.onPlaybackEnded())
    assertFalse(fixture.engine.onFocusGained())
    assertEquals(RecorderState.PAUSED, fixture.engine.state)
    assertEquals(InterruptionBefore.PAUSE, fixture.engine.pauseReason)

    assertTrue(fixture.engine.resume())
    assertEquals(RecorderState.RECORDING, fixture.engine.state)
  }

  @Test
  fun `stop during backoff and stacked blockers never resumes`() {
    val fixture = BlockerFixture()
    fixture.engine.start()
    assertTrue(fixture.recovery.onCaptureFailed())
    val guard = PlaybackGuard { fixture.engine }
    guard.onPlaybackStarted()
    fixture.engine.onFocusLost()

    assertTrue(fixture.engine.stop())
    assertEquals(RecorderState.STOPPED, fixture.engine.state)
    fixture.clock.advance(30_000)
    fixture.restarts.runNext()

    assertFalse(guard.onPlaybackEnded())
    assertFalse(fixture.engine.onFocusGained())
    assertFalse(fixture.engine.resume())
    assertEquals(RecorderState.STOPPED, fixture.engine.state)
    assertEquals(0, fixture.restartCalls)
  }

  @Test
  fun `system silencing during backoff adds a blocker and release resumes only after retry is due`() {
    val fixture = BlockerFixture()
    fixture.engine.start()
    assertTrue(fixture.recovery.onCaptureFailed())
    assertTrue(fixture.engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertEquals(InterruptionBefore.SYSTEM_SILENCED, fixture.engine.pauseReason)

    fixture.clock.advance(30_000)
    fixture.restarts.runNext()
    assertEquals(RecorderState.PAUSED, fixture.engine.state)
    assertEquals(InterruptionBefore.SYSTEM_SILENCED, fixture.engine.pauseReason)
    assertEquals(0, fixture.restartCalls)
    assertTrue(fixture.engine.hasBlocker(InterruptionBefore.FOCUS_LOSS))

    assertTrue(fixture.engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertFalse("FOCUS_LOSS still waits for recovery", fixture.engine.resumeIfUnblocked())
    assertTrue(fixture.recovery.onBlockerChanged())
    assertEquals(RecorderState.RECORDING, fixture.engine.state)
    assertEquals(1, fixture.restartCalls)
  }

  @Test
  fun `recovery retries use bounded increasing delays`() {
    val fixture = BlockerFixture()
    val delays = mutableListOf<Long>()
    val recovery = CaptureRecovery(
      engine = fixture.engine,
      onRestart = {},
      scheduleRestart = { delay, task ->
        delays += delay
        fixture.restarts.schedule(delay, task)
      },
    )
    fixture.engine.start()
    repeat(3) { attempt ->
      assertTrue(recovery.onCaptureFailed())
      fixture.restarts.runNext()
      assertEquals(RecorderState.RECORDING, fixture.engine.state)
      assertEquals(listOf(30_000L, 60_000L, 120_000L)[attempt], delays.last())
    }
    assertEquals(listOf(30_000L, 60_000L, 120_000L), delays)
    assertFalse(recovery.onCaptureFailed())
    assertTrue(recovery.recoveryFailed)
  }
}
