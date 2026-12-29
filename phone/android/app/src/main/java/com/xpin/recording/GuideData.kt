package com.xpin.recording

import android.content.Context
import android.util.Log

/** Reads `assets/oem-guides.json` once per process; an unreadable asset stays unknown (null). */
object GuideCatalog {
  @Volatile
  private var cached: List<BrandGuide>? = null

  fun load(context: Context): List<BrandGuide>? {
    cached?.let { return it }
    synchronized(this) {
      cached?.let { return it }
      return try {
        val text = context.applicationContext.assets
          .open(BrandGuides.ASSET_NAME)
          .bufferedReader()
          .use { it.readText() }
        val parsed = BrandGuides.parse(text)
        if (parsed != null) cached = parsed
        parsed
      } catch (e: Exception) {
        Log.w(TAG, "cannot read ${BrandGuides.ASSET_NAME}", e)
        null
      }
    }
  }

  fun brand(context: Context, brandId: String): BrandGuide? = load(context)?.firstOrNull { it.id == brandId }

  fun step(context: Context, brandId: String, stepId: String): GuideStep? =
    brand(context, brandId)?.steps?.firstOrNull { it.id == stepId }

  private const val TAG = "XpinRecorder"
}

/**
 * Ticks the user left on the guide screen, per brand, in the same shared preferences as the rest
 * of the recorder state.
 */
class GuideStore(private val store: KeyValueStore) {
  fun doneSteps(brandId: String): Set<String> =
    store.getString(key(brandId))?.split(",")?.filter { it.isNotBlank() }?.toSet() ?: emptySet()

  fun setDone(brandId: String, stepId: String, done: Boolean) {
    val current = doneSteps(brandId).toMutableSet()
    if (done) current += stepId else current -= stepId
    store.putString(key(brandId), current.sorted().joinToString(","))
  }

  private fun key(brandId: String): String = "guide_done_$brandId"
}
