package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T02 characterization for REC-02/REC-03 around CaptureRecovery, PlaybackGuard and
 * RecorderEngine. The tests compose the real objects in the order RecorderService invokes them;
 * they do not instantiate Android Service/AudioManager/Looper runtime classes. Comments marked
 * GAP record current behavior that is still wrong for the PRD/HLD.
 */
private class RetrySink : SegmentSink {
  val started = mutableListOf<SegmentInfo>()
  val closed = mutableListOf<SegmentInfo>()
  val gaps = mutableListOf<GapRecord>()
  var audioBytes = 0L

  override fun onSegmentStarted(info: SegmentInfo) {
    started += info
  }

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
    audioBytes += length
  }

  override fun onSegmentClosed(info: SegmentInfo) {
    closed += info
  }

  override fun onGap(gap: GapRecord) {
    gaps += gap
  }
}

/** Stands in for the mainHandler.postDelayed callbacks used by RecorderService. */
private class QueuedRestarts {
  val pending = mutableListOf<Pair<Long, () -> Unit>>()

  fun schedule(delayMs: Long, task: () -> Unit) {
    pending += delayMs to task
  }

  fun runNext() {
    val next = pending.removeAt(0)
    next.second()
  }
}

/** Fake AudioRecord read script: positive audio frames, then a negative platform error. */
private class ReadFailureSource(
  private val reads: List<Int>,
  private val chunkBytes: Int = 3_200,
) : AudioSource {
  var started = false
    private set
  var stopped = false
    private set
  var released = false
    private set
  private var index = 0

  override fun start() {
    started = true
  }

  override fun read(buffer: ByteArray): Int {
    val value = reads.getOrElse(index) { reads.lastOrNull() ?: 0 }
    index += 1
    if (value > 0) {
      ByteArray(minOf(value, buffer.size, chunkBytes)).copyInto(buffer)
    }
    return value
  }

  override fun stop() {
    stopped = true
  }

  override fun release() {
    released = true
  }
}

private class RetryFixture {
  val clock = TestClock(1_700_000_000_000L)
  val sink = RetrySink()
  val engine = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
  )
  val restarts = QueuedRestarts()
  var restartCalls = 0
  val recovery = CaptureRecovery(
    engine = engine,
    onRestart = { restartCalls += 1 },
    scheduleRestart = restarts::schedule,
  )

  /** Runs the real CapturePump until AudioRecord.read returns a negative value. */
  fun failThroughCapturePump(errorCode: Int = -1): CaptureOutcome {
    engine.start()
    var remainingFrames = 2
    val outcome = CapturePump(
      sourceFactory = { ReadFailureSource(listOf(3_200, errorCode)) },
      shouldContinue = { remainingFrames > 0 },
      onFrame = { bytes, length ->
        remainingFrames -= 1
        engine.onAudioFrame(bytes, length)
      },
    ).run()
    assertEquals(CaptureOutcome.DeviceError(errorCode), outcome)
    return outcome
  }

  fun failOnce(errorCode: Int = -1) {
    failThroughCapturePump(errorCode)
    assertTrue(recovery.onCaptureFailed())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.FOCUS_LOSS, engine.pauseReason)
    assertEquals(1, restarts.pending.size)
    assertEquals(30_000L, restarts.pending[0].first)
  }
}

class CaptureRetryInteractionTest {
  @Test
  fun `a read failure pauses as focus-loss and a later stop keeps the queued retry cancelled`() {
    val fixture = RetryFixture()
    fixture.failOnce()

    fixture.clock.advance(5_000L)
    assertTrue(fixture.engine.stop())
    assertEquals(RecorderState.STOPPED, fixture.engine.state)

    fixture.clock.advance(30_000L)
    fixture.restarts.runNext()

    assertEquals("stop during backoff must win over the queued retry", RecorderState.STOPPED, fixture.engine.state)
    assertEquals(0, fixture.restartCalls)
    assertEquals(GapReason.FOCUS_LOSS, fixture.sink.gaps.single().reason)
  }

  @Test
  fun `GAP REC-03 a queued capture retry still resumes after a manual pause during backoff`() {
    val fixture = RetryFixture()
    fixture.failOnce()

    // RecorderService.handlePause sees PAUSED, not RECORDING, so it never changes the engine's
    // pause reason. Even the public engine.pause(PAUSE) API rejects a second pause while paused.
    assertFalse(fixture.engine.pause(InterruptionBefore.PAUSE))
    assertEquals(InterruptionBefore.FOCUS_LOSS, fixture.engine.pauseReason)

    fixture.clock.advance(30_000L)
    fixture.restarts.runNext()

    // GAP: the user asked to pause during backoff, yet the stale retry callback auto-resumes.
    assertEquals(RecorderState.RECORDING, fixture.engine.state)
    assertEquals(1, fixture.restartCalls)
  }

