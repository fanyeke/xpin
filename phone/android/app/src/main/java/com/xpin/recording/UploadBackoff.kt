package com.xpin.recording

/**
 * Exponential retry schedule for segment uploads: the nth failed attempt waits
 * 5 s, 10 s, 30 s, 2 min and then 10 min for every further attempt. A segment that has failed
 * [MAX_ATTEMPTS] times is marked `failed` and left for a human to look at.
 */
object UploadBackoff {
  val DELAYS_MS: LongArray = longArrayOf(5_000L, 10_000L, 30_000L, 120_000L, 600_000L)

  const val MAX_ATTEMPTS: Int = 10

  fun delayAfterFailure(attempt: Int): Long {
    val index = (attempt.coerceAtLeast(1) - 1).coerceAtMost(DELAYS_MS.lastIndex)
    return DELAYS_MS[index]
  }

  fun exhausted(attempt: Int): Boolean = attempt >= MAX_ATTEMPTS
}
