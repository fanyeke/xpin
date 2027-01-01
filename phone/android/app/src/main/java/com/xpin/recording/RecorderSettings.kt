package com.xpin.recording

import java.security.MessageDigest

import java.util.UUID

/**
 * Persistent recorder configuration. Values the user typed on the settings screen are kept as
 * stored; defaults only fill missing keys and never overwrite explicit input.
 *
 * The pairing token is written through [cipher] when one is available (the app passes the
 * Kotlin Keystore cipher). A token left in the clear by v0.1.1 still reads back, and a payload
 * that cannot be decrypted reads as "not paired" instead of a broken secret.
 */
class RecorderSettings(
  private val store: KeyValueStore,
  val defaultSegmentDurationMs: Long = 300_000L,
  private val cipher: SecretCipher? = null,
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

  fun token(): String {
    val stored = store.getString(KEY_TOKEN)?.takeIf { it.isNotBlank() } ?: return ""
    if (stored.startsWith(ENCRYPTED_PREFIX)) {
      val payload = stored.removePrefix(ENCRYPTED_PREFIX)
      return cipher?.decrypt(payload)?.takeIf { it.isNotBlank() } ?: return ""
    }
    return stored
  }

  fun setToken(token: String) {
    val trimmed = token.trim()
    if (trimmed.isEmpty()) {
      store.putString(KEY_TOKEN, "")
      return
    }
    if (cipher == null) {
      // No cipher configured (v0.1.1 behaviour): the token is kept as the user typed it.
      store.putString(KEY_TOKEN, trimmed)
      return
    }
    val encrypted = cipher.encrypt(trimmed)?.takeIf { it.isNotBlank() }
    if (encrypted == null) {
      // A value that cannot be encrypted stays out of storage rather than being written in the
      // clear: the phone reads back as "not paired" and asks for a new pairing (issue #11 K9).
      store.putString(KEY_TOKEN, "")
      return
    }
    store.putString(KEY_TOKEN, ENCRYPTED_PREFIX + encrypted)
  }

  /** Stores the computer address and its token together, as one pairing. */
  fun setPaired(serverUrl: String, token: String) {
    setServerUrl(serverUrl)
    setToken(token)
  }

  fun isPaired(): Boolean = token().isNotEmpty()

  /**
   * Token only for the computer it was paired with: a connection test against a different
   * address never receives the old computer's pairing token.
   */
  fun tokenFor(targetUrl: String): String =
    if (ServerUrl.normalize(targetUrl) == ServerUrl.normalize(serverUrl())) token() else ""

  /** Drops the token; the address stays so the next pairing only needs the code. */
  fun unpair() {
    setToken("")
  }

  /** VAD gating is on unless the user turned it off. */
  fun vadEnabled(): Boolean = store.getString(KEY_VAD_ENABLED) != "0"

  fun setVadEnabled(enabled: Boolean) {
    store.putString(KEY_VAD_ENABLED, if (enabled) "1" else "0")
  }

  /** How long an uploaded WAV stays on the phone before reconciliation deletes it. */
  fun cleanupAfterHours(): Int =
    store.getString(KEY_CLEANUP_HOURS)?.toIntOrNull()?.takeIf { it > 0 } ?: DEFAULT_CLEANUP_HOURS

  fun setCleanupAfterHours(hours: Int) {
    if (hours > 0) store.putString(KEY_CLEANUP_HOURS, hours.toString())
  }

  /** Theme pack id chosen on the settings screen; empty means "use the pack list default". */
  fun theme(): String = store.getString(KEY_THEME).orEmpty()

  fun setTheme(themeId: String) {
    store.putString(KEY_THEME, themeId.trim())
  }

  /**
   * Stable opaque identifier of the mailbox (computer) currently paired, bound to both the
   * normalized computer URL and the token. Empty while unpaired; switching computers or re-pairing
   * changes it. The token itself never leaves this function.
   */
  fun mailboxKey(): String {
    val currentToken = token()
    val url = ServerUrl.normalize(serverUrl())
    if (url.isEmpty() || currentToken.isEmpty()) return ""
    val digest = MessageDigest.getInstance("SHA-256")
      .digest((url + "\n" + currentToken).toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it) }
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
    const val KEY_VAD_ENABLED = "vad_enabled"
    const val KEY_CLEANUP_HOURS = "cleanup_after_hours"
    const val KEY_THEME = "theme"
    const val ENCRYPTED_PREFIX = "enc:"
    const val DEFAULT_CLEANUP_HOURS = 24
  }
}
