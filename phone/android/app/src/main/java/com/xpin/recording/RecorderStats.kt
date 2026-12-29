package com.xpin.recording

import java.util.TimeZone

class RecorderStats(
  private val store: KeyValueStore,
  private val timeZone: TimeZone = TimeZone.getDefault(),
) {
  fun todayRecordedMs(nowMs: Long): Long = 0L

  fun addRecordedMs(nowMs: Long, durationMs: Long) {}
}
