package com.xpin.modelconfig

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

private class FakeStorage(
  initial: StoredRecord = StoredRecord.Absent,
) : ModelConfigStorage {
  var record: StoredRecord = initial
  var failWrites = false
  var failRemoves = false
  var writeCalls = 0
  var removeCalls = 0

  override fun read(): StoredRecord = record

  override fun write(payload: String): Boolean {
    writeCalls += 1
    if (failWrites) return false
    record = StoredRecord.Present(payload)
    return true
  }

  override fun remove(): Boolean {
    removeCalls += 1
    if (failRemoves) return false
    record = StoredRecord.Absent
    return true
  }
}

/** Reversible stand-in for the Android Keystore cipher. */
private class FakeCipher : ModelSecretCipher {
  var failEncrypt = false
  var failDecrypt = false
  var decryptOverride: String? = null
  var encryptCalls = 0
  var decryptCalls = 0

  override fun encrypt(plain: String): String? {
    encryptCalls += 1
    if (failEncrypt) return null
    return PREFIX + Base64.getEncoder().encodeToString(plain.toByteArray(Charsets.UTF_8))
  }

  override fun decrypt(payload: String): String? {
    decryptCalls += 1
    if (failDecrypt) return null
    decryptOverride?.let { return it }
    if (!payload.startsWith(PREFIX)) return null
    return try {
      String(Base64.getDecoder().decode(payload.removePrefix(PREFIX)), Charsets.UTF_8)
    } catch (e: Exception) {
      null
    }
  }

  companion object {
    const val PREFIX = "fake:"
  }
}

private fun ready(reader: ModelConfigReader): ModelConfig {
  val state = reader.read()
  assertTrue("expected Ready, got $state", state is ModelConfigState.Ready)
  return (state as ModelConfigState.Ready).config
}

private fun rejected(result: SaveResult): ConfigError {
  assertTrue("expected Rejected, got $result", result is SaveResult.Rejected)
  return (result as SaveResult.Rejected).reason
}

class ModelConfigRepositoryTest {
  private val ownSecret = "test-own-secret"
  private val inviteSecret = "test-invite-secret"
  private val api = "https://api.example.com/v1"
  private val other = "https://other.example.com/v1"

  private fun own(
    endpoint: String = api,
    model: String = "gpt-x",
    supportsTools: Boolean = true,
    secret: String = ownSecret,
  ) = ModelConfigUpdate(
    endpoint = endpoint,
    model = model,
    supportsTools = supportsTools,
    credential = CredentialInput(CredentialKind.OWN, secret),
  )

  private fun invite(
    endpoint: String = api,
    model: String = "text-only",
    supportsTools: Boolean = false,
    secret: String = inviteSecret,
  ) = ModelConfigUpdate(
    endpoint = endpoint,
    model = model,
    supportsTools = supportsTools,
    credential = CredentialInput(CredentialKind.INVITE, secret),
  )

