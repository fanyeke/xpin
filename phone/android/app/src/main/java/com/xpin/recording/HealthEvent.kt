package com.xpin.recording

import org.json.JSONObject

/** What kind of health report this is; the wire value is what `POST /v1/health` expects. */
enum class HealthEventType(val wire: String) {
  SELFCHECK("selfcheck"),
  KILLED("killed"),
  BOOTED("booted"),
  GAP("gap");

  companion object {
    fun fromWire(value: String): HealthEventType? = entries.firstOrNull { it.wire == value }
  }
}

/** The gap inside a health event, matching the `Gap` shape used everywhere else. */
data class HealthGap(
  val startedAtMs: Long,
  val endedAtMs: Long,
  val reason: String,
)

/** One `POST /v1/health` body: `{ts, deviceId, type, ok, checks, gap?}`. */
data class HealthEvent(
  val ts: Long,
  val deviceId: String,
  val type: HealthEventType,
  val ok: Boolean,
  val checks: Map<String, Boolean> = emptyMap(),
  val gap: HealthGap? = null,
) {
  fun toJson(): String {
    val checksJson = JSONObject()
    for ((name, passed) in checks) checksJson.put(name, passed)
    val json = JSONObject()
      .put("ts", ts)
      .put("deviceId", deviceId)
      .put("type", type.wire)
      .put("ok", ok)
      .put("checks", checksJson)
    gap?.let { gap ->
      json.put(
        "gap",
        JSONObject()
          .put("startedAtMs", gap.startedAtMs)
          .put("endedAtMs", gap.endedAtMs)
          .put("reason", gap.reason),
      )
    }
    return json.toString()
  }

  companion object {
    fun selfCheck(result: SelfCheckResult, deviceId: String): HealthEvent = HealthEvent(
      ts = result.ts,
      deviceId = deviceId,
      type = HealthEventType.SELFCHECK,
      ok = result.ok,
      checks = result.checks,
    )

    /** A session that ended without `stop()` is reported the next time the service starts. */
    fun killed(gap: GapRecord, deviceId: String, ts: Long): HealthEvent = HealthEvent(
      ts = ts,
      deviceId = deviceId,
      type = HealthEventType.KILLED,
      ok = false,
      gap = HealthGap(gap.startedAtMs, gap.endedAtMs, gap.reason.wire),
    )

    /** Audio that stopped without a manual pause (docs/04 3.5: an `AudioRecord` error). */
    fun gap(gap: GapRecord, deviceId: String, ts: Long): HealthEvent = HealthEvent(
      ts = ts,
      deviceId = deviceId,
      type = HealthEventType.GAP,
      ok = false,
      gap = HealthGap(gap.startedAtMs, gap.endedAtMs, gap.reason.wire),
    )

    fun booted(deviceId: String, ts: Long): HealthEvent = HealthEvent(
      ts = ts,
      deviceId = deviceId,
      type = HealthEventType.BOOTED,
      ok = true,
    )

    fun fromJson(text: String): HealthEvent? = try {
      val json = JSONObject(text)
      val type = HealthEventType.fromWire(json.optString("type")) ?: return null
      val checksJson = json.optJSONObject("checks")
      val checks = linkedMapOf<String, Boolean>()
      if (checksJson != null) {
        for (name in checksJson.keys()) checks[name] = checksJson.optBoolean(name, false)
      }
      val gapJson = json.optJSONObject("gap")
      HealthEvent(
        ts = json.getLong("ts"),
        deviceId = json.getString("deviceId"),
        type = type,
        ok = json.optBoolean("ok", false),
        checks = checks,
        gap = gapJson?.let {
          HealthGap(
            startedAtMs = it.getLong("startedAtMs"),
            endedAtMs = it.getLong("endedAtMs"),
            reason = it.getString("reason"),
          )
        },
      )
    } catch (e: Exception) {
      null
    }
  }
}

/**
 * The newest events whether or not they were delivered, so the status screen can show what
 * happened lately even after the computer took them.
 */
class HealthEventLog(
  private val store: KeyValueStore,
  private val limit: Int = DEFAULT_LIMIT,
) {
  fun add(event: HealthEvent) {
    val rows = read().toMutableList()
    rows -= event
    rows += event
    store.putString(KEY, rows.takeLast(limit).joinToString("\n") { it.toJson() })
  }

  /** Newest first. */
  fun recent(count: Int): List<HealthEvent> =
    read().takeLast(limit).takeLast(count.coerceAtLeast(0)).reversed()

  private fun read(): List<HealthEvent> {
    val raw = store.getString(KEY) ?: return emptyList()
    val rows = mutableListOf<HealthEvent>()
    for (line in raw.split("\n")) {
      if (line.isBlank()) continue
      rows += HealthEvent.fromJson(line) ?: continue
    }
    return rows
  }

  companion object {
    const val DEFAULT_LIMIT = 10
    private const val KEY = "health_log"
  }
}

/**
 * Pending health reports, oldest first, at most [limit]. A failed send keeps the event here so the
 * next self-check retries it; only the newest [limit] survive a long offline stretch.
 */
class HealthQueue(
  private val store: KeyValueStore,
  private val limit: Int = DEFAULT_LIMIT,
) {
  fun enqueue(event: HealthEvent) {
    val rows = read().toMutableList()
    rows += event
    write(rows.takeLast(limit))
  }

  /** Oldest first: the order the computer should see them in. */
  fun pending(): List<HealthEvent> = read()

  fun markSent(event: HealthEvent) {
    val rows = read().toMutableList()
    rows.remove(event)
    write(rows)
  }

  fun clear() {
    write(emptyList())
  }

  fun size(): Int = read().size

  private fun read(): List<HealthEvent> {
    val raw = store.getString(KEY) ?: return emptyList()
    val rows = mutableListOf<HealthEvent>()
    for (line in raw.split("\n")) {
      if (line.isBlank()) continue
      rows += HealthEvent.fromJson(line) ?: continue
    }
    return rows.takeLast(limit)
  }

  private fun write(rows: List<HealthEvent>) {
    store.putString(KEY, rows.joinToString("\n") { it.toJson() })
  }

  companion object {
    const val DEFAULT_LIMIT = 20
    private const val KEY = "health_queue"
  }
}
