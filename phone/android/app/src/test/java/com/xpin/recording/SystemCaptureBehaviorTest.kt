package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class SignalSink : SegmentSink {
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

class SystemCaptureBehaviorTest {
  private val t0 = 1_700_000_000_000L

  private fun engine(clock: TestClock, sink: SignalSink) = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
  )

  @Test
  fun `platform signals distinguish unavailable silenced muted and unknown states`() {
    assertEquals(
      SystemCaptureState.AVAILABLE,
      SystemCaptureEvaluator.evaluate(SystemCaptureSignals(true, false, false)),
    )
    assertEquals(
      SystemCaptureState.SILENCED,
      SystemCaptureEvaluator.evaluate(SystemCaptureSignals(true, true, false)),
    )
    assertEquals(
      SystemCaptureState.SILENCED,
      SystemCaptureEvaluator.evaluate(SystemCaptureSignals(true, false, true)),
    )
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(SystemCaptureSignals(false, false, false)),
    )
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(SystemCaptureSignals(true, null, false)),
    )
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(SystemCaptureSignals(null, null, null)),
    )
  }

  @Test
  fun `quiet zero frames stay recording while a simulated system silence signal pauses and records the gap`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()

    // A quiet room can deliver positive all-zero PCM. Without a platform signal it is not an
    // interruption and must keep recording, not be mislabeled as silenced.
    assertFalse(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    repeat(10) {
      engine.onAudioFrame(ByteArray(3_200), 3_200)
      clock.advance(100)
    }
    assertEquals(RecorderState.RECORDING, engine.state)
    assertEquals(32_000L, sink.audioBytes)
    assertTrue(sink.gaps.isEmpty())

    // Now the platform reports that another capture silenced our client.
    assertTrue(engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.SYSTEM_SILENCED, engine.pauseReason)
    val before = sink.audioBytes
    engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals("no PCM accepted while system-silenced", before, sink.audioBytes)
    assertEquals(
      "系统限制采集",
      RecorderNotice.stateLabel(RecorderStatus(engine.state, engine.pauseReason)),
    )

    clock.advance(2_000)
    assertTrue(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertTrue(engine.resumeIfUnblocked())
    assertEquals(RecorderState.RECORDING, engine.state)
    clock.advance(1_000)
    engine.stop()

    val gap = sink.gaps.single()
    assertEquals(GapReason.SYSTEM_SILENCED, gap.reason)
    assertEquals(2_000L, gap.durationMs)
  }

  @Test
  fun `unknown platform state pauses honestly and never claims recording`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()

    assertTrue(engine.applySystemCapture(SystemCaptureState.UNKNOWN))
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.UNKNOWN, engine.pauseReason)
    val status = RecorderStatus(engine.state, engine.pauseReason)
    assertEquals("状态未知", RecorderNotice.stateLabel(status))
    assertFalse(status.state == RecorderState.RECORDING)

    clock.advance(500)
    assertTrue(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertTrue(engine.resumeIfUnblocked())
    assertEquals(RecorderState.RECORDING, engine.state)
    engine.stop()
    assertEquals(GapReason.UNKNOWN, sink.gaps.single().reason)
  }

  @Test
  fun `missing permission pauses without scheduling a retry loop`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()
    val restarts = mutableListOf<Long>()
    val recovery = CaptureRecovery(
      engine = engine,
      onRestart = {},
      scheduleRestart = { delay, _ -> restarts += delay },
      permissionGranted = { false },
    )

    assertFalse(recovery.onCaptureFailed())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PERMISSION, engine.pauseReason)
    assertTrue(restarts.isEmpty())
    assertEquals(
      "未授权麦克风",
      RecorderNotice.stateLabel(RecorderStatus(engine.state, engine.pauseReason)),
    )

    // After the user grants permission again, an explicit resume clears the permission blocker.
    assertTrue(engine.resume())
    assertEquals(RecorderState.RECORDING, engine.state)
  }

  @Test
  fun `session elapsed follows real active time and excludes pauses`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()
    clock.advance(5_000)
    assertEquals(5_000L, engine.sessionElapsedMs(clock.nowMs()))
    engine.pause(InterruptionBefore.PAUSE)
    clock.advance(3_000)
    assertEquals("paused time is excluded", 5_000L, engine.sessionElapsedMs(clock.nowMs()))
    engine.resume()
    clock.advance(2_000)
    assertEquals(7_000L, engine.sessionElapsedMs(clock.nowMs()))
    engine.stop()
    clock.advance(4_000)
    assertEquals("stopped time is excluded", 7_000L, engine.sessionElapsedMs(clock.nowMs()))
  }

  @Test
  fun `local-only notification wording never promises uploads`() {
    val status = RecorderStatus(
      state = RecorderState.RECORDING,
      todayRecordedMs = 65_000L,
      pendingUploads = 3,
    )
    val content = RecorderNotice.content(status, null, localOnly = true)
    assertTrue(content.contains("本机保存"))
    assertFalse(content.contains("上传"))
  }
}
