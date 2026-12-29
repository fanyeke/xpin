package com.xpin.recording

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException

enum class AudioSliceOutcome {
  OK,

  /** 401: the token is stale, the inbox has to ask for a re-pair. */
  UNAUTHORIZED,

  /** 404: the computer does not have that segment's audio. */
  MISSING,

  /** Network error, 5xx or any other refusal. */
  FAILED,

  /** No computer address configured. */
  NOT_CONFIGURED,
}

/**
 * Downloads the evidence slice of `GET /v1/audio/{segmentId}` into a local file, sending the byte
 * `Range` of the evidence window plus the pairing token. Playing the local file afterwards keeps the
 * Android MediaPlayer out of the header business: it plays exactly the bytes the computer returned.
 */
class AudioSliceClient(
  private val serverUrlProvider: () -> String,
  private val tokenProvider: () -> String,
  private val httpClient: OkHttpClient = OkHttpClient(),
) {
  fun fetch(segmentId: String, offsetMs: Long, durationMs: Long, dest: File): AudioSliceOutcome {
    val base = ServerUrl.normalize(serverUrlProvider())
    if (base.isEmpty()) return AudioSliceOutcome.NOT_CONFIGURED
    val baseUrl = base.toHttpUrlOrNull() ?: return AudioSliceOutcome.NOT_CONFIGURED
    val url = baseUrl.newBuilder()
      .addPathSegment("v1")
      .addPathSegment("audio")
      .addPathSegment(segmentId)
      .build()

    val request = Request.Builder()
      .url(url)
      .header("Authorization", "Bearer ${tokenProvider()}")
      .header("Range", AudioRange.header(offsetMs, durationMs))
      .header("Accept", "audio/wav")
      .get()
      .build()

    return try {
      httpClient.newCall(request).execute().use { response ->
        when {
          response.isSuccessful -> {
            dest.parentFile?.mkdirs()
            val body = response.body ?: return AudioSliceOutcome.FAILED
            dest.outputStream().use { out -> body.byteStream().copyTo(out) }
            if (dest.length() == 0L) {
              dest.delete()
              AudioSliceOutcome.FAILED
            } else {
              AudioSliceOutcome.OK
            }
          }
          response.code == 401 -> AudioSliceOutcome.UNAUTHORIZED
          response.code == 404 -> AudioSliceOutcome.MISSING
          else -> AudioSliceOutcome.FAILED
        }
      }
    } catch (e: IOException) {
      dest.delete()
      AudioSliceOutcome.FAILED
    }
  }
}
