package com.xpin.recording

import android.content.Context
import android.util.Log
import java.io.File
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Process-wide status snapshot shared by the foreground service and the RN module. Baseline counts
 * are read from disk before the service ever starts, so a cold app open already shows pending
 * uploads and today's recorded time.
 */
object RecorderRuntime {
  private val listeners = CopyOnWriteArraySet<(RecorderStatus) -> Unit>()

  @Volatile
  private var current: RecorderStatus? = null

  @Volatile
  private var serviceActive: Boolean = false

  @Synchronized
  fun init(context: Context) {
    if (current != null) return
    val app = context.applicationContext
    val store = SegmentStore(File(app.filesDir, SEGMENTS_DIR))
    val kv = SharedPrefsKeyValueStore(app)
    val stats = RecorderStats(kv)
    val settings = RecorderSettings(kv, cipher = KeystoreCipher())
    val gapLog = GapLog(kv)
    current = coldStatus(app, store, stats, settings, gapLog)
  }

  fun markServiceActive(active: Boolean) {
    serviceActive = active
  }

  fun isServiceActive(): Boolean = serviceActive

  /** Reopen/resync: rebuild from disk only when no live service owns the current snapshot. */
  @Synchronized
  fun resync(context: Context) {
    if (serviceActive) return
    val app = context.applicationContext
    val store = SegmentStore(File(app.filesDir, SEGMENTS_DIR))
    val kv = SharedPrefsKeyValueStore(app)
    val stats = RecorderStats(kv)
    val settings = RecorderSettings(kv, cipher = KeystoreCipher())
    val gapLog = GapLog(kv)
    current = coldStatus(app, store, stats, settings, gapLog)
  }

  /**
   * The counts a cold app open shows before the service runs. The queue database is the record for
   * both numbers (issue #11 K8); when it cannot be read the files on disk answer for the pending
   * count and the uploaded count stays 0 instead of guessing.
   */
  private fun coldStatus(
    app: Context,
    store: SegmentStore,
    stats: RecorderStats,
    settings: RecorderSettings,
    gapLog: GapLog,
  ): RecorderStatus {
    val now = System.currentTimeMillis()
    return try {
      val db = AndroidSqlDatabase(File(app.filesDir, QUEUE_DB))
      try {
        StatusSnapshot.build(null, stats, SegmentQueue(db), settings, gapLog, false, now)
      } finally {
        db.close()
      }
    } catch (e: Exception) {
      Log.w(TAG, "reading the queue before the service starts failed", e)
      RecorderStatus(
        state = RecorderState.IDLE,
        pauseReason = null,
        todayRecordedMs = stats.todayRecordedMs(now),
        pendingUploads = store.pendingCount(),
        uploadedCount = 0,
        needsPairing = settings.serverUrl().isNotBlank() && !settings.isPaired(),
        recentGaps = gapLog.recent(5),
      )
    }
  }

  private const val TAG = "XpinRecorder"
  private const val SEGMENTS_DIR = "segments"
  private const val QUEUE_DB = "queue.db"

  fun status(): RecorderStatus = current ?: RecorderStatus()

  fun publish(status: RecorderStatus) {
    current = status
    listeners.forEach { it(status) }
  }

  fun addListener(listener: (RecorderStatus) -> Unit) {
    listeners.add(listener)
  }

  fun removeListener(listener: (RecorderStatus) -> Unit) {
    listeners.remove(listener)
  }
}
