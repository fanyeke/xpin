package com.xpin.recording

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException

/** What happened to one health report. */
sealed interface HealthPostResult {
  /** 2xx: the computer recorded the event. */
  data object Delivered : HealthPostResult

  /** 401: the stored token is no longer valid; retrying would only fail again. */
  data object Unauthorized : HealthPostResult

  /** No usable computer address configured; nothing is sent and nothing is dropped. */
  data object NotConfigured : HealthPostResult

  /** Network trouble or a 4xx/5xx: the event stays queued for the next self-check. */
  data object Failed : HealthPostResult
}

/**
 * `POST /v1/health` with the paired token. One event per request: the body is the event's own
 * `{ts, deviceId, type, ok, checks, gap?}` JSON.
 */
class HealthClient(
  private val serverUrlProvider: () -> String,
  private val tokenProvider: () -> String,
  private val client: OkHttpClient = OkHttpClient(),
) {
  fun post(event: HealthEvent): HealthPostResult {
    val base = ServerUrl.normalize(serverUrlProvider())
    if (base.isEmpty()) return HealthPostResult.NotConfigured
    val baseUrl = base.toHttpUrlOrNull() ?: return HealthPostResult.NotConfigured
    val url = baseUrl.newBuilder().addPathSegment("v1").addPathSegment("health").build()
    val request = Request.Builder()
      .url(url)
      .header("Authorization", "Bearer ${tokenProvider()}")
      .post(event.toJson().toRequestBody(JSON))
      .build()
    return try {
      client.newCall(request).execute().use { response ->
        when {
          response.code == 401 -> HealthPostResult.Unauthorized
          response.isSuccessful -> HealthPostResult.Delivered
          else -> HealthPostResult.Failed
        }
      }
    } catch (e: IOException) {
      HealthPostResult.Failed
    }
  }

  private companion object {
    val JSON = "application/json; charset=utf-8".toMediaType()
  }
}

/**
 * Drains the pending health queue through [send]. A delivered event leaves the queue; the first
 * failure (or a rejected token) stops the round and everything still queued is retried on the next
 * self-check.
 */
class HealthReporter(
  private val queue: HealthQueue,
  private val send: (HealthEvent) -> HealthPostResult,
) {
  fun flush(): Int {
    var delivered = 0
    for (event in queue.pending()) {
      when (send(event)) {
        HealthPostResult.Delivered -> {
          queue.markSent(event)
          delivered += 1
        }
        HealthPostResult.Unauthorized, HealthPostResult.NotConfigured, HealthPostResult.Failed ->
          return delivered
      }
    }
    return delivered
  }
}
