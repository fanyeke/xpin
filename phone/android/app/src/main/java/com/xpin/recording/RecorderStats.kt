package com.xpin.recording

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
