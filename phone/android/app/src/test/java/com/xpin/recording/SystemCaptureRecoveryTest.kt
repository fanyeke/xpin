package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class ControllerSink : SegmentSink {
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

private class ScheduledProbe(val delayMs: Long, val task: () -> Unit)

private class RecoveryHarness {
  val clock = TestClock(1_700_000_000_000L)
  val sink = ControllerSink()
  val engine = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
  )
  var sessionId: Int? = null
  private var nextSession = 100
  var ownSilenced: Boolean? = false
  var otherSessions: Set<Int> = emptySet()
  var microphoneMute: Boolean? = false
  var clientSilencedSupported = true
  val actions = mutableListOf<String>()
  val tasks = mutableListOf<ScheduledProbe>()
  val states = mutableListOf<SystemCaptureState>()

  val recovery = SystemCaptureRecovery(
    engine = engine,
    ownSessionId = { sessionId },
    evaluateNow = { evaluate() },
    scheduleProbe = { delay, task -> tasks += ScheduledProbe(delay, task) },
    onCaptureStart = {
      actions += "start"
      sessionId = nextSession++
    },
    onCaptureStop = {
      actions += "stop"
      sessionId = null
    },
    onResumed = { actions += "resumed" },
    onSystemState = { states += it },
    onStateChanged = {},
  )

  init {
    engine.start()
    sessionId = nextSession++
    recovery.onRecordingStarted()
  }

  private fun configs(session: Int?, own: Boolean?, others: Set<Int>): List<OwnAudioRecordingConfig> {
    val list = mutableListOf<OwnAudioRecordingConfig>()
    if (session != null) list += OwnAudioRecordingConfig(session, own)
    others.forEach { list += OwnAudioRecordingConfig(it, false) }
    return list
  }

  fun evaluate(): SystemCaptureEvaluation = SystemCaptureEvaluator.evaluateDetailed(
    SystemCaptureSignals(
      ownSessionId = sessionId,
      activeConfigurations = configs(sessionId, ownSilenced, otherSessions),
      microphoneMute = microphoneMute,
      clientSilencedSupported = clientSilencedSupported,
    ),
  )

  fun callback() {
    recovery.onConfigChanged(
      SystemCaptureSignals(
        ownSessionId = sessionId,
        activeConfigurations = configs(sessionId, ownSilenced, otherSessions),
        microphoneMute = microphoneMute,
        clientSilencedSupported = clientSilencedSupported,
      ),
    )
  }

  fun settleInitialMonitor() {
    ownSilenced = false
    runNextTask()
    actions.clear()
    tasks.clear()
  }

  fun silenceWhileRecording(others: Set<Int> = setOf(42)) {
    otherSessions = others
    ownSilenced = true
    callback()
  }

  fun runNextTask() {
    assertTrue("expected a scheduled probe", tasks.isNotEmpty())
    tasks.removeAt(0).task()
  }
}

class SystemCaptureRecoveryTest {
  @Test
  fun `available callback before probe timer resumes once and stale timer cannot stop capture`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    assertEquals(RecorderState.PAUSED, h.engine.state)
    assertEquals(InterruptionBefore.SYSTEM_SILENCED, h.engine.pauseReason)
    assertTrue(h.recovery.isAwaitingRelease)
    assertEquals(listOf("stop"), h.actions)

    h.actions.clear()
    h.tasks.clear()
    assertTrue(h.recovery.onExplicitRetry())
    assertEquals(listOf("start"), h.actions)
    val probeSession = h.sessionId
    assertTrue(h.recovery.isProbeInFlight)

    h.ownSilenced = false
    h.callback() // AVAILABLE arrives before the 300 ms timer
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(probeSession, h.sessionId)
    assertEquals(listOf("start", "resumed"), h.actions)
    assertFalse(h.recovery.isProbeInFlight)

