package com.xpin.recording

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.util.Log

/**
 * Opens a guide step's settings screen. An intent from the compat data is tried first; anything
 * that cannot be launched (an OEM component that moved between versions, a security exception)
 * falls back to the stock app details page, because every OEM intent is documentation-only until
 * it is tested on a real phone.
 */
object GuideLauncher {
  const val STEP_BATTERY = "battery"

  fun open(context: Context, step: GuideStep): Boolean {
    val primary = buildIntent(context, step)
    if (primary != null && launch(context, primary)) return true
    return launch(context, appDetails(context.packageName, context))
  }

  private fun buildIntent(context: Context, step: GuideStep): Intent? {
    val packageName = context.packageName
    val appLabel = appLabel(context)
    val data = step.intent
    if (data == null) {
      return if (step.id == STEP_BATTERY) {
        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      } else {
        appDetails(packageName, context)
      }
    }
    val intent = Intent()
    data.action?.let { intent.action = it }
    data.component?.let { ComponentName.unflattenFromString(it)?.let(intent::setComponent) }
    data.data?.let { intent.data = Uri.parse(substitute(it, packageName, appLabel)) }
    for ((key, value) in data.extras) {
      intent.putExtra(key, substitute(value, packageName, appLabel))
    }
    if (intent.action == null && intent.component == null) return null
    return intent
  }

  private fun launch(context: Context, intent: Intent): Boolean {
    val target = if (context is Activity) {
      intent
    } else {
      Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      context.startActivity(target)
      true
    } catch (e: Exception) {
      Log.d(TAG, "cannot open ${target.action ?: target.component}: ${e.message}")
      false
    }
  }

  private fun appDetails(packageName: String, context: Context): Intent =
    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
      .setData(Uri.fromParts("package", packageName, null))
      .also { if (context !is Activity) it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }

  private fun appLabel(context: Context): String = try {
    context.applicationInfo.loadLabel(context.packageManager).toString()
  } catch (e: Exception) {
    context.packageName
  }

  private fun substitute(value: String, packageName: String, appLabel: String): String =
    value.replace("{packageName}", packageName).replace("{appLabel}", appLabel)

  private const val TAG = "XpinRecorder"
}
