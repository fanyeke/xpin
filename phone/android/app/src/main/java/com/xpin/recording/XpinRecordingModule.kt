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
    private const val REQUEST_CODE_PERMISSIONS = 4401
    private const val TAG = "XpinRecorder"
  }

  private val settings = RecorderSettings(SharedPrefsKeyValueStore(reactContext))
  private val mainHandler = Handler(Looper.getMainLooper())
  private var pendingPermissionPromise: Promise? = null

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
    val map = Arguments.createMap().apply {
      putBoolean("microphone", microphone)
      putBoolean("notifications", notifications)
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
    }
    promise.resolve(map)
  }

  override fun saveSettings(serverUrl: String, token: String, promise: Promise) {
    settings.setServerUrl(serverUrl)
    settings.setToken(token)
    val state = RecorderRuntime.status().state
    if (state == RecorderState.RECORDING || state == RecorderState.PAUSED) {
      sendServiceAction(RecorderService.ACTION_CONFIG_CHANGED)
    }
    promise.resolve(null)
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
