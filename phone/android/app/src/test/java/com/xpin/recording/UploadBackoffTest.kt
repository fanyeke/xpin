package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UploadBackoffTest {
  @Test
  fun `delays grow 5s 10s 30s 2min 10min and then stay at 10 minutes`() {
    assertEquals(5_000L, UploadBackoff.delayAfterFailure(1))
    assertEquals(10_000L, UploadBackoff.delayAfterFailure(2))
    assertEquals(30_000L, UploadBackoff.delayAfterFailure(3))
    assertEquals(120_000L, UploadBackoff.delayAfterFailure(4))
    assertEquals(600_000L, UploadBackoff.delayAfterFailure(5))
    assertEquals(600_000L, UploadBackoff.delayAfterFailure(6))
    assertEquals(600_000L, UploadBackoff.delayAfterFailure(9))
  }

  @Test
  fun `the first attempt schedules five seconds and out-of-range attempts clamp`() {
    assertEquals(5_000L, UploadBackoff.delayAfterFailure(0))
    assertEquals(5_000L, UploadBackoff.delayAfterFailure(-3))
  }

  @Test
  fun `ten attempts exhaust a segment`() {
    assertFalse(UploadBackoff.exhausted(0))
    assertFalse(UploadBackoff.exhausted(9))
    assertTrue(UploadBackoff.exhausted(10))
    assertTrue(UploadBackoff.exhausted(11))
  }

  @Test
  fun `the table matches the documented schedule`() {
    assertEquals(listOf(5_000L, 10_000L, 30_000L, 120_000L, 600_000L), UploadBackoff.DELAYS_MS.toList())
    assertEquals(10, UploadBackoff.MAX_ATTEMPTS)
  }
}
