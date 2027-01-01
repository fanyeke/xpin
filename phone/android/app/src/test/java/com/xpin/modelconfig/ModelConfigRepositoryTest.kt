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
  private val ownSecret = "fixture-own-key"
  private val inviteSecret = "fixture-invite-key"
  private val api = "https://api.example.com/v1"
  private val friendA = "https://api.example.com/friend-a/v1"
  private val friendB = "https://api.example.com/friend-b/v1"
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
  fun `a credential is only handed to its bound base URL and paths below it`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())
    repository.update(own(endpoint = friendA))
    val config = ready(repository)

    assertEquals(ownSecret, config.credentialFor("https://api.example.com/friend-a/v1"))
    assertEquals(ownSecret, config.credentialFor("https://api.example.com:443/friend-a/v1/"))
    assertEquals(ownSecret, config.credentialFor("https://api.example.com/friend-a/v1/chat/completions"))
    assertNull(config.credentialFor("https://api.example.com/friend-b/v1"))
    assertNull(config.credentialFor("https://api.example.com/friend-a/v10"))
    assertNull(config.credentialFor("https://api.example.com/v1"))
    assertNull(config.credentialFor(other))
    assertNull(config.credentialFor("https://api.example.com:8443/friend-a/v1"))
    assertNull(config.credentialFor("http://api.example.com/friend-a/v1"))
    assertNull(config.credentialFor("not a url"))
  }

  @Test
  fun `equivalent base URLs keep the credential across updates and persistence reread`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    val saved = repository.update(own(endpoint = "  https://API.Example.com:443/friend-a/v1/  "))

    assertEquals(SaveResult.Saved, saved)
    assertEquals("https://api.example.com/friend-a/v1", ready(repository).endpoint.url)

    val equivalent = friendA + "/"
    val result = repository.update(
      ModelConfigUpdate(
        "https://api.example.com:443/friend-a/v1/",
        "text-model",
        supportsTools = false,
        credential = null,
      ),
    )

    assertEquals(SaveResult.Saved, result)
    val reopened = ready(ModelConfigRepository(storage, FakeCipher()))
    assertEquals(ModelSpec("text-model", supportsTools = false), reopened.model)
    assertEquals(ownSecret, reopened.credentialFor(friendA))
    assertEquals(ownSecret, reopened.credentialFor(equivalent))
  }

  @Test
  fun `changing only model and capability keeps the existing credential on the same base URL`() {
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
  fun `rotating the credential on the same base URL replaces the old secret`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())
    repository.update(own())
    val rotated = "fixture-rotated-key"

    assertEquals(SaveResult.Saved, repository.update(own(secret = rotated)))
    val config = ready(repository)
    assertEquals(rotated, config.credentialFor(api))
    assertFalse(config.toString().contains(rotated))
    assertFalse(config.toString().contains(ownSecret))
  }

  @Test
  fun `changing base URL without a fresh credential is rejected and keeps the prior state`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own())
    val before = (storage.record as StoredRecord.Present).payload

    val result = repository.update(
      ModelConfigUpdate(other, "gpt-x", supportsTools = true, credential = null),
    )

    assertEquals(ConfigError.CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL, rejected(result))
    assertEquals(before, (storage.record as StoredRecord.Present).payload)
    val config = ready(repository)
    assertEquals("https://api.example.com/v1", config.endpoint.url)
    assertEquals(ownSecret, config.credentialFor(api))
    assertNull(config.credentialFor(other))
  }

  @Test
  fun `changing path on the same host without a fresh credential is rejected and keeps prior persisted state`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own(endpoint = friendA))
    val before = (storage.record as StoredRecord.Present).payload

    val result = repository.update(
      ModelConfigUpdate(friendB, "gpt-x", supportsTools = true, credential = null),
    )

    assertEquals(ConfigError.CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL, rejected(result))
    assertEquals(before, (storage.record as StoredRecord.Present).payload)
    val reopened = ready(ModelConfigRepository(storage, FakeCipher()))
    assertEquals(friendA, reopened.endpoint.url)
    assertEquals(ownSecret, reopened.credentialFor(friendA))
    assertNull(reopened.credentialFor(friendB))
  }

  @Test
  fun `changing base URL while reusing the old secret is rejected and keeps the prior state`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own(endpoint = friendA))

    val sameHostPath = repository.update(own(endpoint = friendB, secret = ownSecret))
    assertEquals(ConfigError.CREDENTIAL_REUSED_ON_BASE_URL_CHANGE, rejected(sameHostPath))
    assertEquals(friendA, ready(repository).endpoint.url)

    val otherHost = repository.update(own(endpoint = other, secret = ownSecret))
    assertEquals(ConfigError.CREDENTIAL_REUSED_ON_BASE_URL_CHANGE, rejected(otherHost))
    assertEquals(friendA, ready(repository).endpoint.url)
  }

  @Test
  fun `changing path on the same host with a fresh credential binds it to the new path across reread`() {
    val storage = FakeStorage()
    val repository = ModelConfigRepository(storage, FakeCipher())
    repository.update(own(endpoint = friendA))
    val fresh = "fixture-fresh-key"

    assertEquals(SaveResult.Saved, repository.update(own(endpoint = friendB, secret = fresh)))

    val stored = (storage.record as StoredRecord.Present).payload
    assertFalse(stored.contains(fresh))
    assertFalse(stored.contains(ownSecret))
    val reopened = ready(ModelConfigRepository(storage, FakeCipher()))
    assertEquals(friendB, reopened.endpoint.url)
    assertEquals(fresh, reopened.credentialFor(friendB))
    assertEquals(fresh, reopened.credentialFor("https://api.example.com/friend-b/v1/chat/completions"))
    assertNull(reopened.credentialFor(friendA))
  }

  @Test
  fun `changing host with a fresh credential binds it to the new base URL`() {
    val repository = ModelConfigRepository(FakeStorage(), FakeCipher())
    repository.update(own())
    val fresh = "fixture-fresh-key"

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
    assertEquals(ConfigError.INVALID_CREDENTIAL, rejected(repository.update(own(secret = "bad" + '\n' + "key"))))

    cipher.failEncrypt = true
    assertEquals(ConfigError.ENCRYPTION_FAILED, rejected(repository.update(own(model = "next-model"))))
    cipher.failEncrypt = false

    storage.failWrites = true
    assertEquals(ConfigError.STORAGE_FAILED, rejected(repository.update(own(model = "next-model"))))
    storage.failWrites = false

    assertEquals(before, (storage.record as StoredRecord.Present).payload)
    val config = ready(ModelConfigRepository(storage, FakeCipher()))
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

    val brokenCryptoStorage = FakeStorage(StoredRecord.Present("v2:payload"))
    val brokenCrypto = FakeCipher().apply { failDecrypt = true }
    val broken = ModelConfigRepository(brokenCryptoStorage, brokenCrypto)
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CRYPTO_FAILURE), broken.read())

    assertEquals(SaveResult.Saved, broken.update(own()))
    assertEquals(ownSecret, ready(ModelConfigRepository(brokenCryptoStorage, FakeCipher())).credentialFor(api))
  }

  @Test
  fun `legacy origin bound record fails closed and never reuses its credential for a path change`() {
    val legacyPlain = """
      {"version":1,"endpoint":"https://api.example.com/friend-a/v1","model":"gpt-x",
       "supportsTools":true,"credentialKind":"OWN","credentialOrigin":"https://api.example.com",
       "credential":"fixture-own-key"}
    """.trimIndent()
    val legacyEncrypted = FakeCipher().encrypt(legacyPlain)!!

    val oldPayload = FakeStorage(StoredRecord.Present("v1:$legacyEncrypted"))
    val oldRepository = ModelConfigRepository(oldPayload, FakeCipher())
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), oldRepository.read())
    assertEquals(
      ConfigError.MISSING_CREDENTIAL,
      rejected(oldRepository.update(ModelConfigUpdate(friendB, "gpt-x", true, credential = null))),
    )

    val oldJsonUnderNewPrefix = FakeStorage(StoredRecord.Present("v2:$legacyEncrypted"))
    val migratedGuess = ModelConfigRepository(oldJsonUnderNewPrefix, FakeCipher())
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), migratedGuess.read())
    assertTrue(migratedGuess.read() !is ModelConfigState.Ready)
  }

  @Test
  fun `a decrypted record with damaged fields or missing binding fails closed`() {
    val cipher = FakeCipher()
    val repository = ModelConfigRepository(FakeStorage(), cipher)
    repository.update(own())

    val corrupted = """
      {"version":3,"endpoint":"https://api.example.com/v1","model":"gpt-x","supportsTools":true,
       "credentialKind":"OWN","credentialBaseUrl":"https://api.example.com/friend-a/v1",
       "credential":"$ownSecret"}
    """.trimIndent()
    cipher.decryptOverride = corrupted
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())

    val missingBinding = """
      {"version":2,"endpoint":"https://api.example.com/v1","model":"gpt-x","supportsTools":true,
       "credentialKind":"OWN","credential":"$ownSecret"}
    """.trimIndent()
    cipher.decryptOverride = missingBinding
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())
  }

  @Test
  fun `a decrypted record with an insecure endpoint or mismatched base URL fails closed`() {
    val cipher = FakeCipher()
    val repository = ModelConfigRepository(FakeStorage(), cipher)
    repository.update(own(endpoint = friendA))

    cipher.decryptOverride = """
      {"version":2,"endpoint":"http://api.example.com/friend-a/v1","model":"gpt-x",
       "supportsTools":true,"credentialKind":"OWN",
       "credentialBaseUrl":"http://api.example.com/friend-a/v1","credential":"$ownSecret"}
    """.trimIndent()
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())

    cipher.decryptOverride = """
      {"version":2,"endpoint":"https://api.example.com/friend-a/v1","model":"gpt-x",
       "supportsTools":true,"credentialKind":"OWN",
       "credentialBaseUrl":"https://api.example.com/friend-b/v1","credential":"$ownSecret"}
    """.trimIndent()
    assertEquals(ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE), repository.read())

    cipher.decryptOverride = """
      {"version":2,"endpoint":"https://api.example.com/friend-a/v1","model":"gpt-x",
       "supportsTools":true,"credentialKind":"OWN",
       "credentialBaseUrl":"https://api.example.com","credential":"$ownSecret"}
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
    val urlSecret = "fixture-url-secret"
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
