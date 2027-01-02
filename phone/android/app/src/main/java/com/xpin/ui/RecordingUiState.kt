package com.xpin.ui

import com.xpin.recording.GapReason
import com.xpin.recording.GapRecord
import com.xpin.recording.InterruptionBefore
import com.xpin.recording.RecorderState
import com.xpin.recording.RecorderStatus

enum class RecordingUiPhase {
    IDLE,
    PERMISSION_DENIED,
    RECORDING,
    PAUSED,
    SYSTEM_RESTRICTED,
    UNKNOWN,
    RECOVERY_FAILED,
    STOPPED,
}

/** Independent UI view of the real recorder service; never derived from T08's simulated chat state. */
data class RecordingUiState(
    val phase: RecordingUiPhase,
    val label: String,
    val liveLabel: String,
    val detail: String?,
    val timerSeconds: Int,
    val isCapturing: Boolean,
    val permissionGranted: Boolean,
    val needsPermission: Boolean,
    val canStart: Boolean,
    val canPause: Boolean,
    val canResume: Boolean,
    val canStop: Boolean,
    val canRetry: Boolean,
    val automaticPause: Boolean,
    val lastGapText: String?,
) {
    fun formatTimer(): String = formatElapsed(timerSeconds)

    val primaryActionLabel: String
        get() = when {
            needsPermission -> "授权麦克风"
            phase == RecordingUiPhase.RECORDING -> "暂停录音"
            canRetry -> "重试恢复"
            canResume -> "继续录音"
            canStart -> "开始录音"
            else -> "录音"
        }

    companion object {
        fun from(status: RecorderStatus, permissionGranted: Boolean): RecordingUiState {
            // The live permission check is authoritative after a regrant; a stale service flag
            // must not hide the explicit manual resume path.
            val permissionMissing = !permissionGranted
            val active = status.state == RecorderState.RECORDING || status.state == RecorderState.PAUSED
            val seconds = (status.sessionElapsedMs / 1000L).coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
            val gapText = lastGapText(status.recentGaps)

            if (permissionMissing) {
                return RecordingUiState(
                    phase = RecordingUiPhase.PERMISSION_DENIED,
                    label = "未授权麦克风",
                    liveLabel = "未授权",
                    detail = if (active) {
                        "麦克风权限不可用，采集已停止。重新授权后可手动开始录音。"
                    } else {
                        "允许麦克风权限后才能手动开始录音；其他功能仍可使用。"
                    },
                    timerSeconds = if (active) seconds else 0,
                    isCapturing = false,
                    permissionGranted = false,
                    needsPermission = true,
                    canStart = false,
                    canPause = false,
                    canResume = false,
                    canStop = active,
                    canRetry = false,
                    automaticPause = false,
                    lastGapText = gapText,
                )
            }

            return when (status.state) {
                RecorderState.IDLE -> RecordingUiState(
                    phase = RecordingUiPhase.IDLE,
                    label = "未开始",
                    liveLabel = "未录音",
                    detail = "点按开始录音。录音仅保存在本机，不会自动开始或上传。",
                    timerSeconds = 0,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = true,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    canRetry = false,
                    automaticPause = false,
                    lastGapText = gapText,
                )
                RecorderState.STOPPED -> RecordingUiState(
                    phase = RecordingUiPhase.STOPPED,
                    label = "已停止",
                    liveLabel = "未录音",
                    detail = "录音已停止，不会自动重新开始。",
                    timerSeconds = 0,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = true,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    canRetry = false,
                    automaticPause = false,
                    lastGapText = gapText,
                )
                RecorderState.RECORDING -> RecordingUiState(
                    phase = RecordingUiPhase.RECORDING,
                    label = "录音中",
                    liveLabel = "录音中",
                    detail = if (status.systemCapture == com.xpin.recording.SystemCaptureState.UNKNOWN) {
                        "系统暂时无法确认麦克风限制，采集仍在继续，可按需暂停或停止。"
                    } else {
                        null
                    },
                    timerSeconds = seconds,
                    isCapturing = true,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = true,
                    canResume = false,
                    canStop = true,
                    canRetry = false,
                    automaticPause = false,
                    lastGapText = gapText,
                )
                RecorderState.PAUSED -> pausedState(status, seconds, gapText)
            }
        }

        private fun pausedState(
            status: RecorderStatus,
            seconds: Int,
            gapText: String?,
        ): RecordingUiState {
            val reason = status.pauseReason ?: InterruptionBefore.NONE
            val recoveryFailed = status.recoveryFailed &&
                (reason == InterruptionBefore.FOCUS_LOSS || reason == InterruptionBefore.NONE)
            return when {
                recoveryFailed -> RecordingUiState(
                    phase = RecordingUiPhase.RECOVERY_FAILED,
                    label = "恢复失败，需重试",
                    liveLabel = "需重试",
                    detail = "麦克风恢复失败。检查占用或权限后点重试；手动暂停或停止始终优先。",
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    canRetry = true,
                    automaticPause = true,
                    lastGapText = gapText,
                )
                reason == InterruptionBefore.SYSTEM_SILENCED -> RecordingUiState(
                    phase = RecordingUiPhase.SYSTEM_RESTRICTED,
                    label = if (status.systemRecoveryFailed) "系统限制采集，需手动重试" else "系统限制采集",
                    liveLabel = if (status.systemRecoveryFailed) "需重试" else "系统限制",
                    detail = if (status.systemRecoveryFailed) {
                        "自动恢复已停止。确认麦克风可用后点重试，或手动暂停/停止；不会继续自动重开麦克风。"
                    } else {
                        "输入法、通话或其他录音应用正在占用麦克风。已记录中断起止，释放后会自动恢复；也可手动暂停或停止。"
                    },
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    canRetry = status.systemRecoveryFailed,
                    automaticPause = true,
                    lastGapText = gapText,
                )
                reason == InterruptionBefore.UNKNOWN -> RecordingUiState(
                    phase = RecordingUiPhase.UNKNOWN,
                    label = "状态未知",
                    liveLabel = "状态未知",
                    detail = "无法判断麦克风是否被系统限制。已暂停采集并记录缺口，可手动重试、暂停或停止。",
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    canRetry = false,
                    automaticPause = true,
                    lastGapText = gapText,
                )
                reason == InterruptionBefore.CALL -> RecordingUiState(
                    phase = RecordingUiPhase.PAUSED,
                    label = "来电暂停",
                    liveLabel = "通话中",
                    detail = "通话结束后会自动恢复；期间不会抢回麦克风。也可手动暂停或停止。",
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = false,
                    canStop = true,
                    canRetry = false,
                    automaticPause = true,
                    lastGapText = gapText,
                )
                reason == InterruptionBefore.PLAYBACK -> RecordingUiState(
                    phase = RecordingUiPhase.PAUSED,
                    label = "回听暂停",
                    liveLabel = "回听暂停",
                    detail = "播放结束后只恢复本次回听造成的暂停，不覆盖手动暂停。",
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    canRetry = false,
                    automaticPause = true,
                    lastGapText = gapText,
                )
                reason == InterruptionBefore.FOCUS_LOSS -> RecordingUiState(
                    phase = RecordingUiPhase.PAUSED,
                    label = "录音中断，等待恢复",
                    liveLabel = "等待恢复",
                    detail = "麦克风暂时不可用，正在按递增间隔恢复；也可手动重试、暂停或停止。",
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    canRetry = false,
                    automaticPause = true,
                    lastGapText = gapText,
                )
                else -> RecordingUiState(
                    phase = RecordingUiPhase.PAUSED,
                    label = "已暂停",
                    liveLabel = "已暂停",
                    detail = "已保留录音进度，点继续可恢复。",
                    timerSeconds = seconds,
                    isCapturing = false,
                    permissionGranted = true,
                    needsPermission = false,
                    canStart = false,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    canRetry = false,
                    automaticPause = false,
                    lastGapText = gapText,
                )
            }
        }

        private fun lastGapText(gaps: List<GapRecord>): String? {
            val gap = gaps.firstOrNull { it.reason != GapReason.SILENT } ?: return null
            val seconds = (gap.durationMs / 1000L).coerceAtLeast(0L)
            val length = if (seconds < 1L) "不足 1 秒" else "${seconds} 秒"
            return "最近缺口：${gapReasonLabel(gap.reason)} · $length"
        }

        private fun gapReasonLabel(reason: GapReason): String = when (reason) {
            GapReason.PAUSE -> "手动暂停"
            GapReason.CALL -> "来电"
            GapReason.FOCUS_LOSS -> "麦克风异常"
            GapReason.APP_KILLED -> "进程退出"
            GapReason.SILENT -> "环境安静"
            GapReason.SYSTEM_SILENCED -> "系统限制采集"
            GapReason.UNKNOWN -> "状态未知"
            GapReason.PERMISSION -> "权限缺失"
        }
    }
}

fun formatElapsed(totalSeconds: Int): String {
    val safe = totalSeconds.coerceAtLeast(0)
    val hours = safe / 3600
    val minutes = (safe % 3600) / 60
    val seconds = safe % 60
    return "%02d:%02d:%02d".format(hours, minutes, seconds)
}
