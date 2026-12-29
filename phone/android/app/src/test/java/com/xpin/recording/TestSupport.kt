package com.xpin.recording

/** In-memory [KeyValueStore] shared by tests that need settings or stats without Android. */
internal class MapStore(initial: Map<String, String> = emptyMap()) : KeyValueStore {
  val values = initial.toMutableMap()

  override fun getString(key: String): String? = values[key]

  override fun putString(key: String, value: String) {
    values[key] = value
  }
}

internal class TestClock(var nowMs: Long) : Clock {
  override fun nowMs(): Long = nowMs

  fun advance(ms: Long) {
    nowMs += ms
  }
}
