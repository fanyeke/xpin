package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Brand detection for the keep-alive guide (module 1.5) against the real
 * `assets/oem-guides.json` the app ships, so the tests fail if the shipped data and the resolver
 * drift apart.
 */
class BrandResolverTest {
  private val catalog: List<BrandGuide> = BrandGuides.parse(guideJson())
    ?: error("assets/oem-guides.json did not parse")
  private val resolver = BrandResolver(catalog)

  private fun guideJson(): String {
    val candidates = listOf(
      File("src/main/assets/oem-guides.json"),
      File("app/src/main/assets/oem-guides.json"),
    )
    val file = candidates.firstOrNull { it.isFile }
      ?: error("assets/oem-guides.json missing; copy it from compat/oem-guides.json")
    return file.readText()
  }

  private fun resolved(manufacturer: String, brand: String): BrandGuide =
    resolver.resolve(manufacturer, brand) ?: error("no guide for $manufacturer/$brand")

  @Test
  fun `the shipped guide data parses into every documented brand`() {
    assertEquals(
      listOf(
        "vivo", "oppo", "oneplus", "realme", "xiaomi", "huawei", "honor",
        "samsung", "motorola", "nothing", "google",
      ),
      catalog.map { it.id },
    )
    assertTrue(catalog.all { it.steps.isNotEmpty() })
  }

  @Test
  fun `every manufacturer alias resolves to its own brand`() {
    val expected = mapOf(
      "vivo" to "vivo",
      "iqoo" to "vivo",
      "oppo" to "oppo",
      "oneplus" to "oneplus",
      "realme" to "realme",
      "xiaomi" to "xiaomi",
      "redmi" to "xiaomi",
      "poco" to "xiaomi",
      "huawei" to "huawei",
      "honor" to "honor",
      "samsung" to "samsung",
      "motorola" to "motorola",
      "moto" to "motorola",
      "nothing" to "nothing",
      "google" to "google",
    )
    for ((manufacturer, id) in expected) {
      assertEquals(manufacturer, id, resolved(manufacturer, manufacturer).id)
    }
  }

  @Test
  fun `matching ignores case and surrounding spaces`() {
    assertEquals("vivo", resolved(" VIVO ", " Vivo ").id)
    assertEquals("xiaomi", resolved("Xiaomi", "XIAOMI").id)
    assertEquals("samsung", resolved("SAMSUNG", "samsung").id)
    assertEquals("oneplus", resolved("  OnePlus\t", "OnePlus").id)
  }

  @Test
  fun `brand aliases win so OPPO manufactured OnePlus phones resolve to OnePlus`() {
    assertEquals("oneplus", resolved("OPPO", "OnePlus").id)
    assertEquals("xiaomi", resolved("Xiaomi", "Redmi").id)
    assertEquals("vivo", resolved("vivo", "iQOO").id)
  }

  @Test
  fun `an unknown manufacturer falls back to the Pixel guide`() {
    val guide = resolved("Acme", "Acme")

    assertEquals("google", guide.id)
    assertTrue(guide.fallback)
    assertTrue(guide.steps.any { it.id == "battery" })
  }

  @Test
  fun `blank manufacturer and brand also fall back`() {
    assertEquals("google", resolved("", "").id)
    assertEquals("google", resolved("   ", "\t").id)
  }

  @Test
  fun `vivo carries OriginOS and its extra high power step`() {
    val guide = resolved("vivo", "vivo")

    assertTrue(guide.osNames.contains("OriginOS"))
    assertEquals(
      listOf("notifications", "autostart", "background_high_power", "battery", "lock"),
      guide.steps.map { it.id },
    )
  }

  @Test
  fun `steps keep a null intent instead of inventing one`() {
    val steps = resolved("google", "google").steps
    val autostart = steps.first { it.id == "autostart" }

    assertNull(autostart.intent)
    assertEquals("docs", autostart.confidence)
    val notifications = steps.first { it.id == "notifications" }
    assertEquals("android.settings.APP_NOTIFICATION_SETTINGS", notifications.intent?.action)
    assertEquals(
      "{packageName}",
      notifications.intent?.extras?.get("android.provider.extra.APP_PACKAGE"),
    )
  }

  @Test
  fun `a component step exposes the component and extras`() {
    val battery = resolved("xiaomi", "xiaomi").steps.first { it.id == "battery" }

    assertEquals(
      "com.miui.powerkeeper/com.miui.powerkeeper.ui.HiddenAppsConfigActivity",
      battery.intent?.component,
    )
    assertNull(battery.intent?.action)
    assertEquals("{appLabel}", battery.intent?.extras?.get("package_label"))
  }

  @Test
  fun `unreadable guide data is unknown rather than a guess`() {
    assertNull(BrandGuides.parse("{not json"))
    assertNull(BrandGuides.parse(""))
    assertNull(BrandGuides.parse("{\"schemaVersion\":2,\"brands\":[]}"))
  }

  @Test
  fun `an empty catalog resolves to nothing so the caller can report unknown`() {
    assertNull(BrandResolver(emptyList()).resolve("vivo", "vivo"))
  }
}
