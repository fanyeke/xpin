package com.xpin.recording

class SegmentIdGenerator(
  private val deviceId: String,
  private val bootSeq: Long,
) {
  fun next(): String = ""
}
