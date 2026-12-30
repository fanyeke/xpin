package com.xpin.recording

/** Wall clock seam. Recording logic reads time only through this. */
interface Clock {
  fun nowMs(): Long
}

object SystemWallClock : Clock {
  override fun nowMs(): Long = System.currentTimeMillis()
}
