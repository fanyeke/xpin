package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private class MapKeyValueStore(initial: Map<String, String> = emptyMap()) : KeyValueStore {
  val values = initial.toMutableMap()

  override fun getString(key: String): String? = values[key]

  override fun putString(key: String, value: String) {
    values[key] = value
  }
}

/** Reversible stand-in for the Keystore cipher; the real one is only exercised on a device. */
private class ReversingCipher : SecretCipher {
  var encryptCalls = 0
  var decryptCalls = 0

  override fun encrypt(plain: String): String? {
    encryptCalls += 1
    return "enc$" + plain.reversed()
  }

  override fun decrypt(payload: String): String? {
    decryptCalls += 1
    if (!payload.startsWith("enc$")) return null
    return payload.removePrefix("enc$").reversed()
  }
}

class PairingStoreTest {
  @Test
  fun `a paired token is stored encrypted and reads back decrypted`() {
    val store = MapKeyValueStore()
    val cipher = ReversingCipher()
    val settings = RecorderSettings(store, cipher = cipher)

    settings.setToken("secret-token")

    assertEquals(1, cipher.encryptCalls)
    assertNotEquals("secret-token", store.values["token"])
    assertTrue(store.values["token"]!!.startsWith("enc:"))
    assertEquals("secret-token", settings.token())
    assertEquals("secret-token", RecorderSettings(store, cipher = ReversingCipher()).token())
  }

  @Test
  fun `a legacy plain token from v0_1_1 still reads back`() {
    val store = MapKeyValueStore(mapOf("token" to "secret-token"))
    val settings = RecorderSettings(store, cipher = ReversingCipher())

    assertEquals("secret-token", settings.token())
    assertEquals("secret-token", store.values["token"])
  }

  @Test
  fun `a token that cannot be decrypted reads as empty so the phone asks to pair again`() {
    val store = MapKeyValueStore(mapOf("token" to "enc:not-a-readable-payload"))
    val cipher = object : SecretCipher {
      override fun encrypt(plain: String): String? = null
      override fun decrypt(payload: String): String? = null
    }

    val settings = RecorderSettings(store, cipher = cipher)

    assertEquals("", settings.token())
    assertFalse(settings.isPaired())
  }

  @Test
  fun `a token that cannot be encrypted is kept out of storage`() {
    val store = MapKeyValueStore()
    val cipher = object : SecretCipher {
      override fun encrypt(plain: String): String? = null
      override fun decrypt(payload: String): String? = null
    }
    val settings = RecorderSettings(store, cipher = cipher)

    settings.setToken("secret-token")

    assertEquals("nothing is written in the clear", "", store.values["token"])
    assertEquals("", settings.token())
    assertFalse(settings.isPaired())
  }

  @Test
  fun `unpair drops the token and keeps the address for the next pairing`() {
    val store = MapKeyValueStore()
    val settings = RecorderSettings(store, cipher = ReversingCipher())
    settings.setPaired("http://10.0.2.2:8790", "secret-token")
    assertTrue(settings.isPaired())

    settings.unpair()

    assertFalse(settings.isPaired())
    assertEquals("", settings.token())
    assertEquals("http://10.0.2.2:8790", settings.serverUrl())
  }

  @Test
  fun `an empty token clears the stored secret`() {
    val store = MapKeyValueStore()
    val settings = RecorderSettings(store, cipher = ReversingCipher())
    settings.setToken("secret-token")
    settings.setToken("  ")

    assertEquals("", store.values["token"])
    assertEquals("", settings.token())
    assertFalse(settings.isPaired())
  }

  @Test
  fun `vad is on by default and an explicit off survives a restart`() {
    val store = MapKeyValueStore()
    assertTrue(RecorderSettings(store).vadEnabled())

    RecorderSettings(store).setVadEnabled(false)

    assertFalse(RecorderSettings(store).vadEnabled())
  }

  @Test
  fun `cleanup defaults to 24 hours and keeps an explicit value`() {
    val store = MapKeyValueStore()
    assertEquals(24, RecorderSettings(store).cleanupAfterHours())

    RecorderSettings(store).setCleanupAfterHours(6)

    assertEquals(6, RecorderSettings(store).cleanupAfterHours())
  }

  @Test
  fun `a connection test only sends the token to the paired computer address`() {
    val settings = RecorderSettings(MapKeyValueStore())
    settings.setPaired("http://10.0.2.2:8790/", "secret-token")

    assertEquals("secret-token", settings.tokenFor("http://10.0.2.2:8790"))
    assertEquals("secret-token", settings.tokenFor(" 10.0.2.2:8790/ "))
    assertEquals("", settings.tokenFor("http://192.168.1.20:8790"))
  }

  @Test
  fun `mailbox key is empty while unpaired and bound to both URL and token`() {
    val store = MapKeyValueStore()
    assertEquals("", RecorderSettings(store).mailboxKey())

    val settings = RecorderSettings(store)
    settings.setPaired("http://10.0.2.2:8790", "secret-token")
    val key = settings.mailboxKey()
    assertEquals(64, key.length)
    assertTrue(key.matches(Regex("[0-9a-f]{64}")))
    assertFalse(key.contains("secret-token"))
    assertEquals("stable across restarts", key, RecorderSettings(store).mailboxKey())
    assertEquals("normalized URL is the same computer", key, RecorderSettings(store).also {
      it.setServerUrl("http://10.0.2.2:8790/")
    }.mailboxKey())

    settings.setServerUrl("http://192.168.1.20:8790")
    val otherComputer = settings.mailboxKey()
    assertFalse(otherComputer == key)

    settings.setPaired("http://192.168.1.20:8790", "another-token")
    val newToken = settings.mailboxKey()
    assertFalse(newToken == otherComputer)
    assertFalse(newToken == key)

    settings.unpair()
    assertEquals("unpairing clears the mailbox scope", "", settings.mailboxKey())
  }
}
