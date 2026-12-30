package com.xpin.recording

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import java.io.File
import java.util.concurrent.Executors

/**
 * Thin React Native adapter: exposes status, controls, permissions and settings. All recording,
 * chunking, file writing and uploading lives in [RecorderService] and the pure recording classes.
 */
@ReactModule(name = NativeXpinRecordingSpec.NAME)
class XpinRecordingModule(
  private val reactContext: ReactApplicationContext,
) : NativeXpinRecordingSpec(reactContext) {

  companion object {
    const val NAME = "XpinRecording"
    const val STATUS_EVENT = "XpinRecorderStatus"
    const val AUDIO_EVENT = "XpinAudioState"
    private const val REQUEST_CODE_PERMISSIONS = 4401
    private const val TAG = "XpinRecorder"
    private const val EVENT_PREVIEW_COUNT = 5
  }

  private val settings =
    RecorderSettings(SharedPrefsKeyValueStore(reactContext), cipher = KeystoreCipher())
  private val guideStore = GuideStore(SharedPrefsKeyValueStore(reactContext))
  private val keepAlive = KeepAliveCenter(reactContext)
  private val mainHandler = Handler(Looper.getMainLooper())
  private val ioExecutor = Executors.newSingleThreadExecutor()
  private var pendingPermissionPromise: Promise? = null
  private var playingSegmentId: String = ""

  private val audioPlayer = AudioPlayer { state -> emitAudioState(state) }

  private val statusListener: (RecorderStatus) -> Unit = { status ->
    emitStatus(status)
  }

  private val permissionListener = PermissionListener { requestCode, _, grantResults ->
    if (requestCode == REQUEST_CODE_PERMISSIONS) {
      val promise = pendingPermissionPromise
      pendingPermissionPromise = null
      val granted =
        grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
      promise?.resolve(granted)
      true
    } else {
      false
    }
  }

  init {
    RecorderRuntime.init(reactContext)
    RecorderRuntime.addListener(statusListener)
  }

  override fun invalidate() {
    RecorderRuntime.removeListener(statusListener)
    audioPlayer.stop()
    ioExecutor.shutdownNow()
    super.invalidate()
  }

  override fun getStatus(promise: Promise) {
    promise.resolve(statusMap(RecorderRuntime.status()))
  }

  override fun getPermissions(promise: Promise) {
    val sdkInt = Build.VERSION.SDK_INT
    val microphone = hasPermission(Manifest.permission.RECORD_AUDIO)
    val notifications =
      if (sdkInt >= 33) hasPermission(Manifest.permission.POST_NOTIFICATIONS) else true
    val powerManager = reactContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val batteryIgnored =
      powerManager?.isIgnoringBatteryOptimizations(reactContext.packageName) ?: false
    val localNetwork = LocalNetwork.granted(sdkInt) { permission -> hasPermission(permission) }
    val map = Arguments.createMap().apply {
      putBoolean("microphone", microphone)
      putBoolean("notifications", notifications)
      putBoolean("localNetwork", localNetwork)
      putBoolean("batteryOptimizationIgnored", batteryIgnored)
      putInt("sdkInt", sdkInt)
    }
    promise.resolve(map)
  }

  override fun requestMicPermission(promise: Promise) {
    requestPermission(Manifest.permission.RECORD_AUDIO, promise)
  }

  override fun requestNotificationPermission(promise: Promise) {
    if (Build.VERSION.SDK_INT < 33) {
      promise.resolve(true)
      return
    }
    requestPermission(Manifest.permission.POST_NOTIFICATIONS, promise)
  }

  override fun openBatteryOptimizationSettings(promise: Promise) {
    try {
      val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      val activity = reactContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_BATTERY_SETTINGS", e)
    }
  }

  override fun getSettings(promise: Promise) {
    val map = Arguments.createMap().apply {
      putString("serverUrl", settings.serverUrl())
      putString("token", settings.token())
      putString("deviceId", settings.deviceId())
      putBoolean("vadEnabled", settings.vadEnabled())
      putInt("cleanupAfterHours", settings.cleanupAfterHours())
      putBoolean("paired", settings.isPaired())
      putString("theme", settings.theme())
    }
    promise.resolve(map)
  }

  override fun saveSettings(serverUrl: String, token: String, promise: Promise) {
    settings.setServerUrl(serverUrl)
    settings.setToken(token)
    notifyServiceConfigChanged()
    promise.resolve(null)
  }

  /** `POST /v1/pair` with the 6 digit code shown on the computer; stores the token on success. */
  override fun pair(code: String, promise: Promise) {
    ioExecutor.execute {
      val result = PairingClient({ settings.serverUrl() }).pair(code)
      val payload = when (result) {
        is PairingResult.Paired -> {
          settings.setPaired(settings.serverUrl(), result.token)
          notifyServiceConfigChanged()
          pairPayload(true, result.serverVersion, "已配对：电脑端 ${result.serverVersion}")
        }
        PairingResult.InvalidCode ->
          pairPayload(false, "", "配对码不对或已过期，电脑端 /pair 页可重新生成")
        PairingResult.ServerError ->
          pairPayload(false, "", "电脑端没有返回 token，检查电脑端版本是否支持配对")
        PairingResult.Unreachable -> pairPayload(false, "", "连接不上电脑，检查地址和局域网")
        PairingResult.NotConfigured -> pairPayload(false, "", "还没有填电脑地址")
      }
      promise.resolve(payload)
    }
  }

  override fun unpair(promise: Promise) {
    settings.unpair()
    notifyServiceConfigChanged()
    promise.resolve(null)
  }

  /** Asks the computer at [serverUrl] whether it answers; never stores anything. */
  override fun testConnection(serverUrl: String, promise: Promise) {
    ioExecutor.execute {
      val day = TimeFormats.dayKey(System.currentTimeMillis())
      val client = StatusClient({ serverUrl }, { settings.token() })
      val payload = when (client.fetch(day)) {
        is StatusResult.Loaded -> pairPayload(true, "", "已连通，电脑端有这台手机的分段")
        StatusResult.Unauthorized -> pairPayload(true, "", "已连到电脑，但还没有配对（token 无效）")
        StatusResult.Unreachable -> pairPayload(false, "", "连接不上这个地址")
        StatusResult.NotConfigured -> pairPayload(false, "", "地址不合法")
        StatusResult.BadResponse -> pairPayload(false, "", "电脑端回的内容不对，确认地址")
      }
      promise.resolve(payload)
    }
  }

  override fun setVadEnabled(enabled: Boolean, promise: Promise) {
    settings.setVadEnabled(enabled)
    val state = RecorderRuntime.status().state
    if (state == RecorderState.RECORDING || state == RecorderState.PAUSED) {
      sendServiceAction(RecorderService.ACTION_CONFIG_CHANGED)
    }
    promise.resolve(null)
  }

  override fun setTheme(theme: String, promise: Promise) {
    settings.setTheme(theme)
    promise.resolve(null)
  }

  /**
   * Downloads the evidence slice of `GET /v1/audio/{segmentId}` (Range + bearer token) and plays
   * the local copy; the slice length comes from the evidence window, not from the whole segment.
   */
  override fun playEvidence(
    serverUrl: String,
    token: String,
    segmentId: String,
    offsetMs: Double,
    durationMs: Double,
    promise: Promise,
  ) {
    val dest = File(reactContext.cacheDir, "xpin-audio/${safeName(segmentId)}.wav")
    ioExecutor.execute {
      val client = AudioSliceClient({ serverUrl }, { token })
      when (client.fetch(segmentId, offsetMs.toLong(), durationMs.toLong(), dest)) {
        AudioSliceOutcome.OK -> mainHandler.post {
          playingSegmentId = segmentId
          audioPlayer.play(dest)
          promise.resolve(null)
        }
        AudioSliceOutcome.UNAUTHORIZED -> promise.reject("E_UNAUTHORIZED", "需要重新配对")
        AudioSliceOutcome.MISSING -> promise.reject("E_MISSING", "电脑端没有这段音频")
        AudioSliceOutcome.NOT_CONFIGURED -> promise.reject("E_NOT_CONFIGURED", "还没配置电脑地址")
        AudioSliceOutcome.FAILED -> promise.reject("E_AUDIO", "这段音频拉不下来")
      }
    }
  }

  override fun stopAudio(promise: Promise) {
    mainHandler.post {
      audioPlayer.stop()
      playingSegmentId = ""
      promise.resolve(null)
    }
  }

  private fun safeName(segmentId: String): String =
    segmentId.replace(Regex("[^A-Za-z0-9._-]"), "_").take(64)

  private fun emitAudioState(state: AudioPlaybackState) {
    mainHandler.post {
      if (!reactContext.hasActiveReactInstance()) return@post
      val payload = Arguments.createMap().apply {
        putString("state", state.wire)
        putString("segmentId", playingSegmentId)
        putString("message", if (state == AudioPlaybackState.ERROR) "这段音频播不出来" else "")
      }
      try {
        reactContext.emitDeviceEvent(AUDIO_EVENT, payload)
      } catch (e: Exception) {
        Log.w(TAG, "emit audio event failed", e)
      }
    }
  }

  private fun pairPayload(ok: Boolean, serverVersion: String, message: String) =
    Arguments.createMap().apply {
      putBoolean("ok", ok)
      putString("serverVersion", serverVersion)
      putString("message", message)
    }

  private fun notifyServiceConfigChanged() {
    val state = RecorderRuntime.status().state
    if (state == RecorderState.RECORDING || state == RecorderState.PAUSED) {
      sendServiceAction(RecorderService.ACTION_CONFIG_CHANGED)
    }
  }

  override fun start(promise: Promise) {
    if (reactContext.currentActivity == null) {
      promise.reject("E_BACKGROUND", "start must be called from a visible activity")
      return
    }
    if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
      promise.reject("E_PERMISSION", "microphone permission required")
      return
    }
    try {
      val intent = Intent(reactContext, RecorderService::class.java)
        .setAction(RecorderService.ACTION_START)
      if (Build.VERSION.SDK_INT >= 26) {
        reactContext.startForegroundService(intent)
      } else {
        reactContext.startService(intent)
      }
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("E_START_SERVICE", e)
    }
  }

  override fun pause(promise: Promise) {
    sendControl(
      RecorderService.ACTION_PAUSE,
      setOf(RecorderState.RECORDING),
      promise,
    )
  }

  override fun resume(promise: Promise) {
    sendControl(
      RecorderService.ACTION_RESUME,
      setOf(RecorderState.PAUSED),
      promise,
    )
  }

  override fun stop(promise: Promise) {
    sendControl(
      RecorderService.ACTION_STOP,
      setOf(RecorderState.RECORDING, RecorderState.PAUSED),
      promise,
    )
  }

  /**
   * Starts the service in maintenance mode: upload the queue and reconcile today and yesterday,
   * without capturing audio (issue #27 N2). Android 12+ only allows a service to be started from a
   * visible app, which is where the foreground trigger comes from, so no activity means no run.
   */
  override fun reconcileNow(promise: Promise) {
    if (reactContext.currentActivity == null) {
      promise.reject("E_BACKGROUND", "reconcileNow must be called from a visible activity")
      return
    }
    try {
      val intent = Intent(reactContext, RecorderService::class.java)
        .putExtra(ServiceStarts.EXTRA_MODE, ServiceStarts.MODE_MAINTENANCE)
      // `startService`, not `startForegroundService`: a maintenance run shows no notification, and
      // it is started while the app is visible, so the background start restriction does not apply.
      reactContext.startService(intent)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("E_START_SERVICE", e)
    }
  }

  /** What the phone is, plus the brand entry the guide screen renders. */
  override fun getDeviceProfile(promise: Promise) {
    val guide = BrandResolver(GuideCatalog.load(reactContext) ?: emptyList())
      .resolve(Build.MANUFACTURER ?: "", Build.BRAND ?: "")
    val map = Arguments.createMap().apply {
      putString("manufacturer", Build.MANUFACTURER ?: "")
      putString("brand", Build.BRAND ?: "")
      putString("model", Build.MODEL ?: "")
      putInt("sdkInt", Build.VERSION.SDK_INT)
      putString("brandId", guide?.id ?: "")
      putString("brandName", guide?.displayName ?: "")
      val osNames = Arguments.createArray()
      guide?.osNames?.forEach { osNames.pushString(it) }
      putArray("osNames", osNames)
    }
    promise.resolve(map)
  }

  override fun getGuideProgress(brandId: String, promise: Promise) {
    val done = Arguments.createArray()
    guideStore.doneSteps(brandId).sorted().forEach { done.pushString(it) }
    promise.resolve(done)
  }

  override fun setGuideStepDone(brandId: String, stepId: String, done: Boolean, promise: Promise) {
    guideStore.setDone(brandId, stepId, done)
    promise.resolve(null)
  }

  /** Launches a step's settings screen; the native layer owns intents, the UI stays in RN. */
  override fun openGuideStepIntent(brandId: String, stepId: String, promise: Promise) {
    val step = GuideCatalog.step(reactContext, brandId, stepId)
    if (step == null) {
      promise.resolve(false)
      return
    }
    val context: Context = reactContext.currentActivity ?: reactContext
    mainHandler.post { promise.resolve(GuideLauncher.open(context, step)) }
  }

  override fun getKeepAliveStatus(promise: Promise) {
    ioExecutor.execute { promise.resolve(keepAliveMap()) }
  }

  /** The debug button on the status screen: run the same check the 15 minute worker runs. */
  override fun runSelfCheckNow(promise: Promise) {
    ioExecutor.execute {
      keepAlive.runSelfCheck()
      promise.resolve(keepAliveMap())
    }
  }

  private fun keepAliveMap(): WritableMap {
    val latest = keepAlive.latestCheck()
    val selfCheck = Arguments.createMap().apply {
      putBoolean("hasResult", latest != null)
      putDouble("ts", (latest?.ts ?: 0L).toDouble())
      putBoolean("ok", latest?.ok ?: false)
      putInt("passed", latest?.passedCount() ?: 0)
      putInt("total", latest?.checks?.size ?: 0)
      val checks = Arguments.createArray()
      latest?.checks?.forEach { entry ->
        checks.pushMap(
          Arguments.createMap().apply {
            putString("name", entry.key)
            putBoolean("passed", entry.value)
          },
        )
      }
      putArray("checks", checks)
    }
    val events = Arguments.createArray()
    for (event in keepAlive.recentEvents(EVENT_PREVIEW_COUNT)) {
      events.pushMap(
        Arguments.createMap().apply {
          putDouble("ts", event.ts.toDouble())
          putString("type", event.type.wire)
          putBoolean("ok", event.ok)
        },
      )
    }
    return Arguments.createMap().apply {
      putMap("selfCheck", selfCheck)
      putArray("events", events)
      putInt("pendingReports", keepAlive.pendingReports())
    }
  }

  override fun addListener(eventName: String) {}

  override fun removeListeners(count: Double) {}

  private fun sendControl(action: String, allowedStates: Set<RecorderState>, promise: Promise) {
    if (RecorderRuntime.status().state !in allowedStates) {
      promise.resolve(null)
      return
    }
    try {
      sendServiceAction(action)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("E_CONTROL", e)
    }
  }

  private fun sendServiceAction(action: String) {
    val intent = Intent(reactContext, RecorderService::class.java).setAction(action)
    reactContext.startService(intent)
  }

  private fun requestPermission(permission: String, promise: Promise) {
    if (hasPermission(permission)) {
      promise.resolve(true)
      return
    }
    val activity = reactContext.currentActivity
    if (activity !is PermissionAwareActivity) {
      promise.reject("E_ACTIVITY", "no visible activity for permission request")
      return
    }
    if (pendingPermissionPromise != null) {
      promise.reject("E_PERMISSION_IN_FLIGHT", "another permission request is in flight")
      return
    }
    pendingPermissionPromise = promise
    activity.requestPermissions(
      arrayOf(permission),
      REQUEST_CODE_PERMISSIONS,
      permissionListener,
    )
  }

  private fun hasPermission(permission: String): Boolean =
    reactContext.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  private fun emitStatus(status: RecorderStatus) {
    mainHandler.post {
      if (!reactContext.hasActiveReactInstance()) return@post
      try {
        reactContext.emitDeviceEvent(STATUS_EVENT, statusMap(status))
      } catch (e: Exception) {
        Log.w(TAG, "emit status event failed", e)
      }
    }
  }

  private fun statusMap(status: RecorderStatus): WritableMap = Arguments.createMap().apply {
    putString("state", stateWire(status.state))
    putString("pauseReason", status.pauseReason?.wire ?: "")
    putDouble("todayRecordedMs", status.todayRecordedMs.toDouble())
    putInt("pendingUploads", status.pendingUploads)
    putInt("uploadedCount", status.uploadedCount)
    putInt("batteryPct", batteryPct() ?: -1)
    putBoolean("needsPairing", status.needsPairing)
    val gaps = Arguments.createArray()
    for (gap in status.recentGaps) {
      gaps.pushMap(
        Arguments.createMap().apply {
          putDouble("startedAtMs", gap.startedAtMs.toDouble())
          putDouble("endedAtMs", gap.endedAtMs.toDouble())
          putString("reason", gap.reason.wire)
        },
      )
    }
    putArray("recentGaps", gaps)
  }

  private fun stateWire(state: RecorderState): String = when (state) {
    RecorderState.IDLE -> "idle"
    RecorderState.RECORDING -> "recording"
    RecorderState.PAUSED -> "paused"
    RecorderState.STOPPED -> "stopped"
  }

  private fun batteryPct(): Int? {
    val manager =
      reactContext.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager ?: return null
    val pct = manager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    return if (pct in 0..100) pct else null
  }
}
