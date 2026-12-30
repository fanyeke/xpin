package com.xpin.recording

/** Small synchronous key-value seam so settings and stats stay testable without Android. */
interface KeyValueStore {
  fun getString(key: String): String?

  fun putString(key: String, value: String)
}
