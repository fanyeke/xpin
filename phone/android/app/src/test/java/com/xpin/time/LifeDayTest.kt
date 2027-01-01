package com.xpin.time

import com.xpin.recording.TimeFormats
import java.time.OffsetDateTime
import java.util.Locale
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class LifeDayTest {
  private val shanghai = TimeZone.getTimeZone("Asia/Shanghai")
  private val utc = TimeZone.getTimeZone("UTC")
  private val newYork = TimeZone.getTimeZone("America/New_York")

  private fun instant(offsetDateTime: String): Long =
    OffsetDateTime.parse(offsetDateTime).toInstant().toEpochMilli()

  @Test
  fun `D01 and D03 compare natural-day baseline with life-day boundary`() {
    val d01 = instant("2027-01-02T02:00:00+08:00")
    val d03 = instant("2027-01-02T04:00:00+08:00")

    // Old natural-day behavior: both instants belong to January 2.
    assertEquals("2027-01-02", TimeFormats.dayKey(d01, shanghai))
    assertEquals("2027-01-02", TimeFormats.dayKey(d03, shanghai))

    // The appointment and formal calendar date stay January 2 02:00.
    assertEquals("2027-01-02T02:00:00.000+08:00", TimeFormats.iso8601(d01, shanghai))

    // Life-day boundary differs for D01 and agrees with the natural day for D03.
    assertNotEquals(TimeFormats.dayKey(d01, shanghai), LifeDay.key(d01, shanghai))
    assertEquals("2027-01-01", LifeDay.key(d01, shanghai))
    assertEquals(TimeFormats.dayKey(d03, shanghai), LifeDay.key(d03, shanghai))
    assertEquals("2027-01-02", LifeDay.key(d03, shanghai))
  }

  @Test
  fun `D01 02 00 belongs to the previous life day`() {
    assertEquals("2027-01-01", LifeDay.key(instant("2027-01-02T02:00:00+08:00"), shanghai))
  }

  @Test
  fun `D02 03 59 59 999 is the last millisecond before the boundary`() {
    assertEquals("2027-01-01", LifeDay.key(instant("2027-01-02T03:59:59.999+08:00"), shanghai))
  }

  @Test
  fun `D03 04 00 belongs to the new life day`() {
    assertEquals("2027-01-02", LifeDay.key(instant("2027-01-02T04:00:00+08:00"), shanghai))
  }

  @Test
  fun `D04 same instant with a 05 00 boundary belongs to the previous life day`() {
    assertEquals(
      "2027-01-01",
      LifeDay.key(instant("2027-01-02T04:00:00+08:00"), shanghai, 300),
    )
  }

  @Test
  fun `D05 new year midnight belongs to the previous year`() {
    assertEquals("2026-12-31", LifeDay.key(instant("2027-01-01T00:00:00+08:00"), shanghai))
  }

  @Test
  fun `D06 leap day is handled by calendar date subtraction`() {
    assertEquals("2024-02-29", LifeDay.key(instant("2024-03-01T03:00:00+08:00"), shanghai))
  }

  @Test
  fun `D07 zero boundary starts the life day at local midnight`() {
    assertEquals(
      "2027-01-02",
      LifeDay.key(instant("2027-01-02T00:00:00+08:00"), shanghai, 0),
    )
  }

  @Test
  fun `D08 same instant in UTC keeps the UTC date`() {
    assertEquals("2027-01-01", LifeDay.key(instant("2027-01-01T20:00:00Z"), utc))
  }

  @Test
  fun `D09 spring forward uses local wall clock and calendar date`() {
    assertEquals(
      "2026-03-08",
      LifeDay.key(instant("2026-03-08T04:00:00-04:00"), newYork),
    )
  }

  @Test
  fun `D10 fall back uses local wall clock and calendar date`() {
    assertEquals(
      "2026-10-31",
      LifeDay.key(instant("2026-11-01T03:30:00-05:00"), newYork),
    )
  }

  @Test
  fun `D11 1439 is a valid boundary`() {
    assertEquals(
      "2027-01-02",
      LifeDay.key(instant("2027-01-02T23:59:00+08:00"), shanghai, 1439),
    )
  }

  @Test
  fun `D12 rejects boundary values outside 0 to 1439`() {
    val d01 = instant("2027-01-02T02:00:00+08:00")

    assertThrows(IllegalArgumentException::class.java) { LifeDay.key(d01, shanghai, -1) }
    assertThrows(IllegalArgumentException::class.java) { LifeDay.key(d01, shanghai, 1440) }
  }

  @Test
  fun `result is independent of the JVM default time zone and locale`() {
    val originalZone = TimeZone.getDefault()
    val originalLocale = Locale.getDefault()
    val d01 = instant("2027-01-02T02:00:00+08:00")
    val d03 = instant("2027-01-02T04:00:00+08:00")
    val d10 = instant("2026-11-01T03:30:00-05:00")
    try {
      TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))
      Locale.setDefault(Locale.forLanguageTag("th-TH-u-ca-buddhist"))
      assertEquals("2027-01-01", LifeDay.key(d01, shanghai))
      assertEquals("2027-01-02", LifeDay.key(d03, shanghai))
      assertEquals("2026-10-31", LifeDay.key(d10, newYork))

      Locale.setDefault(Locale.forLanguageTag("ar-EG"))
      assertEquals("2027-01-01", LifeDay.key(d01, shanghai))
      assertEquals("2027-01-02", LifeDay.key(d03, shanghai))
      assertEquals("2026-10-31", LifeDay.key(d10, newYork))
    } finally {
      TimeZone.setDefault(originalZone)
      Locale.setDefault(originalLocale)
    }
  }

  @Test
  fun `inputs including the supplied time zone are not mutated`() {
    val zone = TimeZone.getTimeZone("America/New_York")
    val summer = instant("2026-03-08T04:00:00-04:00")
    val winter = instant("2026-11-01T03:30:00-05:00")
    val id = zone.id
    val rawOffset = zone.rawOffset
    val dstSavings = zone.dstSavings
    val daylight = zone.useDaylightTime()
    val summerOffset = zone.getOffset(summer)
    val winterOffset = zone.getOffset(winter)

    assertEquals("2026-03-08", LifeDay.key(summer, zone))
    assertEquals("2026-10-31", LifeDay.key(winter, zone))

    assertEquals(id, zone.id)
    assertEquals(rawOffset, zone.rawOffset)
    assertEquals(dstSavings, zone.dstSavings)
    assertEquals(daylight, zone.useDaylightTime())
    assertEquals(summerOffset, zone.getOffset(summer))
    assertEquals(winterOffset, zone.getOffset(winter))
  }
}
