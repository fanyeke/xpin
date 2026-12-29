package com.xpin.recording

import java.text.SimpleDateFormat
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

  fun formatDuration(ms: Long): String = ""
}
