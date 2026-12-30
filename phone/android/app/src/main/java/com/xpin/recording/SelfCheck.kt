package com.xpin.recording

/**
 * The values a self-check judges, gathered by the Android layer and injected here so the decision
 * is testable without a device. `lastSegmentAtMs` is the newest segment write, `null` when the
 * current session has not written one yet; `lastSpeechAtMs` is the newest VAD speech trigger,
 * `null` when nothing has been said since the last start.
 */
data class SelfCheckInput(
  val nowMs: Long,
  val serviceRunning: Boolean,
  val notificationPresent: Boolean,
  val ignoringBatteryOptimizations: Boolean,
  val recording: Boolean,
  val lastSegmentAtMs: Long?,
  val batteryPct: Int?,
  val vadEnabled: Boolean,
  val lastSpeechAtMs: Long?,
  /** `ACCESS_LOCAL_NETWORK` state on Android 17+; null where the system has no such permission. */
  val localNetworkGranted: Boolean? = null,
)

/**
 * Result of one self-check. [checks] is the fact store (check name -> healthy); [failures] and [ok]
 * are derived from it so they can never disagree with the checks.
 */
data class SelfCheckResult(
  val ts: Long,
  val checks: Map<String, Boolean>,
) {
  val ok: Boolean get() = checks.isNotEmpty() && checks.values.all { it }

  /** Failing check names in the documented order. */
  val failures: List<String> get() = checks.filterValues { !it }.keys.toList()

  fun passedCount(): Int = checks.values.count { it }
}

/** The five checks of module 3.6, evaluated from facts only. */
object SelfCheck {
  const val CHECK_SERVICE = "service"
  const val CHECK_NOTIFICATION = "notification"
  const val CHECK_BATTERY_OPTIMIZATION = "battery_optimization"
  const val CHECK_RECENT_SEGMENT = "recent_segment"
  const val CHECK_BATTERY = "battery"
  const val CHECK_LOCAL_NETWORK = "local_network"

  /** A running service that has not closed a segment in this long is "断流". */
  const val SEGMENT_STALE_MS = 20 * 60 * 1000L

  /** Below this the phone may not last until the next charge. */
  const val LOW_BATTERY_PCT = 15

  val CHECK_NAMES: List<String> = listOf(
    CHECK_SERVICE,
    CHECK_NOTIFICATION,
    CHECK_BATTERY_OPTIMIZATION,
    CHECK_RECENT_SEGMENT,
    CHECK_BATTERY,
  )

  fun evaluate(input: SelfCheckInput): SelfCheckResult {
    val checks = linkedMapOf(
      CHECK_SERVICE to input.serviceRunning,
      CHECK_NOTIFICATION to input.notificationPresent,
      CHECK_BATTERY_OPTIMIZATION to input.ignoringBatteryOptimizations,
      CHECK_RECENT_SEGMENT to segmentIsFresh(input),
      CHECK_BATTERY to batteryIsHealthy(input.batteryPct),
    )
    // Only Android 17+ has a local network permission to lose, so the check only exists there.
    input.localNetworkGranted?.let { granted -> checks[CHECK_LOCAL_NETWORK] = granted }
    return SelfCheckResult(ts = input.nowMs, checks = checks)
  }

  /**
   * Only judged while recording: a paused or stopped service writes no segments by design.
   *
   * With VAD on, a quiet room is supposed to write nothing, so "no segment for twenty minutes" is
   * only a fault once the gate actually heard something inside that window (module 3.6). With VAD
   * off the recorder cuts a segment every [RecorderConfig.segmentDurationMs] regardless of speech,
   * so twenty minutes without a write stays a fault there.
   */
  private fun segmentIsFresh(input: SelfCheckInput): Boolean {
    if (!input.recording) return true
    val lastWrite = input.lastSegmentAtMs ?: return true
    if (input.nowMs - lastWrite <= SEGMENT_STALE_MS) return true
    if (!input.vadEnabled) return false
    val lastSpeech = input.lastSpeechAtMs ?: return true
    return input.nowMs - lastSpeech > SEGMENT_STALE_MS
  }

  /** An unreadable battery level is not a failure; only a low reading is. */
  private fun batteryIsHealthy(pct: Int?): Boolean = pct == null || pct >= LOW_BATTERY_PCT
}

/**
 * Keeps the last self-check plus the fifty newest ones as `ts|name=1,name=0` rows. Rows that do
 * not parse are dropped, so a corrupt store never invents a healthy check.
 */
class SelfCheckStore(
  private val store: KeyValueStore,
  private val limit: Int = 50,
) {
  fun save(result: SelfCheckResult) {
    val row = format(result)
    store.putString(KEY_LATEST, row)
    val rows = readRows()
    rows += result
    store.putString(KEY_HISTORY, rows.takeLast(limit).joinToString("\n") { format(it) })
  }

  fun latest(): SelfCheckResult? = store.getString(KEY_LATEST)?.let(::parse)

  /** Newest first. */
  fun history(): List<SelfCheckResult> = readRows().takeLast(limit).reversed()

  private fun readRows(): MutableList<SelfCheckResult> {
    val raw = store.getString(KEY_HISTORY) ?: return mutableListOf()
    val rows = mutableListOf<SelfCheckResult>()
    for (line in raw.split("\n")) {
      rows += parse(line) ?: continue
    }
    return rows
  }

  private fun format(result: SelfCheckResult): String {
    val checks = result.checks.entries.joinToString(",") { entry ->
      "${entry.key}=${if (entry.value) 1 else 0}"
    }
    return "${result.ts}|$checks"
  }

  private fun parse(line: String): SelfCheckResult? {
    val separator = line.indexOf('|')
    if (separator <= 0) return null
    val ts = line.substring(0, separator).toLongOrNull() ?: return null
    val checks = linkedMapOf<String, Boolean>()
    for (pair in line.substring(separator + 1).split(",")) {
      val parts = pair.split("=")
      if (parts.size != 2) continue
      val name = parts[0]
      val value = when (parts[1]) {
        "1" -> true
        "0" -> false
        else -> continue
      }
      if (name in SelfCheck.CHECK_NAMES) checks[name] = value
    }
    if (checks.isEmpty()) return null
    return SelfCheckResult(ts, checks)
  }

  private companion object {
    const val KEY_LATEST = "selfcheck_latest"
    const val KEY_HISTORY = "selfcheck_history"
  }
}
