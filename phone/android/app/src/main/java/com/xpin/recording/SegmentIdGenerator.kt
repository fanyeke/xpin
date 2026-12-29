package com.xpin.recording

/**
 * Produces `<deviceId>-<bootSeq>-<seq>` ids. [bootSeq] is allocated once per service start from
 * [RecorderSettings.nextBootSeq], so ids stay unique across restarts without a database.
 */
class SegmentIdGenerator(
  private val deviceId: String,
  private val bootSeq: Long,
) {
  private var seq: Long = 0L

  @Synchronized
  fun next(): String {
    seq += 1
    return "$deviceId-$bootSeq-$seq"
  }
}