  @Test
  fun `GAP REC-02 playback started during backoff does not stop the queued capture retry`() {
    val fixture = RetryFixture()
    fixture.failOnce()
    val guard = PlaybackGuard { fixture.engine }

    // The engine is already PAUSED as FOCUS_LOSS, so PlaybackGuard does not own this pause.
    assertFalse(guard.onPlaybackStarted())
    assertEquals(InterruptionBefore.FOCUS_LOSS, fixture.engine.pauseReason)

    fixture.clock.advance(30_000L)
    fixture.restarts.runNext()

    // GAP: playback is still active, but CaptureRecovery reopened the microphone and the engine
    // accepts PCM while the speaker is playing.
    assertEquals(RecorderState.RECORDING, fixture.engine.state)
    val before = fixture.sink.audioBytes
    fixture.engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals(before + 3_200L, fixture.sink.audioBytes)
    assertFalse("playback end cannot undo a resume it did not own", guard.onPlaybackEnded())
    assertEquals(RecorderState.RECORDING, fixture.engine.state)
  }

  @Test
  fun `GAP REC-02 a call focus loss during capture backoff is ignored and the retry resumes`() {
    val fixture = RetryFixture()
    fixture.failOnce()

    // RecorderService.handleAudioFocusChange calls engine.onFocusLost(); while already PAUSED it
    // returns false and the CALL blocker is not stored anywhere.
    assertFalse(fixture.engine.onFocusLost())
    assertEquals(InterruptionBefore.FOCUS_LOSS, fixture.engine.pauseReason)

    fixture.clock.advance(30_000L)
    fixture.restarts.runNext()

    // GAP: recording resumes although the call never released audio focus.
    assertEquals(RecorderState.RECORDING, fixture.engine.state)
  }

  @Test
  fun `a focus gain during backoff resumes once and leaves the queued retry as a no-op`() {
    val fixture = RetryFixture()
    fixture.failOnce()

    assertTrue(fixture.engine.onFocusGained())
    assertEquals(RecorderState.RECORDING, fixture.engine.state)

    fixture.clock.advance(30_000L)
    fixture.restarts.runNext()

    assertEquals(RecorderState.RECORDING, fixture.engine.state)
    assertEquals("the old timer must not start a second capture run", 0, fixture.restartCalls)
  }

  @Test
  fun `GAP REC-03 the fourth capture failure shows only a generic paused notice without retry`() {
    val fixture = RetryFixture()
    fixture.engine.start()

    repeat(3) { attempt ->
      assertTrue("failure ${attempt + 1} schedules a retry", fixture.recovery.onCaptureFailed())
      fixture.clock.advance(30_000L)
      fixture.restarts.runNext()
      assertEquals(RecorderState.RECORDING, fixture.engine.state)
    }
    assertFalse("the fourth failure exhausts the budget", fixture.recovery.onCaptureFailed())
    assertTrue(fixture.restarts.pending.isEmpty())
    assertEquals(InterruptionBefore.FOCUS_LOSS, fixture.engine.pauseReason)

    val status = RecorderStatus(
      state = fixture.engine.state,
      pauseReason = fixture.engine.pauseReason,
    )
    assertEquals("已暂停", RecorderNotice.stateLabel(status))
    val content = RecorderNotice.content(status, null)
    assertFalse("no retry prompt is shown after recovery gives up", content.contains("重试"))
    assertFalse(content.contains("失败"))
  }

  @Test
  fun `GAP REC-02 a manual pause during playback keeps the playback reason after playback ends`() {
    val fixture = RetryFixture()
    fixture.engine.start()
    val guard = PlaybackGuard { fixture.engine }

    assertTrue(guard.onPlaybackStarted())
    assertEquals(InterruptionBefore.PLAYBACK, fixture.engine.pauseReason)

    guard.onManualPause()
    assertFalse(guard.onPlaybackEnded())

    // GAP: the user is paused manually after playback finished, but the engine still reports
    // PLAYBACK, so the notification continues to say "回听暂停" instead of "已暂停".
    assertEquals(RecorderState.PAUSED, fixture.engine.state)
    assertEquals(InterruptionBefore.PLAYBACK, fixture.engine.pauseReason)
    val status = RecorderStatus(state = fixture.engine.state, pauseReason = fixture.engine.pauseReason)
    assertEquals("回听暂停", RecorderNotice.stateLabel(status))
  }

  @Test
  fun `a manual pause during playback is not undone by focus gain or playback end`() {
    val fixture = RetryFixture()
    fixture.engine.start()
    fixture.engine.onAudioFrame(ByteArray(3_200), 3_200)
    val guard = PlaybackGuard { fixture.engine }

    assertTrue(guard.onPlaybackStarted())
    assertFalse("focus loss cannot overwrite the playback pause reason", fixture.engine.onFocusLost())
    guard.onManualPause()
    assertFalse("focus gain must not resume a playback/manual pause", fixture.engine.onFocusGained())
    assertFalse(guard.onPlaybackEnded())

    assertEquals(RecorderState.PAUSED, fixture.engine.state)
    assertEquals(1, fixture.sink.closed.size)
    assertSame(InterruptionBefore.PLAYBACK, fixture.engine.pauseReason)
  }
}
