package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Test

class GuideStoreTest {
  private val store = MapStore()
  private val guide = GuideStore(store)

  @Test
  fun `checked steps come back after a restart`() {
    guide.setDone("xiaomi", "autostart", true)
    guide.setDone("xiaomi", "lock", true)

    assertEquals(
      setOf("autostart", "lock"),
      GuideStore(store).doneSteps("xiaomi"),
    )
  }

  @Test
  fun `unchecking a step removes only that step`() {
    guide.setDone("vivo", "autostart", true)
    guide.setDone("vivo", "battery", true)

    guide.setDone("vivo", "autostart", false)

    assertEquals(setOf("battery"), guide.doneSteps("vivo"))
  }

  @Test
  fun `progress is per brand so switching phones does not inherit ticks`() {
    guide.setDone("xiaomi", "autostart", true)

    assertEquals(emptySet<String>(), guide.doneSteps("samsung"))
  }

  @Test
  fun `checking the same step twice is idempotent`() {
    guide.setDone("oppo", "autostart", true)
    guide.setDone("oppo", "autostart", true)

    assertEquals(setOf("autostart"), guide.doneSteps("oppo"))
  }
}
