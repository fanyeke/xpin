package com.xpin.recording

import java.io.File
import java.util.TimeZone

enum class UploadOutcome {
  SUCCESS,
  RETRYABLE_FAILURE,
  TERMINAL_FAILURE,
  NOT_CONFIGURED,
}

data class UploadMeta(
  val deviceId: String,
  val segmentId: String,
  val startedAtMs: Long,
  val durationMs: Long,
  val prevGapMs: Long?,
  val interruptionBefore: InterruptionBefore,
  val sampleRateHz: Int = 16_000,
  val format: String = "wav",
  val trigger: String = "continuous",
)

class SegmentUploader(
  private val serverUrlProvider: () -> String,
  private val tokenProvider: () -> String,
  private val timeZone: TimeZone = TimeZone.getDefault(),
) {
  fun upload(wavFile: File, meta: UploadMeta): UploadOutcome = UploadOutcome.RETRYABLE_FAILURE
}
