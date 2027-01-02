package com.xpin.recording

/** Why audio is missing between two segments. */
enum class GapReason(val wire: String) {
  PAUSE("pause"),
  CALL("call"),
  FOCUS_LOSS("focus-loss"),
  APP_KILLED("app-killed"),
  SILENT("silent"),
  SYSTEM_SILENCED("system-silenced"),
  UNKNOWN("unknown"),
  PERMISSION("permission");

  companion object {
    fun fromWire(value: String): GapReason? = entries.firstOrNull { it.wire == value }
  }
}

/** One recorded gap, matching `Gap` in docs/04 (`start`, `end`, `reason`). */
data class GapRecord(
  val startedAtMs: Long,
  val endedAtMs: Long,
  val reason: GapReason,
) {
  val durationMs: Long get() = maxOf(0L, endedAtMs - startedAtMs)
}

/**
 * Ring of the most recent gaps, persisted as `start|end|reason` lines. Rows that do not parse are
 * dropped rather than guessed, so a corrupt store never invents missing audio.
 */
class GapLog(
  private val store: KeyValueStore,
  private val limit: Int = 20,
) {
  fun add(gap: GapRecord) {
    val rows = readRows()
    rows += gap
    val kept = rows.takeLast(limit)
    store.putString(KEY, kept.joinToString("\n") { format(it) })
  }

  /** Newest first. */
  fun recent(count: Int): List<GapRecord> = readRows().takeLast(count).reversed()

  private fun readRows(): MutableList<GapRecord> {
    val raw = store.getString(KEY) ?: return mutableListOf()
    val rows = mutableListOf<GapRecord>()
    for (line in raw.split("\n")) {
      rows += parse(line) ?: continue
    }
    return rows
  }

  private fun format(gap: GapRecord): String =
    "${gap.startedAtMs}|${gap.endedAtMs}|${gap.reason.wire}"

  private fun parse(line: String): GapRecord? {
    val parts = line.split("|")
    if (parts.size != 3) return null
    val start = parts[0].toLongOrNull() ?: return null
    val end = parts[1].toLongOrNull() ?: return null
    val reason = GapReason.fromWire(parts[2]) ?: return null
    return GapRecord(start, end, reason)
  }

  private companion object {
    const val KEY = "gap_log"
  }
}

/**
 * Detects a session that died without `stop()`. [beginSession] and [markAlive] refresh a heartbeat;
 * when a later [beginSession] still finds the heartbeat set, the time between it and now is
 * reported as an `app-killed` gap. A clean [endSession] clears the heartbeat first.
 */
class SessionWatch(private val store: KeyValueStore) {
  fun beginSession(nowMs: Long): GapRecord? {
    val aliveAt = store.getString(KEY_ALIVE_MS)?.toLongOrNull()
    val wasOpen = store.getString(KEY_OPEN) == "1"
    val previousEnd = if (wasOpen) aliveAt else null
    store.putString(KEY_OPEN, "1")
    store.putString(KEY_ALIVE_MS, nowMs.toString())
    return previousEnd?.let { GapRecord(it, nowMs, GapReason.APP_KILLED) }
  }

  fun markAlive(nowMs: Long) {
    store.putString(KEY_OPEN, "1")
    store.putString(KEY_ALIVE_MS, nowMs.toString())
  }

  fun endSession() {
    store.putString(KEY_OPEN, "0")
    store.putString(KEY_ALIVE_MS, "")
  }

  private companion object {
    const val KEY_ALIVE_MS = "session_alive_ms"
    const val KEY_OPEN = "session_open"
  }
}
