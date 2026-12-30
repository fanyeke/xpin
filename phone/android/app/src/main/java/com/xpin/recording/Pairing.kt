package com.xpin.recording

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

/** The 6 digit one-shot code the computer shows on its `/pair` page. */
object PairingCode {
  const val LENGTH = 6

  /** Returns the trimmed code, or null when the input cannot be a pairing code. */
  fun normalize(raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.length != LENGTH) return null
    if (!trimmed.all { it in '0'..'9' }) return null
    return trimmed
  }
}

sealed interface PairingResult {
  /** The computer accepted the code; [token] goes into the encrypted store. */
  data class Paired(val token: String, val serverVersion: String) : PairingResult

  /** The code was wrong, already used or older than five minutes. */
  data object InvalidCode : PairingResult

  /** 5xx or a body without a token: the computer did not actually pair. */
  data object ServerError : PairingResult

  /** The address did not answer at all. */
  data object Unreachable : PairingResult

  /** No usable computer address configured yet. */
  data object NotConfigured : PairingResult
}

/**
 * `POST /v1/pair {code}` against the computer. A token is only ever taken from a 2xx response
 * that carries one; anything else leaves the phone unpaired.
 */
class PairingClient(
  private val serverUrlProvider: () -> String,
  private val client: OkHttpClient = OkHttpClient(),
) {
  fun pair(rawCode: String): PairingResult {
    val code = PairingCode.normalize(rawCode) ?: return PairingResult.InvalidCode
    val base = ServerUrl.normalize(serverUrlProvider())
    if (base.isEmpty()) return PairingResult.NotConfigured
    val baseUrl = base.toHttpUrlOrNull() ?: return PairingResult.NotConfigured
    val url = baseUrl.newBuilder().addPathSegment("v1").addPathSegment("pair").build()
    val body = JSONObject().put("code", code).toString().toRequestBody(JSON)
    val request = Request.Builder().url(url).post(body).build()
    return try {
      client.newCall(request).execute().use { response ->
        when {
          response.isSuccessful -> parsePaired(response.body?.string().orEmpty())
          response.code == 401 -> PairingResult.InvalidCode
          else -> PairingResult.ServerError
        }
      }
    } catch (e: IOException) {
      PairingResult.Unreachable
    }
  }

  private fun parsePaired(body: String): PairingResult = try {
    val json = JSONObject(body)
    val token = json.optString("token")
    val version = json.optString("serverVersion")
    if (token.isBlank()) PairingResult.ServerError else PairingResult.Paired(token, version)
  } catch (e: Exception) {
    PairingResult.ServerError
  }

  private companion object {
    val JSON = "application/json; charset=utf-8".toMediaType()
  }
}

/** Result of asking the computer which segments of a day it already has. */
sealed interface StatusResult {
  data class Loaded(
    val day: String,
    val received: Int,
    val transcribed: Int,
    val segmentIds: List<String>,
    /** When the user deleted this day on the computer, in epoch milliseconds; null otherwise. */
    val deletedAt: Long? = null,
  ) : StatusResult

  /** 401: the stored token is no longer valid, the phone has to pair again. */
  data object Unauthorized : StatusResult

  data object Unreachable : StatusResult

  data object NotConfigured : StatusResult

  data object BadResponse : StatusResult
}

/**
 * `GET /v1/status?day=YYYY-MM-DD` with the paired token: what the computer received and
 * transcribed for that day. Used by reconciliation to find segments it never got.
 */
class StatusClient(
  private val serverUrlProvider: () -> String,
  private val tokenProvider: () -> String,
  private val client: OkHttpClient = OkHttpClient(),
) {
  fun fetch(day: String): StatusResult {
    val base = ServerUrl.normalize(serverUrlProvider())
    if (base.isEmpty()) return StatusResult.NotConfigured
    val baseUrl = base.toHttpUrlOrNull() ?: return StatusResult.NotConfigured
    val url = baseUrl.newBuilder()
      .addPathSegment("v1")
      .addPathSegment("status")
      .addQueryParameter("day", day)
      .build()
    val request = Request.Builder()
      .url(url)
      .header("Authorization", "Bearer ${tokenProvider()}")
      .get()
      .build()
    return try {
      client.newCall(request).execute().use { response ->
        when {
          response.code == 401 -> StatusResult.Unauthorized
          response.isSuccessful -> parse(response.body?.string().orEmpty())
          else -> StatusResult.Unreachable
        }
      }
    } catch (e: IOException) {
      StatusResult.Unreachable
    }
  }

  /**
   * `deletedAt` is the moment the user deleted that day on the computer. Absent, null or unreadable
   * all read as "not deleted": a value we cannot parse must never drop audio (G.3).
   */
  private fun deletedAtMs(json: JSONObject): Long? {
    if (!json.has("deletedAt") || json.isNull("deletedAt")) return null
    val value = json.optLong("deletedAt", 0L)
    return value.takeIf { it > 0L }
  }

  private fun parse(body: String): StatusResult = try {
    val json = JSONObject(body)
    val day = json.optString("day")
    val ids = mutableListOf<String>()
    val array = json.optJSONArray("segmentIds")
    if (array != null) {
      for (i in 0 until array.length()) ids += array.getString(i)
    }
    if (day.isBlank()) {
      StatusResult.BadResponse
    } else {
      StatusResult.Loaded(
        day = day,
        received = json.optInt("received", ids.size),
        transcribed = json.optInt("transcribed", 0),
        segmentIds = ids,
        deletedAt = deletedAtMs(json),
      )
    }
  } catch (e: Exception) {
    StatusResult.BadResponse
  }
}
