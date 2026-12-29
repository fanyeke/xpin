package com.xpin.recording

import org.json.JSONArray
import org.json.JSONObject

/**
 * One intent from the compat data. Every field is best-effort: [action] and [component] can each
 * be null, [data] and [extras] may be empty, and placeholders like `{packageName}` are still
 * unresolved here.
 */
data class StepIntent(
  val action: String? = null,
  val component: String? = null,
  val data: String? = null,
  val extras: Map<String, String> = emptyMap(),
)

/** One keep-alive step as the guide screen shows it. */
data class GuideStep(
  val id: String,
  val title: String,
  val path: String,
  val intent: StepIntent?,
  val confidence: String,
  val notes: String,
)

/** One brand entry of `compat/oem-guides.json` (schema version 1). */
data class BrandGuide(
  val id: String,
  val displayNames: List<String>,
  val manufacturerAliases: List<String>,
  val brandAliases: List<String>,
  val osNames: List<String>,
  val fallback: Boolean,
  val steps: List<GuideStep>,
) {
  /** The name shown to the user, e.g. `小米` or `Google Pixel`. */
  val displayName: String get() = displayNames.firstOrNull() ?: id
}

/**
 * Parser for `compat/oem-guides.json`. Anything that does not read back as schema version 1 with a
 * non-empty brand list returns null: unreadable data is unknown, never a guessed guide (G.3).
 */
object BrandGuides {
  const val SCHEMA_VERSION = 1
  const val ASSET_NAME = "oem-guides.json"

  fun parse(json: String): List<BrandGuide>? {
    if (json.isBlank()) return null
    return try {
      val root = JSONObject(json)
      if (root.optInt("schemaVersion", -1) != SCHEMA_VERSION) return null
      val brands = root.optJSONArray("brands") ?: return null
      val parsed = mutableListOf<BrandGuide>()
      for (index in 0 until brands.length()) {
        val brand = brands.optJSONObject(index) ?: return null
        parsed += parseBrand(brand) ?: return null
      }
      if (parsed.isEmpty()) null else parsed
    } catch (e: Exception) {
      null
    }
  }

  private fun parseBrand(json: JSONObject): BrandGuide? {
    val id = json.optString("id").takeIf { it.isNotBlank() } ?: return null
    val stepsJson = json.optJSONArray("steps") ?: return null
    val steps = mutableListOf<GuideStep>()
    for (index in 0 until stepsJson.length()) {
      val step = stepsJson.optJSONObject(index) ?: return null
      steps += parseStep(step) ?: return null
    }
    if (steps.isEmpty()) return null
    return BrandGuide(
      id = id,
      displayNames = strings(json.optJSONArray("displayNames")).ifEmpty { listOf(id) },
      manufacturerAliases = strings(json.optJSONArray("manufacturerAliases")).map(::normalize),
      brandAliases = strings(json.optJSONArray("brandAliases")).map(::normalize),
      osNames = strings(json.optJSONArray("osNames")),
      fallback = json.optBoolean("fallback", false),
      steps = steps,
    )
  }

  private fun parseStep(json: JSONObject): GuideStep? {
    val id = json.optString("id").takeIf { it.isNotBlank() } ?: return null
    val title = json.optString("title").takeIf { it.isNotBlank() } ?: return null
    val path = json.optString("path").takeIf { it.isNotBlank() } ?: return null
    return GuideStep(
      id = id,
      title = title,
      path = path,
      intent = json.optJSONObject("intent")?.let(::parseIntent),
      confidence = json.optString("confidence").ifBlank { "docs" },
      notes = json.optString("notes"),
    )
  }

  private fun parseIntent(json: JSONObject): StepIntent? {
    val action = json.optString("action").takeIf { it.isNotBlank() }
    val component = json.optString("component").takeIf { it.isNotBlank() }
    if (action == null && component == null) return null
    val extrasJson = json.optJSONObject("extras")
    val extras = if (extrasJson == null) {
      emptyMap()
    } else {
      extrasJson.keys().asSequence().associateWith { extrasJson.optString(it) }
    }
    return StepIntent(
      action = action,
      component = component,
      data = json.optString("data").takeIf { it.isNotBlank() },
      extras = extras,
    )
  }

  private fun strings(array: JSONArray?): List<String> {
    if (array == null) return emptyList()
    val out = mutableListOf<String>()
    for (index in 0 until array.length()) {
      val value = array.optString(index)
      if (value.isNotBlank()) out += value
    }
    return out
  }
}

internal fun normalize(value: String): String =
  value.trim().lowercase().replace(" ", "").replace("\t", "")

/**
 * Picks the brand entry for a device from `Build.MANUFACTURER` and `Build.BRAND`: brand aliases
 * first (OPPO-built OnePlus phones report `MANUFACTURER=OPPO`, `BRAND=OnePlus`), then manufacturer
 * aliases, then the entry marked `fallback` (Pixel / stock Android). Returns null only when the
 * data has no fallback entry, so the caller can report the brand as unknown.
 */
class BrandResolver(private val brands: List<BrandGuide>) {
  fun resolve(manufacturer: String, brand: String): BrandGuide? {
    val brandKey = normalize(brand)
    val manufacturerKey = normalize(manufacturer)
    if (brandKey.isNotEmpty()) {
      brands.firstOrNull { brandKey in it.brandAliases }?.let { return it }
    }
    if (manufacturerKey.isNotEmpty()) {
      brands.firstOrNull { manufacturerKey in it.manufacturerAliases }?.let { return it }
      brands.firstOrNull { manufacturerKey in it.brandAliases }?.let { return it }
    }
    if (brandKey.isNotEmpty()) {
      brands.firstOrNull { brandKey in it.manufacturerAliases }?.let { return it }
    }
    return brands.firstOrNull { it.fallback }
  }
}
