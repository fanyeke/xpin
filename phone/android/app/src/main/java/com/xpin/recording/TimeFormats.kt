package com.xpin.recording

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Date formats that work on minSdk 24 without java.time desugaring. */
object TimeFormats {
  fun iso8601(ms: Long, timeZone: TimeZone = TimeZone.getDefault()): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US)
      .apply { this.timeZone = timeZone }
      .format(Date(ms))

  fun dayKey(ms: Long, timeZone: TimeZone = TimeZone.getDefault()): String =
    SimpleDateFormat("yyyy-MM-dd", Locale.US)
      .apply { this.timeZone = timeZone }
      .format(Date(ms))

  /** The local calendar day before [ms] (handles months, years and DST without fixed 24h math). */
  fun previousDayKey(ms: Long, timeZone: TimeZone = TimeZone.getDefault()): String {
    val calendar = Calendar.getInstance(timeZone)
    calendar.timeInMillis = ms
    calendar.add(Calendar.DAY_OF_YEAR, -1)
    return dayKey(calendar.timeInMillis, timeZone)
  }

  fun formatDuration(ms: Long): String {
    val totalSeconds = maxOf(0L, ms) / 1000L
    val hours = totalSeconds / 3600L
    val minutes = (totalSeconds % 3600L) / 60L
    val seconds = totalSeconds % 60L
    return "%d:%02d:%02d".format(Locale.US, hours, minutes, seconds)
  }
}
