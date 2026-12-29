package com.xpin.recording

import java.util.TimeZone

/** Accumulates recorded audio per local day so the home screen can show today's total. */
class RecorderStats(
  private val store: KeyValueStore,
  private val timeZone: TimeZone = TimeZone.getDefault(),
) {
  fun todayRecordedMs(nowMs: Long): Long = recordedMs(TimeFormats.dayKey(nowMs, timeZone))

  fun addRecordedMs(nowMs: Long, durationMs: Long) {
    if (durationMs <= 0L) return
    val day = TimeFormats.dayKey(nowMs, timeZone)
    store.putString(recordedKey(day), (recordedMs(day) + durationMs).toString())
  }

  private fun recordedMs(day: String): Long =
    store.getString(recordedKey(day))?.toLongOrNull() ?: 0L

  private fun recordedKey(day: String): String = "recorded_ms_$day"
}
