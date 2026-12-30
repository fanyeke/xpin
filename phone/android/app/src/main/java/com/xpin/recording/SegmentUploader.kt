package com.xpin.recording

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.File
import java.io.IOException
import java.util.TimeZone

enum class UploadOutcome {
  SUCCESS,

  /**
   * 204 with `X-Xpin-Dropped: day-deleted`: the user deleted that day on the computer, so the
   * segment was not stored. Nothing is retried and the local audio goes.
   */
  DROPPED,

  /** 5xx, other 4xx and network errors: wait for the backoff and try again. */
  RETRYABLE_FAILURE,

  /** 401: the token is stale. Stop uploading until the phone is paired again. */
  UNAUTHORIZED,

  /** 413: the computer refused the body size. Keep the segment for a human. */
  TOO_LARGE,

  /** No server address configured: nothing to do yet. */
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

/**
 * `PUT /v1/segments/{segmentId}` with the v0.1.1 metadata headers and the WAV file as body.
 * 2xx and 409 mean delivered (idempotent retry); 401 is terminal; everything else retries.
 */
class SegmentUploader(
  private val serverUrlProvider: () -> String,
  private val tokenProvider: () -> String,
  private val timeZone: TimeZone = TimeZone.getDefault(),
  private val client: OkHttpClient = OkHttpClient(),
) {
  /** True when a usable computer address is configured, i.e. an upload can reach someone. */
  fun isConfigured(): Boolean =
    ServerUrl.normalize(serverUrlProvider()).toHttpUrlOrNull() != null

  fun upload(wavFile: File, meta: UploadMeta): UploadOutcome {
    val base = ServerUrl.normalize(serverUrlProvider())
    if (base.isEmpty()) return UploadOutcome.NOT_CONFIGURED
    val baseUrl = base.toHttpUrlOrNull() ?: return UploadOutcome.NOT_CONFIGURED
    val url = baseUrl.newBuilder()
      .addPathSegment("v1")
      .addPathSegment("segments")
      .addPathSegment(meta.segmentId)
      .build()

    val builder = Request.Builder()
      .url(url)
      .put(wavFile.asRequestBody(CONTENT_TYPE.toMediaType()))
      .header("Authorization", "Bearer ${tokenProvider()}")
      .header("X-Xpin-Device-Id", meta.deviceId)
      .header("X-Xpin-Started-At", TimeFormats.iso8601(meta.startedAtMs, timeZone))
      .header("X-Xpin-Duration-Ms", meta.durationMs.toString())
      .header("X-Xpin-Format", meta.format)
      .header("X-Xpin-Sample-Rate", meta.sampleRateHz.toString())
      .header("X-Xpin-Trigger", meta.trigger)
      .header("X-Xpin-Interruption-Before", meta.interruptionBefore.wire)
    meta.prevGapMs?.let { builder.header("X-Xpin-Prev-Gap-Ms", it.toString()) }

    return try {
      client.newCall(builder.build()).execute().use { response ->
        when {
          // The day was deleted on the computer: the 204 is a drop, not a delivery. A plain 204
          // is the idempotent re-upload, so the header is what tells them apart (issue #27 O1).
          response.code == 204 && response.header(DROPPED_HEADER) == DROPPED_DAY_DELETED ->
            UploadOutcome.DROPPED
          response.isSuccessful -> UploadOutcome.SUCCESS
          response.code == 409 -> UploadOutcome.SUCCESS
          response.code == 401 -> UploadOutcome.UNAUTHORIZED
          response.code == 413 -> UploadOutcome.TOO_LARGE
          else -> UploadOutcome.RETRYABLE_FAILURE
        }
      }
    } catch (e: IOException) {
      UploadOutcome.RETRYABLE_FAILURE
    }
  }

  private companion object {
    const val CONTENT_TYPE = "audio/wav"
    const val DROPPED_HEADER = "X-Xpin-Dropped"
    const val DROPPED_DAY_DELETED = "day-deleted"
  }
}
