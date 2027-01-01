package com.xpin.recording

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.content.Intent
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.util.Log
import com.xpin.R
import java.io.File
import java.util.concurrent.Executors

/**
 * One background thread for keep-alive network work. Reporting a killed session must never block
 * the recorder's upload thread or the main thread, so everything that talks to `POST /v1/health`
 * outside WorkManager/RN hops onto this queue.
 */
object KeepAliveExecutor {
  private val executor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "xpin-keepalive")
  }

  fun execute(task: () -> Unit) {
    executor.execute {
      try {
        task()
      } catch (e: Exception) {
        Log.w("XpinRecorder", "keep-alive task failed", e)
      }
    }
  }
}

/**
 * Android side of module 3.6: turns the device's real state into a [SelfCheckInput], stores the
 * result, records a health event, flushes the pending reports and warns the user when a check
 * fails. The decisions themselves live in the pure Kotlin [SelfCheck] and [HealthEvent] types.
 */
class KeepAliveCenter(context: Context) {
  private val app = context.applicationContext
  private val kv: KeyValueStore = SharedPrefsKeyValueStore(app)
  private val settings = RecorderSettings(kv, cipher = KeystoreCipher())
  private val queue = HealthQueue(kv)
  private val events = HealthEventLog(kv)
  private val checks = SelfCheckStore(kv)
  private val client = HealthClient({ settings.serverUrl() }, { settings.token() })
  private val reporter = HealthReporter(queue) { client.post(it) }

  init {
    RecorderRuntime.init(app)
  }

  /** Runs the five checks, stores them, reports them and flips the low priority warning. */
  fun runSelfCheck(nowMs: Long = System.currentTimeMillis()): SelfCheckResult {
    val result = SelfCheck.evaluate(gather(nowMs))
    checks.save(result)
    publish(HealthEvent.selfCheck(result, settings.deviceId()))
    flush()
    if (result.ok) {
      SelfCheckNotifier.clearFailure(app)
    } else {
      SelfCheckNotifier.notifyFailure(app, result)
    }
    return result
  }

  /** A session that died without `stop()` is reported once, on the next service start. */
  fun recordKilled(gap: GapRecord, nowMs: Long = System.currentTimeMillis()) {
    publish(HealthEvent.killed(gap, settings.deviceId(), nowMs))
    flush()
  }

  /** Audio missing because the capture thread died (docs/04 3.5): one `gap` event per gap. */
  fun recordGap(gap: GapRecord, nowMs: Long = System.currentTimeMillis()) {
    publish(HealthEvent.gap(gap, settings.deviceId(), nowMs))
    flush()
  }

  fun recordBooted(nowMs: Long = System.currentTimeMillis()) {
    publish(HealthEvent.booted(settings.deviceId(), nowMs))
    flush()
  }

  fun flush(): Int = try {
    reporter.flush()
  } catch (e: Exception) {
    Log.w(TAG, "flushing health reports failed", e)
    0
  }

  fun latestCheck(): SelfCheckResult? = checks.latest()

  fun history(): List<SelfCheckResult> = checks.history()

  fun recentEvents(count: Int): List<HealthEvent> = events.recent(count)

  fun pendingReports(): Int = queue.size()

  private fun publish(event: HealthEvent) {
    events.add(event)
    queue.enqueue(event)
  }

  private fun gather(nowMs: Long): SelfCheckInput {
    val state = RecorderRuntime.status().state
    return SelfCheckInput(
      nowMs = nowMs,
      serviceRunning = state == RecorderState.RECORDING || state == RecorderState.PAUSED,
      notificationPresent = notificationPresent(),
      ignoringBatteryOptimizations = ignoringBatteryOptimizations(),
      recording = state == RecorderState.RECORDING,
      lastSegmentAtMs = lastSegmentAtMs(),
      batteryPct = batteryPct(),
      vadEnabled = settings.vadEnabled(),
      lastSpeechAtMs = RecorderStats(kv).lastSpeechAtMs(),
      localNetworkGranted = localNetworkGranted(),
    )
  }

  /** The ongoing notification actually sits in the shade, which also needs notifications on. */
  private fun notificationPresent(): Boolean {
    val manager =
      app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
    if (!manager.areNotificationsEnabled()) return false
    val active = manager.activeNotifications ?: return false
    return active.any { it.id == RecorderService.NOTIFICATION_ID }
  }

