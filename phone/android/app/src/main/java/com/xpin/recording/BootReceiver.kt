package com.xpin.recording

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * `BOOT_COMPLETED`: Android 14+ forbids starting a `microphone` foreground service from a boot
 * broadcast, so all this does is post one low priority "tap start" notification, record a `booted`
 * health event and flush it. It never touches the recorder.
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
    val center = KeepAliveCenter(context)
    SelfCheckNotifier.notifyBootPrompt(context)
    val pending = goAsync()
    Thread {
      try {
        center.recordBooted()
      } catch (e: Exception) {
        Log.w(TAG, "recording the booted event failed", e)
      } finally {
        pending.finish()
      }
    }.start()
  }

  private companion object {
    const val TAG = "XpinRecorder"
  }
}
