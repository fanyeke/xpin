package com.xpin.recording

object ServerUrl {
  /** Trims blanks and trailing slashes; a bare `host:port` gets an `http://` prefix. */
  fun normalize(raw: String): String {
    val trimmed = raw.trim().trimEnd('/')
    if (trimmed.isEmpty()) return ""
    val hasScheme = trimmed.startsWith("http://", ignoreCase = true) ||
      trimmed.startsWith("https://", ignoreCase = true)
    return if (hasScheme) trimmed else "http://$trimmed"
  }
}
