package com.xpin.ui

import com.xpin.recording.GapReason
import com.xpin.recording.GapRecord
import com.xpin.recording.InterruptionBefore
import com.xpin.recording.RecorderState
import com.xpin.recording.RecorderStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RecordingUiStateTest {
  @Test
  fun `permission denied never claims capture even with a stale recording status`() {
    val stale = RecorderStatus(state = RecorderState.RECORDING, sessionElapsedMs = 90_000L)
    val ui = RecordingUiState.from(stale, permissionGranted = false)

    assertEquals(RecordingUiPhase.PERMISSION_DENIED, ui.phase)
    assertEquals("未授权麦克风", ui.label)
    assertTrue(ui.needsPermission)
    assertFalse(ui.isCapturing)
    assertFalse(ui.canStart)
    assertTrue("an active service can still be stopped", ui.canStop)
    assertEquals("未授权", ui.liveLabel)
  }

  @Test
  fun `idle and stopped require an explicit start and expose no recording timer`() {
    val idle = RecordingUiState.from(RecorderStatus(), permissionGranted = true)
    assertEquals(RecordingUiPhase.IDLE, idle.phase)
    assertTrue(idle.canStart)
    assertFalse(idle.canStop)
    assertFalse(idle.isCapturing)
    assertEquals("00:00:00", idle.formatTimer())

    val stopped = RecordingUiState.from(
      RecorderStatus(state = RecorderState.STOPPED, sessionElapsedMs = 42_000L),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.STOPPED, stopped.phase)
    assertTrue(stopped.canStart)
    assertFalse(stopped.canStop)
    assertEquals("00:00:00", stopped.formatTimer())
  }

  @Test
  fun `recording shows real elapsed active time and pauses hold it`() {
    val recording = RecordingUiState.from(
      RecorderStatus(state = RecorderState.RECORDING, sessionElapsedMs = 3_665_000L),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.RECORDING, recording.phase)
    assertEquals("01:01:05", recording.formatTimer())
    assertTrue(recording.isCapturing)
    assertTrue(recording.canPause)
    assertTrue(recording.canStop)

    val paused = RecordingUiState.from(
      RecorderStatus(
        state = RecorderState.PAUSED,
        pauseReason = InterruptionBefore.PAUSE,
        sessionElapsedMs = 3_665_000L,
      ),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.PAUSED, paused.phase)
    assertEquals("已暂停", paused.label)
    assertEquals("01:01:05", paused.formatTimer())
    assertFalse(paused.isCapturing)
    assertTrue(paused.canResume)
    assertFalse(paused.automaticPause)
  }

  @Test
  fun `system silencing unknown and recovery failure have distinct truthful states`() {
    val silenced = RecordingUiState.from(
      RecorderStatus(
        state = RecorderState.PAUSED,
        pauseReason = InterruptionBefore.SYSTEM_SILENCED,
        recentGaps = listOf(GapRecord(1_000L, 13_000L, GapReason.SYSTEM_SILENCED)),
      ),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.SYSTEM_RESTRICTED, silenced.phase)
    assertEquals("系统限制采集", silenced.label)
    assertTrue(silenced.automaticPause)
    assertFalse(silenced.isCapturing)
    assertTrue(silenced.lastGapText!!.contains("系统限制采集"))
    assertTrue(silenced.lastGapText!!.contains("12 秒"))

    val unknown = RecordingUiState.from(
      RecorderStatus(state = RecorderState.PAUSED, pauseReason = InterruptionBefore.UNKNOWN),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.UNKNOWN, unknown.phase)
    assertEquals("状态未知", unknown.label)

    val failed = RecordingUiState.from(
      RecorderStatus(
        state = RecorderState.PAUSED,
        pauseReason = InterruptionBefore.FOCUS_LOSS,
        recoveryFailed = true,
      ),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.RECOVERY_FAILED, failed.phase)
    assertEquals("恢复失败，需重试", failed.label)
    assertTrue(failed.canRetry)
    assertTrue(failed.canResume)
    assertTrue(failed.primaryActionLabel.contains("重试"))
  }

  @Test
  fun `quiet recording has no interruption notice while call pause waits without manual resume`() {
    val quiet = RecordingUiState.from(
      RecorderStatus(state = RecorderState.RECORDING),
      permissionGranted = true,
    )
    assertEquals("录音中", quiet.label)
    assertTrue(quiet.detail == null)
    assertTrue(quiet.lastGapText == null)

    val call = RecordingUiState.from(
      RecorderStatus(state = RecorderState.PAUSED, pauseReason = InterruptionBefore.CALL),
      permissionGranted = true,
    )
    assertEquals("来电暂停", call.label)
    assertFalse(call.canResume)
    assertTrue(call.automaticPause)
  }

  @Test
  fun `regranted permission ignores stale service flag and allows explicit manual resume`() {
    val stale = RecorderStatus(
      state = RecorderState.PAUSED,
      pauseReason = InterruptionBefore.PAUSE,
      permissionDenied = true,
    )
    val ui = RecordingUiState.from(stale, permissionGranted = true)
    assertEquals(RecordingUiPhase.PAUSED, ui.phase)
    assertFalse(ui.needsPermission)
    assertTrue(ui.canResume)
    assertFalse(ui.isCapturing)
    assertEquals("已暂停", ui.label)
  }

  @Test
  fun `unknown platform capture status keeps truthful capture notice while still recording`() {
    val ui = RecordingUiState.from(
      RecorderStatus(
        state = RecorderState.RECORDING,
        systemCapture = com.xpin.recording.SystemCaptureState.UNKNOWN,
      ),
      permissionGranted = true,
    )
    assertEquals(RecordingUiPhase.RECORDING, ui.phase)
    assertTrue(ui.isCapturing)
    assertTrue(ui.detail != null && ui.detail.contains("无法确认"))
  }

  @Test
  fun `exhausted system recovery offers manual retry instead of promising auto resume`() {
    val status = RecorderStatus(
      state = RecorderState.PAUSED,
      pauseReason = InterruptionBefore.SYSTEM_SILENCED,
      systemRecoveryFailed = true,
    )
    val ui = RecordingUiState.from(status, permissionGranted = true)
    assertEquals(RecordingUiPhase.SYSTEM_RESTRICTED, ui.phase)
    assertTrue(ui.label.contains("手动重试"))
    assertTrue(ui.detail != null && ui.detail.contains("自动恢复已停止"))
    assertTrue(ui.canRetry)
    assertTrue(ui.canResume)
    assertEquals("系统限制采集，可重试", com.xpin.recording.RecorderNotice.stateLabel(status))

    val normal = RecordingUiState.from(
      RecorderStatus(
        state = RecorderState.PAUSED,
        pauseReason = InterruptionBefore.SYSTEM_SILENCED,
      ),
      permissionGranted = true,
    )
    assertFalse(normal.canRetry)
    assertTrue(normal.detail != null && normal.detail.contains("自动恢复"))
  }

  @Test
  fun `elapsed formatting does not wrap at twenty four hours`() {
    assertEquals("25:00:00", formatElapsed(90_000))
  }
}
