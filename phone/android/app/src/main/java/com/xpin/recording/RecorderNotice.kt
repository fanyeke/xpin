package com.xpin.recording

/**
 * The two lines of the ongoing notification, kept pure so a JVM test pins the wording the service
 * shows. The title is always the English brand `Neko Echo`; the body carries the recording state
 * and counts. While a stop is still flushing the last segments the body says so instead of "待上传
 * N 段": the user pressed 停止 and has to see the service is still busy (issue #27 N1).
 */
object RecorderNotice {
  const val BRAND = NotificationBrand.NAME

  fun title(status: RecorderStatus): String = BRAND

  fun stateLabel(status: RecorderStatus): String = when (status.state) {
    RecorderState.RECORDING -> "录音中"
    RecorderState.PAUSED -> when (status.pauseReason) {
      InterruptionBefore.CALL -> "来电暂停"
      InterruptionBefore.PLAYBACK -> "回听暂停"
      InterruptionBefore.SYSTEM_SILENCED ->
        if (status.systemRecoveryFailed) "系统限制采集，可重试" else "系统限制采集"
      InterruptionBefore.UNKNOWN -> "状态未知"
      InterruptionBefore.PERMISSION -> "未授权麦克风"
      InterruptionBefore.FOCUS_LOSS ->
        if (status.recoveryFailed) "恢复失败，可重试" else "录音中断，等待恢复"
      InterruptionBefore.PAUSE -> "已暂停"
      InterruptionBefore.NONE, null -> "已暂停"
    }
    RecorderState.STOPPED -> "已停止"
    RecorderState.IDLE -> "未录音"
  }

  /** [drainingUploads] is the queue size while a stop is still flushing, null when it is not. */
  fun content(
    status: RecorderStatus,
    drainingUploads: Int?,
    localOnly: Boolean = false,
  ): String {
    val label = stateLabel(status)
    if (drainingUploads != null && drainingUploads > 0) {
      return "$label · 正在上传最后 $drainingUploads 段"
    }
    if (localOnly) {
      return "$label · 已录 ${TimeFormats.formatDuration(status.todayRecordedMs)} · 本机保存"
    }
    return "$label · 已录 ${TimeFormats.formatDuration(status.todayRecordedMs)} · 待上传 ${status.pendingUploads} 段"
  }
}