  @Test
  fun `empty storage reads as not configured`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())

    assertEquals(ModelConfigState.NotConfigured, repository.read())
  }

  @Test
  fun `own configuration is encrypted at rest and reads back after reopening`() {
    val storage = FakeStorage()
    val cipher = FakeCipher()
    val repository = ModelConfigRepository(storage, cipher)

    assertEquals(SaveResult.Saved, repository.update(own()))
    val stored = (storage.record as StoredRecord.Present).payload
    assertFalse(stored.contains(ownSecret))
    assertFalse(stored.contains("gpt-x"))
    assertEquals(1, cipher.encryptCalls)

    val config = ready(ModelConfigRepository(storage, FakeCipher()))
    assertEquals("https://api.example.com/v1", config.endpoint.url)
    assertEquals(ModelSpec("gpt-x", supportsTools = true), config.model)
    assertEquals(CredentialKind.OWN, config.credentialKind)
    assertEquals(true, config.supportsTools)
    assertEquals(ownSecret, config.credentialFor("https://api.example.com/v1/chat/completions"))
  }

  @Test
  fun `invitation credentials share the same persistence interface and keep their kind`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())

    assertEquals(SaveResult.Saved, repository.update(invite()))
    val config = ready(ModelConfigRepository(storage, FakeCipher()))
    assertEquals(CredentialKind.INVITE, config.credentialKind)
    assertEquals(ModelSpec("text-only", supportsTools = false), config.model)
    assertEquals(false, config.supportsTools)
    assertEquals(inviteSecret, config.credentialFor("https://api.example.com/v1/chat/completions"))
    assertFalse((storage.record as StoredRecord.Present).payload.contains(inviteSecret))
  }

  @Test
  fun `a credential is only handed to its bound origin`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())
    repository.update(own())
    val config = ready(repository)

    assertEquals(ownSecret, config.credentialFor("https://api.example.com/other/path"))
    assertEquals(ownSecret, config.credentialFor("https://api.example.com:443/v2"))
    assertNull(config.credentialFor(other))
    assertNull(config.credentialFor("https://api.example.com:8443/v1"))
    assertNull(config.credentialFor("http://api.example.com/v1"))
    assertNull(config.credentialFor("not a url"))
  }

  @Test
  fun `changing only model and capability keeps the existing credential on the same origin`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own())

    val result = repository.update(
      ModelConfigUpdate(api + "/", "text-model", supportsTools = false, credential = null),
    )

    assertEquals(SaveResult.Saved, result)
    val config = ready(repository)
    assertEquals(ModelSpec("text-model", supportsTools = false), config.model)
    assertEquals(ownSecret, config.credentialFor(api))
  }

  @Test
  fun `rotating the credential on the same origin replaces the old secret`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())
    repository.update(own())
    val rotated = "test-rotated-secret"

    assertEquals(SaveResult.Saved, repository.update(own(secret = rotated)))
    val config = ready(repository)
    assertEquals(rotated, config.credentialFor(api))
    assertFalse(config.toString().contains(rotated))
    assertFalse(config.toString().contains(ownSecret))
  }

  @Test
  fun `changing origin without a fresh credential is rejected and keeps the prior state`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own())
    val before = (storage.record as StoredRecord.Present).payload

    val result = repository.update(
      ModelConfigUpdate(other, "gpt-x", supportsTools = true, credential = null),
    )

    assertEquals(ConfigError.CREDENTIAL_REQUIRED_FOR_NEW_ORIGIN, rejected(result))
    assertEquals(before, (storage.record as StoredRecord.Present).payload)
    val config = ready(repository)
    assertEquals("https://api.example.com/v1", config.endpoint.url)
    assertEquals(ownSecret, config.credentialFor(api))
    assertNull(config.credentialFor(other))
  }

  @Test
  fun `changing origin while reusing the old secret is rejected and keeps the prior state`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own())

    val result = repository.update(own(endpoint = other, secret = ownSecret))

    assertEquals(ConfigError.CREDENTIAL_REUSED_ON_ORIGIN_CHANGE, rejected(result))
    assertEquals(api, ready(repository).endpoint.url)
  }

  @Test
  fun `changing origin with a fresh credential binds it to the new origin`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())
    repository.update(own())
    val fresh = "test-fresh-secret"

    assertEquals(SaveResult.Saved, repository.update(own(endpoint = other, secret = fresh)))
    val config = ready(repository)
    assertEquals("https://other.example.com/v1", config.endpoint.url)
    assertEquals(fresh, config.credentialFor(other))
    assertNull(config.credentialFor(api))
  }

  @Test
  fun `failed validation and crypto or storage failures keep the previous configuration`() {
    val storage = FakeStorage()
    val cipher = FakeCipher()
    val repository = ModelConfigRepository(storage, cipher)
    repository.update(own())
    val before = (storage.record as StoredRecord.Present).payload

    assertEquals(ConfigError.INSECURE_ENDPOINT, rejected(repository.update(own(endpoint = "http://api.example.com/v1"))))
    assertEquals(ConfigError.INVALID_MODEL, rejected(repository.update(own(model = " "))))
    assertEquals(ConfigError.MISSING_CREDENTIAL, rejected(repository.update(own(secret = "   "))))
    assertEquals(ConfigError.INVALID_CREDENTIAL, rejected(repository.update(own(secret = "bad\nkey"))))

    cipher.failEncrypt = true
    assertEquals(ConfigError.ENCRYPTION_FAILED, rejected(repository.update(own(model = "next-model"))))
    cipher.failEncrypt = false

    storage.failWrites = true
    assertEquals(ConfigError.STORAGE_FAILED, rejected(repository.update(own(model = "next-model"))))
    storage.failWrites = false

    assertEquals(before, (storage.record as StoredRecord.Present).payload)
    val config = ready(repository)
    assertEquals(ModelSpec("gpt-x", supportsTools = true), config.model)
    assertEquals(ownSecret, config.credentialFor(api))
  }

  @Test
  fun `a failed write during a new configuration leaves storage unconfigured`() {
    val storage = FakeStorage().apply { failWrites = true }
    val repository = ModelConfigRepository(storage, FakeCipher())

    assertEquals(ConfigError.STORAGE_FAILED, rejected(repository.update(own())))

    assertEquals(StoredRecord.Absent, storage.record)
    assertEquals(ModelConfigState.NotConfigured, repository.read())
  }

  @Test
  fun `corrupt storage and decryption failures fail closed and require reconfiguration`() {
    val unreadable = ModelConfigRepository(
      FakeStorage(StoredRecord.Unreadable),
      FakeCipher(),
    )
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), unreadable.read())

    val malformed = ModelConfigRepository(
      FakeStorage(StoredRecord.Present("not-a-record")),
      FakeCipher(),
    )
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), malformed.read())

    val brokenCryptoStorage = FakeStorage(StoredRecord.Present("v1:payload"))
    val brokenCrypto = FakeCipher().apply { failDecrypt = true }
    val broken = ModelConfigRepository(brokenCryptoStorage, brokenCrypto)
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CRYPTO_FAILURE), broken.read())

    assertEquals(SaveResult.Saved, broken.update(own()))
    assertEquals(ownSecret, ready(ModelConfigRepository(brokenCryptoStorage, FakeCipher())).credentialFor(api))
  }

  @Test
  fun `a decrypted record with damaged fields or mismatched binding fails closed`() {
    val cipher = FakeCipher()
    val repository = ModelConfigRepository(FakeStorage(), cipher)
    repository.update(own())

    val corrupted = """
      {"version":2,"endpoint":"https://api.example.com/v1","model":"gpt-x","supportsTools":true,
       "credentialKind":"OWN","credentialOrigin":"https://api.example.com","credential":"$ownSecret"}
    """.trimIndent()
    cipher.decryptOverride = corrupted

    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())
  }

  @Test
  fun `a decrypted record with an insecure endpoint or mismatched origin fails closed`() {
    val cipher = FakeCipher()
    val repository = ModelConfigRepository(FakeStorage(), cipher)
    repository.update(own())

    cipher.decryptOverride = """
      {"version":1,"endpoint":"http://api.example.com/v1","model":"gpt-x","supportsTools":true,
       "credentialKind":"OWN","credentialOrigin":"http://api.example.com","credential":"$ownSecret"}
    """.trimIndent()
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())

    cipher.decryptOverride = """
      {"version":1,"endpoint":"https://api.example.com/v1","model":"gpt-x","supportsTools":true,
       "credentialKind":"OWN","credentialOrigin":"https://other.example.com","credential":"$ownSecret"}
    """.trimIndent()
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())
  }

  @Test
  fun `reconfiguration works after corruption and clear removes the record`() {
    val storage = FakeStorage(StoredRecord.Present("broken"))
    val repository = ModelConfigRepository(storage, FakeCipher())

    assertEquals(SaveResult.Saved, repository.update(own()))
    assertNotNull(ready(repository).credentialFor(api))

    assertEquals(SaveResult.Saved, repository.clear())
    assertEquals(StoredRecord.Absent, storage.record)
    assertEquals(ModelConfigState.NotConfigured, repository.read())
  }

  @Test
  fun `a failed clear leaves the prior configuration`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own())
    storage.failRemoves = true

    assertEquals(ConfigError.STORAGE_FAILED, rejected(repository.clear()))

    assertEquals(ownSecret, ready(repository).credentialFor(api))
  }

  @Test
  fun `configuration errors and values never expose the credential`() {
    val urlSecret = "test-url-secret"
    val update = own(endpoint = "https://user:" + urlSecret + "@api.example.com/v1")
    val rejected = ModelConfigRepository(FakeStorage(), FakeCipher()).update(update)
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own())
    val state = repository.read()

    for (text in listOf(
      update.toString(),
      rejected.toString(),
      state.toString(),
      ready(repository).toString(),
      storage.record.toString(),
    )) {
      assertFalse(text.contains(ownSecret))
      assertFalse(text.contains(urlSecret))
    }
  }
}
