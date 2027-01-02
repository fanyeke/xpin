package com.xpin.recording

/**
 * Builds the [RecorderStatus] snapshot the ongoing notification and the React Native layer show.
 * Pure Kotlin so the numbers on the home screen are covered by JVM tests: in particular
 * "已上传 N 段" is the queue's `done` count, which is where v0.1.2 records delivery (issue #11 K8).
 * It also flushes the engine's active recording wall time into the persisted daily stats.
 */
object StatusSnapshot {
  fun build(
    engine: RecorderEngine?,
    stats: RecorderStats,
    queue: SegmentQueue,
    settings: RecorderSettings,
    gapLog: GapLog,
    unauthorized: Boolean,
    nowMs: Long,
    signal: RecordingSignal? = null,
    recoveryFailed: Boolean = false,
    systemRecoveryFailed: Boolean = false,
    permissionDenied: Boolean = false,
    systemCapture: SystemCaptureState = SystemCaptureState.AVAILABLE,
  ): RecorderStatus {
    engine?.drainRecordedIntervals(nowMs)?.forEach { interval ->
      stats.addRecordedInterval(interval.fromMs, interval.toMs)
    }
    return RecorderStatus(
      state = engine?.state ?: RecorderState.IDLE,
      pauseReason = engine?.pauseReason,
      // Wall-clock active recording time, not WAV bytes: silence under the VAD still counts.
      todayRecordedMs = stats.todayRecordedMs(nowMs),
      pendingUploads = queue.pendingCount(),
      uploadedCount = queue.doneCount(),
      needsPairing = (settings.serverUrl().isNotBlank() && !settings.isPaired()) || unauthorized,
      recentGaps = gapLog.recent(5),
      speaking = engine?.speaking == true,
      savedAtMs = signal?.savedAtMs,
      saveError = signal?.saveError,
      yesterdayPendingUploads = queue.pendingCountOnDay(TimeFormats.previousDayKey(nowMs)),
      sessionElapsedMs = engine?.sessionElapsedMs(nowMs) ?: 0L,
      recoveryFailed = recoveryFailed,
      systemRecoveryFailed = systemRecoveryFailed,
      permissionDenied = permissionDenied,
      systemCapture = systemCapture,
    )
  }
}