  /** Android 17+ blocks LAN access without this permission; below 37 there is nothing to check. */
  private fun localNetworkGranted(): Boolean? {
    val sdkInt = Build.VERSION.SDK_INT
    if (!LocalNetwork.required(sdkInt)) return null
    return LocalNetwork.granted(sdkInt) { permission ->
      app.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    }
  }

  private fun ignoringBatteryOptimizations(): Boolean {
    val manager = app.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return manager.isIgnoringBatteryOptimizations(app.packageName)
  }

  /** The newest closed segment on disk; null when this install has not written one yet. */
  private fun lastSegmentAtMs(): Long? {
    val dir = File(app.filesDir, SEGMENTS_DIR)
    val wavs = dir.listFiles { file -> file.isFile && file.name.endsWith(".wav") }
      ?: return null
    return wavs.maxOfOrNull { it.lastModified() }
  }

  private fun batteryPct(): Int? {
    val manager = app.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager ?: return null
    val pct = manager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    return if (pct in 0..100) pct else null
  }

  private companion object {
    const val TAG = "XpinRecorder"
    const val SEGMENTS_DIR = "segments"
  }
}

/**
 * Low priority notifications for the keep-alive checks and the post-boot prompt. One channel
 * (`xpin_alerts`), separate from the ongoing recording notification.
 */
object SelfCheckNotifier {
  const val CHANNEL_ID = "xpin_alerts"
  const val FAILURE_NOTIFICATION_ID = 3302
  const val BOOT_NOTIFICATION_ID = 3303

  private const val TAG = "XpinRecorder"

  fun notifyFailure(context: Context, result: SelfCheckResult) {
    val text = "自查发现问题：${result.passedCount()}/${result.checks.size} 正常：" +
      result.failures.joinToString("；") { failureLabel(it) }
    post(context, FAILURE_NOTIFICATION_ID, NotificationBrand.NAME, text)
  }

  fun clearFailure(context: Context) {
    val manager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    try {
      manager.cancel(FAILURE_NOTIFICATION_ID)
    } catch (e: Exception) {
      Log.w(TAG, "clearing the self-check notification failed", e)
    }
  }

  /** The only thing a reboot may do: ask the user to open the app and tap start. */
  fun notifyBootPrompt(context: Context) {
    post(
      context,
      BOOT_NOTIFICATION_ID,
      NotificationBrand.NAME,
      "${BootPrompt.TITLE}：${BootPrompt.TEXT}",
    )
  }

  fun failureLabel(check: String): String = when (check) {
    SelfCheck.CHECK_SERVICE -> "前台服务没在运行"
    SelfCheck.CHECK_NOTIFICATION -> "常驻通知不在通知栏"
    SelfCheck.CHECK_BATTERY_OPTIMIZATION -> "未加入电池优化白名单"
    SelfCheck.CHECK_RECENT_SEGMENT -> "20 分钟没有写新分段"
    SelfCheck.CHECK_BATTERY -> "电量低于 ${SelfCheck.LOW_BATTERY_PCT}%"
    SelfCheck.CHECK_LOCAL_NETWORK -> "未允许本地网络，连不上家里电脑"
    else -> check
  }

  private fun post(context: Context, id: Int, title: String, text: String) {
    val manager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    ensureChannel(manager)
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(context, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context)
    }
    val open = PendingIntent.getActivity(
      context,
      id,
      context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent(),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    builder
      .setSmallIcon(R.drawable.ic_neko_notification)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(Notification.BigTextStyle().bigText(text))
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setContentIntent(open)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
    if (Build.VERSION.SDK_INT < 26) {
      @Suppress("DEPRECATION")
      builder.setPriority(Notification.PRIORITY_LOW)
    }
    try {
      manager.notify(id, builder.build())
    } catch (e: Exception) {
      Log.w(TAG, "posting notification $id failed", e)
    }
  }

  private fun ensureChannel(manager: NotificationManager) {
    if (Build.VERSION.SDK_INT < 26) return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "${NotificationBrand.NAME} 提醒",
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "自查发现问题、重启后提醒开始录音"
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }
}
