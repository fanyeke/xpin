package com.xpin.recording

import java.util.Calendar
import java.util.TimeZone

/**
 * Runtime facts of the recorder: the recorded audio per local day so the home screen can show
 * today's total, and when speech last opened a segment so the self-check can tell a gated quiet
 * stretch from a stalled writer.
 */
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

  /**
   * Adds a wall-clock stretch of active recording, splitting it at local midnights so a session
   * that crosses into a new day lands in both day buckets instead of only the day it ended on.
   */
  fun addRecordedInterval(fromMs: Long, toMs: Long) {
    if (toMs <= fromMs) return
    var cursor = fromMs
    while (cursor < toMs) {
      val nextMidnight = nextDayStartMs(cursor)
      val end = minOf(toMs, nextMidnight)
      if (end <= cursor) break
      addRecordedMs(cursor, end - cursor)
      cursor = end
    }
  }

  /** Local midnight at the start of the day containing [ms]. */
  fun dayStartMs(ms: Long): Long {
    val calendar = Calendar.getInstance(timeZone)
    calendar.timeInMillis = ms
    calendar.set(Calendar.HOUR_OF_DAY, 0)
    calendar.set(Calendar.MINUTE, 0)
    calendar.set(Calendar.SECOND, 0)
    calendar.set(Calendar.MILLISECOND, 0)
    return calendar.timeInMillis
  }

  /** Local midnight at the start of the day after [ms] (handles DST without fixed 24h math). */
  fun nextDayStartMs(ms: Long): Long {
    val calendar = Calendar.getInstance(timeZone)
    calendar.timeInMillis = dayStartMs(ms)
    calendar.add(Calendar.DAY_OF_YEAR, 1)
    return calendar.timeInMillis
  }

  /** The VAD opened a segment at [nowMs], so the recorder had something to write. */
  fun markSpeechAt(nowMs: Long) {
    store.putString(KEY_LAST_SPEECH_AT, nowMs.toString())
  }

  fun lastSpeechAtMs(): Long? = store.getString(KEY_LAST_SPEECH_AT)?.toLongOrNull()

  private fun recordedMs(day: String): Long =
    store.getString(recordedKey(day))?.toLongOrNull() ?: 0L

  private fun recordedKey(day: String): String = "recorded_ms_$day"

  private companion object {
    const val KEY_LAST_SPEECH_AT = "last_speech_at"
  }
}
