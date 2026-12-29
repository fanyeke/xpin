package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import java.util.UUID

class SegmentIdGeneratorTest {
  @Test
  fun `segment id is deviceId bootSeq and sequence number`() {
    val generator = SegmentIdGenerator("dev-abc", 3)

    assertEquals("dev-abc-3-1", generator.next())
    assertEquals("dev-abc-3-2", generator.next())
  }

  @Test
  fun `same device in a later boot sequence never repeats an id`() {
    val first = SegmentIdGenerator("dev-abc", 1)
    val second = SegmentIdGenerator("dev-abc", 2)

    assertEquals("dev-abc-1-1", first.next())
    assertEquals("dev-abc-2-1", second.next())
    assertNotEquals(first.next(), second.next())
  }
}

class RecorderSettingsTest {
  private class FakeStore(initial: Map<String, String> = emptyMap()) : KeyValueStore {
    val values = initial.toMutableMap()

    override fun getString(key: String): String? = values[key]

    override fun putString(key: String, value: String) {
      values[key] = value
    }
  }

  @Test
  fun `device id is a uuid generated once and persisted`() {
    val store = FakeStore()
    val first = RecorderSettings(store).deviceId()

    assertEquals(first, UUID.fromString(first).toString())
    assertEquals(first, RecorderSettings(store).deviceId())
  }

  @Test
  fun `boot sequence increments and survives a new settings instance`() {
    val store = FakeStore()

    assertEquals(1L, RecorderSettings(store).nextBootSeq())
    assertEquals(2L, RecorderSettings(store).nextBootSeq())
    assertEquals(3L, RecorderSettings(store).nextBootSeq())
  }

  @Test
  fun `server url and token default to empty and keep explicit user values`() {
    val settings = RecorderSettings(FakeStore())
    assertEquals("", settings.serverUrl())
    assertEquals("", settings.token())

    settings.setServerUrl("http://10.0.2.2:8790")
    settings.setToken("secret-token")

    val reopened = RecorderSettings(FakeStore(mapOf("server_url" to "http://10.0.2.2:8790", "token" to "secret-token")))
    assertEquals("http://10.0.2.2:8790", reopened.serverUrl())
    assertEquals("secret-token", reopened.token())
  }

  @Test
  fun `server url and token writes are stored where a new instance reads them`() {
    val store = FakeStore()
    val settings = RecorderSettings(store)
    settings.setServerUrl("http://10.0.2.2:8790")
    settings.setToken("secret-token")

    val reopened = RecorderSettings(store)
    assertEquals("http://10.0.2.2:8790", reopened.serverUrl())
    assertEquals("secret-token", reopened.token())
  }

  @Test
  fun `segment duration is taken from the build-time default`() {
    assertEquals(300_000L, RecorderSettings(FakeStore()).defaultSegmentDurationMs)
    assertEquals(20_000L, RecorderSettings(FakeStore(), defaultSegmentDurationMs = 20_000L).defaultSegmentDurationMs)
  }
}
