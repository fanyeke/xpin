package com.xpin.recording

import java.io.File

enum class RecorderState { IDLE, RECORDING, PAUSED, STOPPED }

/** Wire values for `X-Xpin-Interruption-Before`. */
enum class InterruptionBefore(val wire: String) {
  NONE("none"),
  CALL("call"),
  FOCUS_LOSS("focus-loss"),
  PAUSE("pause");

  companion object {
    fun fromWire(value: String): InterruptionBefore =
      entries.firstOrNull { it.wire == value }
        ?: throw IllegalArgumentException("unknown interruption-before: $value")
  }
}

/** One closed or in-progress segment. [durationMs] is audio length, not wall time. */
data class SegmentInfo(
  val segmentId: String,
  val startedAtMs: Long,
  val durationMs: Long,
  val prevGapMs: Long?,
  val interruptionBefore: InterruptionBefore,
)

/** Snapshot shared with the notification and the React Native layer. */
data class RecorderStatus(
  val state: RecorderState = RecorderState.IDLE,
  val pauseReason: InterruptionBefore? = null,
  val todayRecordedMs: Long = 0L,
  val pendingUploads: Int = 0,
  val uploadedCount: Int = 0,
  /** The computer rejected the token (or none is stored): the phone has to pair again. */
  val needsPairing: Boolean = false,
  /** Newest first, at most five: pause, call, focus-loss, app-killed and silent gaps. */
  val recentGaps: List<GapRecord> = emptyList(),
)

/** A segment still waiting for upload, as read back from disk. */
data class StoredSegment(
  val info: SegmentInfo,
  val deviceId: String,
  val wavFile: File,
)
