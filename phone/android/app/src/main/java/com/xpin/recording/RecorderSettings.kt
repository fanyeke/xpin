package com.xpin.recording

class RecorderSettings(
  private val store: KeyValueStore,
  val defaultSegmentDurationMs: Long = 300_000L,
) {
  fun deviceId(): String = ""

  fun serverUrl(): String = ""

  fun setServerUrl(url: String) {}

  fun token(): String = ""

  fun setToken(token: String) {}

  fun nextBootSeq(): Long = 0L
}