    val beforeStaleTimer = h.actions.toList()
    h.runNextTask() // stale timer must be a no-op
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(probeSession, h.sessionId)
    assertEquals(beforeStaleTimer, h.actions)
  }

  @Test
  fun `probe timer before available callback resumes once and late callback is idempotent`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()
    assertTrue(h.recovery.onExplicitRetry())
    val probeSession = h.sessionId
    h.ownSilenced = false

    h.runNextTask() // timer observes own AVAILABLE first
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(probeSession, h.sessionId)
    assertEquals(listOf("start", "resumed"), h.actions)
    assertFalse(h.recovery.isProbeInFlight)

    h.callback() // late AVAILABLE callback must not start/stop again
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(probeSession, h.sessionId)
    assertEquals(listOf("start", "resumed"), h.actions)
  }

  @Test
  fun `manual pause during explicit probe invalidates timer and keeps manual pause`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()
    assertTrue(h.recovery.onExplicitRetry())
    assertTrue(h.recovery.isProbeInFlight)

    // Production service order: cancel probe, add manual pause, stop capture.
    h.recovery.onUserPaused()
    h.engine.pause(InterruptionBefore.PAUSE)
    h.sessionId = null
    h.actions += "stop"
    h.ownSilenced = false
    h.runNextTask() // stale explicit probe timer
    h.callback() // stopped session cannot report AVAILABLE

    assertEquals(RecorderState.PAUSED, h.engine.state)
    assertEquals(InterruptionBefore.PAUSE, h.engine.pauseReason)
    assertTrue(h.engine.hasBlocker(InterruptionBefore.PAUSE))
    assertFalse(h.actions.contains("resumed"))
    assertFalse(h.recovery.isProbeInFlight)
    assertTrue(h.tasks.isEmpty())
  }

  @Test
  fun `stop during explicit probe invalidates timer and never resurrects capture`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()
    assertTrue(h.recovery.onExplicitRetry())
    assertTrue(h.recovery.isProbeInFlight)

    h.recovery.onUserStopped()
    h.engine.stop()
    h.sessionId = null
    h.actions += "stop"
    h.ownSilenced = false
    h.runNextTask()
    h.callback()

    assertEquals(RecorderState.STOPPED, h.engine.state)
    assertFalse(h.actions.contains("resumed"))
    assertFalse(h.recovery.isProbeInFlight)
    assertTrue(h.tasks.isEmpty())
  }

  @Test
  fun `credible release schedules bounded automatic recovery and own session must confirm available`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()

    // Our own stop callback still shows the blocker session: no grab, no AVAILABLE guess.
    h.otherSessions = setOf(42)
    h.callback()
    assertTrue(h.tasks.isEmpty())
    assertTrue(h.actions.isEmpty())
    assertEquals(RecorderState.PAUSED, h.engine.state)

    // The other session releases: schedule one delayed probe, do not grab immediately.
    h.otherSessions = emptySet()
    h.callback()
    assertEquals(1, h.tasks.size)
    assertEquals(SystemCaptureRecovery.AUTO_PROBE_DELAY_MS, h.tasks[0].delayMs)
    assertTrue(h.actions.isEmpty())

    h.runNextTask() // delayed auto probe starts one own AudioRecord
    assertEquals(listOf("start"), h.actions)
    assertTrue(h.recovery.isProbeInFlight)
    val probeSession = h.sessionId
    h.ownSilenced = false
    h.runNextTask() // own new session confirms AVAILABLE
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(probeSession, h.sessionId)
    assertEquals(listOf("start", "resumed"), h.actions)
    assertEquals(0, h.recovery.autoAttemptsUsed)
  }

  @Test
  fun `automatic recovery is bounded and explicit retry remains reachable`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()

    repeat(SystemCaptureRecovery.DEFAULT_MAX_AUTO_ATTEMPTS) { attempt ->
      h.otherSessions = emptySet()
      h.callback() // credible release schedules one bounded auto probe
      assertEquals("attempt ${attempt + 1} schedules one probe", 1, h.tasks.size)
      h.runNextTask() // start probe
      assertTrue(h.recovery.isProbeInFlight)
      // While probe is running the mic is still silenced by another session.
      h.ownSilenced = true
      h.otherSessions = setOf(42)
      h.runNextTask() // timer sees SILENCED -> stop, wait for next release
      assertEquals(RecorderState.PAUSED, h.engine.state)
      assertTrue(h.recovery.isAwaitingRelease)
      // Stop callback with the blocker still present must not immediately grab again.
      h.callback()
      assertTrue(h.tasks.isEmpty())
    }
    assertEquals(SystemCaptureRecovery.DEFAULT_MAX_AUTO_ATTEMPTS, h.recovery.autoAttemptsUsed)

    h.otherSessions = emptySet()
    h.callback() // budget exhausted: no more automatic grabbing
    assertTrue(h.tasks.isEmpty())
    assertEquals(RecorderState.PAUSED, h.engine.state)

    h.actions.clear()
    assertTrue("explicit retry still works after auto budget", h.recovery.onExplicitRetry())
    h.ownSilenced = false
    h.runNextTask()
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(listOf("start", "resumed"), h.actions)
  }

  @Test
  fun `credible release while call blocks is remembered and runs when call clears`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()
    h.engine.onFocusLost() // CALL stacks on the system blocker
    h.otherSessions = emptySet()
    h.callback() // credible release without own session while CALL is active
    assertTrue("other blocker prevents automatic grabbing", h.tasks.isEmpty())
    assertTrue("release is remembered instead of discarded", h.recovery.isRecoveryDue)
    assertTrue(h.actions.isEmpty())

    assertFalse(h.engine.onFocusGained()) // removes CALL, SYSTEM still blocks
    assertTrue(h.engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED))
    h.recovery.onBlockersChanged()
    assertEquals(1, h.tasks.size)
    assertEquals(SystemCaptureRecovery.AUTO_PROBE_DELAY_MS, h.tasks[0].delayMs)
    assertTrue(h.actions.isEmpty())

    h.runNextTask() // delayed auto probe starts
    h.ownSilenced = false
    h.runNextTask() // own session confirms AVAILABLE
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(listOf("start", "resumed"), h.actions)
  }

  @Test
  fun `credible release while playback blocks is remembered and runs when playback ends`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(setOf(42))
    h.actions.clear()
    h.tasks.clear()
    val guard = PlaybackGuard { h.engine }
    assertFalse(guard.onPlaybackStarted()) // adds PLAYBACK on top of SYSTEM
    h.otherSessions = emptySet()
    h.callback()
    assertTrue(h.recovery.isRecoveryDue)
    assertTrue(h.tasks.isEmpty())

    assertFalse(guard.onPlaybackEnded()) // removes PLAYBACK, SYSTEM remains
    assertTrue(h.engine.hasBlocker(InterruptionBefore.SYSTEM_SILENCED))
    h.recovery.onBlockersChanged()
    assertEquals(1, h.tasks.size)
    assertEquals(SystemCaptureRecovery.AUTO_PROBE_DELAY_MS, h.tasks[0].delayMs)

    h.runNextTask()
    h.ownSilenced = false
    h.runNextTask()
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(listOf("start", "resumed"), h.actions)
  }

  @Test
  fun `hidden OEM silencing uses finite increasing backoff then truthful manual retry`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(emptySet())
    assertEquals(RecorderState.PAUSED, h.engine.state)
    assertEquals(listOf("stop"), h.actions)
    assertEquals(1, h.tasks.size)
    assertEquals(SystemCaptureRecovery.FALLBACK_BASE_DELAY_MS, h.tasks[0].delayMs)

    h.actions.clear()
    h.runNextTask() // first fallback probe at 30s
    assertEquals(listOf("start"), h.actions)
    assertTrue(h.recovery.isProbeInFlight)
    assertEquals(1, h.recovery.autoAttemptsUsed)
    h.runNextTask() // still SILENCED -> stop and wait longer
    assertEquals(RecorderState.PAUSED, h.engine.state)
    assertEquals(1, h.tasks.size)
    assertEquals(60_000L, h.tasks[0].delayMs)

    h.runNextTask() // second fallback probe at 60s
    assertEquals(2, h.recovery.autoAttemptsUsed)
    h.runNextTask() // fails -> next 120s
    assertEquals(1, h.tasks.size)
    assertEquals(SystemCaptureRecovery.FALLBACK_MAX_DELAY_MS, h.tasks[0].delayMs)

    val actionsBeforeLast = h.actions.toList()
    h.runNextTask() // third fallback probe at 120s
    assertEquals(3, h.recovery.autoAttemptsUsed)
    h.runNextTask() // fails -> budget exhausted, no further grab
    assertTrue(h.recovery.recoveryExhausted)
    assertTrue(h.tasks.isEmpty())
    assertEquals(RecorderState.PAUSED, h.engine.state)
    assertTrue(h.actions.contains("stop"))
    assertTrue(h.actions.size > actionsBeforeLast.size)

    h.callback() // no automatic loop after exhaustion
    assertTrue(h.tasks.isEmpty())

    h.actions.clear()
    h.ownSilenced = false
    assertTrue("manual retry stays reachable", h.recovery.onExplicitRetry())
    assertFalse(h.recovery.recoveryExhausted)
    h.runNextTask()
    assertEquals(RecorderState.RECORDING, h.engine.state)
    assertEquals(listOf("start", "resumed"), h.actions)
  }

  @Test
  fun `manual pause and stop cancel hidden fallback and pending visible release probes`() {
    val h = RecoveryHarness()
    h.settleInitialMonitor()
    h.silenceWhileRecording(emptySet())
    h.actions.clear()
    assertEquals(1, h.tasks.size)
    h.recovery.onUserPaused()
    h.engine.pause(InterruptionBefore.PAUSE)
    h.runNextTask() // stale hidden fallback timer
    assertEquals(RecorderState.PAUSED, h.engine.state)
    assertEquals(InterruptionBefore.PAUSE, h.engine.pauseReason)
    assertTrue(h.actions.isEmpty())

    val h2 = RecoveryHarness()
    h2.settleInitialMonitor()
    h2.silenceWhileRecording(emptySet())
    h2.actions.clear()
    h2.recovery.onUserStopped()
    h2.engine.stop()
    h2.runNextTask()
    assertEquals(RecorderState.STOPPED, h2.engine.state)
    assertTrue(h2.actions.isEmpty())
    assertTrue(h2.tasks.isEmpty())

    val h3 = RecoveryHarness()
    h3.settleInitialMonitor()
    h3.silenceWhileRecording(setOf(42))
    h3.actions.clear()
    h3.tasks.clear()
    h3.otherSessions = emptySet()
    h3.callback()
    assertEquals(1, h3.tasks.size)
    h3.recovery.onUserPaused()
    h3.engine.pause(InterruptionBefore.PAUSE)
    h3.ownSilenced = false
    h3.runNextTask() // stale visible-release auto timer
    assertEquals(RecorderState.PAUSED, h3.engine.state)
    assertEquals(InterruptionBefore.PAUSE, h3.engine.pauseReason)
    assertTrue(h3.actions.isEmpty())
  }
}

