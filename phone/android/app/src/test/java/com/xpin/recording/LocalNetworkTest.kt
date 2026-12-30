package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalNetworkTest {
  @Test
  fun `the local network permission only exists from android 17`() {
    assertFalse(LocalNetwork.required(36))
    assertTrue(LocalNetwork.required(37))
    assertEquals("android.permission.ACCESS_LOCAL_NETWORK", LocalNetwork.PERMISSION)
  }

  @Test
  fun `below android 17 the permission reads as granted without asking the system`() {
    var asked = 0

    assertEquals(true, LocalNetwork.granted(36) { asked += 1; false })
    assertEquals(0, asked)
  }

  @Test
  fun `from android 17 the stored permission state decides`() {
    val asked = mutableListOf<String>()

    assertFalse(LocalNetwork.granted(37) { asked += it; false })
    assertTrue(LocalNetwork.granted(37) { asked += it; true })
    assertEquals(listOf(LocalNetwork.PERMISSION, LocalNetwork.PERMISSION), asked)
  }
}
