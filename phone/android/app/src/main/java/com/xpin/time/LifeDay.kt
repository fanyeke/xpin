package com.xpin.time

import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

/**
 * Assigns an event occurrence to a life day using the phone's local wall clock at the supplied
 * time zone. Days start at [boundaryMinute] minutes after local midnight (04:00 by default).
 */
object LifeDay {
  fun key(occurredAtMs: Long, zone: TimeZone, boundaryMinute: Int = 240): String {
    require(boundaryMinute in 0..1439) { "boundaryMinute must be in 0..1439: $boundaryMinute" }
    val local = GregorianCalendar(zone, Locale.US).apply { timeInMillis = occurredAtMs }
    val minuteOfDay = local.get(Calendar.HOUR_OF_DAY) * 60 + local.get(Calendar.MINUTE)
    if (minuteOfDay < boundaryMinute) {
      local.add(Calendar.DAY_OF_MONTH, -1)
    }
    return String.format(
      Locale.US,
      "%04d-%02d-%02d",
      local.get(Calendar.YEAR),
      local.get(Calendar.MONTH) + 1,
      local.get(Calendar.DAY_OF_MONTH),
    )
  }
}
