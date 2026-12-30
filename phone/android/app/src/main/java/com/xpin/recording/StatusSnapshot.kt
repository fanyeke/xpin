package com.xpin.recording

/**
 * Builds the [RecorderStatus] snapshot the ongoing notification and the React Native layer show.
 * Pure Kotlin so the numbers on the home screen are covered by JVM tests: in particular
 * "已上传 N 段" is the queue's `done` count, which is where v0.1.2 records delivery (issue #11 K8).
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
  ): RecorderStatus = RecorderStatus(
    state = engine?.state ?: RecorderState.IDLE,
    pauseReason = engine?.pauseReason,
    todayRecordedMs = stats.todayRecordedMs(nowMs) + (engine?.currentSegmentDurationMs() ?: 0L),
    pendingUploads = queue.pendingCount(),
    uploadedCount = queue.doneCount(),
    needsPairing = (settings.serverUrl().isNotBlank() && !settings.isPaired()) || unauthorized,
    recentGaps = gapLog.recent(5),
  )
}
