package com.xpin.recording

import android.content.Context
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

  @Synchronized
  fun init(context: Context) {
    if (current != null) return
    val app = context.applicationContext
    val store = SegmentStore(File(app.filesDir, "segments"))
    val kv = SharedPrefsKeyValueStore(app)
    val stats = RecorderStats(kv)
    val settings = RecorderSettings(kv, cipher = KeystoreCipher())
    current = RecorderStatus(
      state = RecorderState.IDLE,
      pauseReason = null,
      todayRecordedMs = stats.todayRecordedMs(System.currentTimeMillis()),
      pendingUploads = store.pendingCount(),
      uploadedCount = store.uploadedCount(),
      needsPairing = settings.serverUrl().isNotBlank() && !settings.isPaired(),
      recentGaps = GapLog(kv).recent(5),
    )
  }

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
