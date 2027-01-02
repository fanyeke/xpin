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

  private fun signals(
    ownSessionId: Int? = 7,
    configs: List<OwnAudioRecordingConfig> = listOf(OwnAudioRecordingConfig(7, false)),
    microphoneMute: Boolean? = false,
    clientSilencedSupported: Boolean = true,
  ) = SystemCaptureSignals(ownSessionId, configs, microphoneMute, clientSilencedSupported)

  @Test
  fun `platform signals distinguish own-session alive silenced muted and unknown states`() {
    assertEquals(SystemCaptureState.AVAILABLE, SystemCaptureEvaluator.evaluate(signals()))
    assertEquals(
      SystemCaptureState.SILENCED,
      SystemCaptureEvaluator.evaluate(signals(configs = listOf(OwnAudioRecordingConfig(7, true)))),
    )
    assertEquals(
      SystemCaptureState.SILENCED,
      SystemCaptureEvaluator.evaluate(signals(microphoneMute = true)),
    )
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(signals(microphoneMute = null)),
    )
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(signals(ownSessionId = null, microphoneMute = false)),
    )
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(signals(configs = emptyList())),
    )
  }

  @Test
  fun `silencing is evaluated only from our own current session in mixed configs`() {
    val mixed = listOf(
      OwnAudioRecordingConfig(1, true),
      OwnAudioRecordingConfig(7, false),
      OwnAudioRecordingConfig(9, true),
    )
    assertEquals(
      "other apps silenced is not our client",
      SystemCaptureState.AVAILABLE,
      SystemCaptureEvaluator.evaluate(
        signals(ownSessionId = 7, configs = mixed, microphoneMute = false),
      ),
    )
    assertEquals(
      SystemCaptureState.SILENCED,
      SystemCaptureEvaluator.evaluate(
        signals(
          ownSessionId = 7,
          configs = listOf(OwnAudioRecordingConfig(1, false), OwnAudioRecordingConfig(7, true)),
          microphoneMute = false,
        ),
      ),
    )
    assertEquals(
      "missing own config after stop is unknown, never available",
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(
        signals(
          ownSessionId = 7,
          configs = listOf(OwnAudioRecordingConfig(1, false)),
          microphoneMute = false,
        ),
      ),
    )
    assertEquals(
      "no own session is unknown even when another app is active",
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(
        signals(ownSessionId = null, configs = mixed, microphoneMute = false),
      ),
    )
  }

  @Test
  fun `pre29 unsupported silencing reports unknown without breaking manual recording`() {
    // API 24-28 has no isClientSilenced; HLD requires UNKNOWN, not a guessed AVAILABLE.
    assertEquals(
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(
        signals(
          configs = listOf(OwnAudioRecordingConfig(7, null)),
          microphoneMute = false,
          clientSilencedSupported = false,
        ),
      ),
    )
    assertEquals(
      SystemCaptureState.SILENCED,
      SystemCaptureEvaluator.evaluate(
        signals(
          configs = listOf(OwnAudioRecordingConfig(7, null)),
          microphoneMute = true,
          clientSilencedSupported = false,
        ),
      ),
    )
    assertEquals(
      "missing own config stays unknown on pre29 too",
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(
        signals(
          configs = listOf(OwnAudioRecordingConfig(1, null)),
          microphoneMute = false,
          clientSilencedSupported = false,
        ),
      ),
    )
    assertEquals(
      "unsupported API ignores any accidental clientSilenced value",
      SystemCaptureState.UNKNOWN,
      SystemCaptureEvaluator.evaluate(
        signals(
          configs = listOf(OwnAudioRecordingConfig(7, true)),
          microphoneMute = false,
          clientSilencedSupported = false,
        ),
      ),
    )

    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()
    val eval = SystemCaptureEvaluator.evaluateDetailed(
      signals(
        configs = listOf(OwnAudioRecordingConfig(7, null)),
        microphoneMute = false,
        clientSilencedSupported = false,
      ),
    )
    assertEquals(SystemCaptureState.UNKNOWN, eval.state)
    assertFalse("UNKNOWN is advisory and must not pause manual recording", engine.applySystemCapture(eval.state))
    engine.onAudioFrame(ByteArray(3_200), 3_200)
    assertEquals(RecorderState.RECORDING, engine.state)
    assertEquals(3_200L, sink.audioBytes)
  }

  @Test
  fun `permission regrant only clears permission and requires explicit resume without loops`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()

    assertTrue(engine.onPermissionLost())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PERMISSION, engine.pauseReason)
    assertFalse("repeated ticker checks do not stack permission blockers", engine.onPermissionLost())

    assertTrue(engine.onPermissionRestored())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PAUSE, engine.pauseReason)
    assertTrue(engine.hasBlocker(InterruptionBefore.PAUSE))
    assertFalse("regrant never auto-starts capture", engine.resumeIfUnblocked())
    assertFalse("repeated regrant handling is idempotent", engine.onPermissionRestored())
    assertFalse("platform available does not bypass the manual barrier", engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertEquals(RecorderState.PAUSED, engine.state)

    assertTrue(engine.resume())
    assertEquals(RecorderState.RECORDING, engine.state)
  }

  @Test
  fun `multiple blockers require both system release and call release`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()
    assertTrue(engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertFalse(engine.onFocusLost())
    assertTrue(engine.hasBlocker(InterruptionBefore.CALL))

    assertFalse(engine.resume())
    assertTrue(engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED))
    assertTrue(engine.hasBlocker(InterruptionBefore.CALL))

    assertTrue(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertFalse("call blocker still holds capture", engine.resumeIfUnblocked())
    assertEquals(RecorderState.PAUSED, engine.state)

    assertTrue(engine.onFocusGained())
    assertEquals(RecorderState.RECORDING, engine.state)
  }

  @Test
  fun `manual pause and stop win over a system blocker and stay inactive`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()
    assertTrue(engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertTrue(engine.pause(InterruptionBefore.PAUSE))

    assertTrue(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertEquals(RecorderState.PAUSED, engine.state)
    assertTrue(engine.hasBlocker(InterruptionBefore.PAUSE))
    assertFalse(engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED))
    assertFalse(engine.resumeIfUnblocked())
    assertTrue(engine.resume())
    assertEquals(RecorderState.RECORDING, engine.state)

    assertTrue(engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertTrue(engine.pause(InterruptionBefore.PAUSE))
    assertTrue(engine.stop())
    assertEquals(RecorderState.STOPPED, engine.state)
    assertTrue(engine.activeBlockers.isEmpty())
    assertFalse(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertFalse(engine.resume())
    assertEquals(RecorderState.STOPPED, engine.state)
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
  fun `unknown platform state never blocks supported capture and does not clear a real block`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()

    // Missing/unsupported platform signals must not pause an otherwise working capture.
    assertFalse(engine.applySystemCapture(SystemCaptureState.UNKNOWN))
    assertEquals(RecorderState.RECORDING, engine.state)
    assertTrue(sink.gaps.isEmpty())

    // Once a credible SILENCED signal paused capture, UNKNOWN neither clears nor stacks a block.
    assertTrue(engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.SYSTEM_SILENCED, engine.pauseReason)
    assertFalse(engine.applySystemCapture(SystemCaptureState.UNKNOWN))
    assertEquals(RecorderState.PAUSED, engine.state)
    assertTrue(engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED))

    clock.advance(500)
    assertTrue(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertTrue(engine.resumeIfUnblocked())
    assertEquals(RecorderState.RECORDING, engine.state)
    engine.stop()
    assertEquals(GapReason.SYSTEM_SILENCED, sink.gaps.single().reason)
  }

  @Test
  fun `explicit resume cannot clear an active system blocker`() {
    val clock = TestClock(t0)
    val sink = SignalSink()
    val engine = engine(clock, sink)
    engine.start()
    assertTrue(engine.applySystemCapture(SystemCaptureState.SILENCED))
    assertEquals(RecorderState.PAUSED, engine.state)

    assertFalse(engine.resume())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.SYSTEM_SILENCED, engine.pauseReason)
    assertTrue(engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED))

    // Only a credible platform release clears it, and then recording can resume.
    assertTrue(engine.applySystemCapture(SystemCaptureState.AVAILABLE))
    assertTrue(engine.resumeIfUnblocked())
    assertEquals(RecorderState.RECORDING, engine.state)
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
