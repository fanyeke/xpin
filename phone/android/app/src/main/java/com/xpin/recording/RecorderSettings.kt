package com.xpin.recording

import java.util.UUID

/**
 * Persistent recorder configuration. Values the user typed on the settings screen are kept as
 * stored; defaults only fill missing keys and never overwrite explicit input.
 */
class RecorderSettings(
  private val store: KeyValueStore,
  val defaultSegmentDurationMs: Long = 300_000L,
) {
  fun deviceId(): String {
    store.getString(KEY_DEVICE_ID)?.takeIf { it.isNotBlank() }?.let { return it }
    val generated = UUID.randomUUID().toString()
    store.putString(KEY_DEVICE_ID, generated)
    return generated
  }

  fun serverUrl(): String = store.getString(KEY_SERVER_URL).orEmpty()

  fun setServerUrl(url: String) {
    store.putString(KEY_SERVER_URL, url.trim())
  }

  fun token(): String = store.getString(KEY_TOKEN).orEmpty()

  fun setToken(token: String) {
    store.putString(KEY_TOKEN, token.trim())
  }

  fun nextBootSeq(): Long {
    val next = (store.getString(KEY_BOOT_SEQ)?.toLongOrNull() ?: 0L) + 1L
    store.putString(KEY_BOOT_SEQ, next.toString())
    return next
  }

  private companion object {
    const val KEY_DEVICE_ID = "device_id"
    const val KEY_SERVER_URL = "server_url"
    const val KEY_TOKEN = "token"
    const val KEY_BOOT_SEQ = "boot_seq"
  }
}
