package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Test

class ThemeSettingTest {
  @Test
  fun `theme is empty until the user picks one`() {
    assertEquals("", RecorderSettings(MapStore()).theme())
  }

  @Test
  fun `chosen theme pack id is stored trimmed`() {
    val settings = RecorderSettings(MapStore())
    settings.setTheme("  yukiyo ")
    assertEquals("yukiyo", settings.theme())
  }

  @Test
  fun `other settings never overwrite an explicit theme`() {
    val store = MapStore()
    val settings = RecorderSettings(store)
    settings.setTheme("shinkai")
    settings.setServerUrl("http://10.0.2.2:8790")
    settings.setToken("token-a")
    settings.setVadEnabled(false)
    settings.setCleanupAfterHours(48)
    assertEquals("shinkai", settings.theme())
  }

  @Test
  fun `identical settings share the stored theme across instances`() {
    val store = MapStore()
    RecorderSettings(store).setTheme("hoshizora")
    assertEquals("hoshizora", RecorderSettings(store).theme())
  }
}
