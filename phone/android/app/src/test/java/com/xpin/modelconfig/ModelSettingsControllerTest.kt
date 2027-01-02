package com.xpin.modelconfig

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

private class SettingsFakeStorage(
  initial: StoredRecord = StoredRecord.Absent,
) : ModelConfigStorage {
  var record: StoredRecord = initial
  var failWrites = false
  var failRemoves = false
  var writeCalls = 0

  override fun read(): StoredRecord = record

  override fun write(payload: String): Boolean {
    writeCalls += 1
    if (failWrites) return false
    record = StoredRecord.Present(payload)
    return true
  }

  override fun remove(): Boolean {
    if (failRemoves) return false
    record = StoredRecord.Absent
    return true
  }
}

private class SettingsFakeCipher : ModelSecretCipher {
  override fun encrypt(plain: String): String =
    PREFIX + Base64.getEncoder().encodeToString(plain.toByteArray(Charsets.UTF_8))

  override fun decrypt(payload: String): String? {
    if (!payload.startsWith(PREFIX)) return null
    return try {
      String(Base64.getDecoder().decode(payload.removePrefix(PREFIX)), Charsets.UTF_8)
    } catch (e: Exception) {
      null
    }
  }

  companion object {
    const val PREFIX = "settings-fake:"
  }
}

class ModelSettingsControllerTest {
  private val ownSecret = "fixture-own-settings-key"
  private val freshSecret = "fixture-fresh-settings-key"
  private val inviteSecret = "fixture-invite-settings-key"
  private val api = "https://api.example.com/v1"
  private val friend = "https://api.example.com/friend-a/v1"
  private val other = "https://other.example.com/v1"

  private fun controller(
    storage: SettingsFakeStorage = SettingsFakeStorage(),
    cipher: SettingsFakeCipher = SettingsFakeCipher(),
  ): ModelSettingsController = ModelSettingsController(
    ModelConfigRepository(storage, cipher),
  )

  private fun configuredPanel(
    controller: ModelSettingsController,
    secret: String = ownSecret,
    endpoint: String = api,
    kind: CredentialKind = CredentialKind.OWN,
  ): ModelSettingsPanel {
    val initial = controller.panel()
    val saved = controller.save(
      initial.copy(
        endpoint = endpoint,
        model = "gpt-x",
        supportsTools = true,
        credentialKind = kind,
        secret = secret,
      ),
    )
    assertNull(saved.error)
    assertEquals(ModelSettingsStatus.READY, saved.summary.status)
    return saved
  }

  @Test
  fun `fresh storage opens as not configured without a secret`() {
    val panel = controller().panel()

    assertEquals(ModelSettingsStatus.NOT_CONFIGURED, panel.summary.status)
    assertFalse(panel.summary.configured)
    assertEquals("", panel.secret)
    assertEquals("", panel.endpoint)
    assertEquals("", panel.model)
    assertEquals(CredentialKind.OWN, panel.credentialKind)
    assertEquals(true, panel.supportsTools)
    assertTrue(statusMessage(panel.summary).contains("尚未配置"))
  }

  @Test
  fun `own and invite configurations save encrypted and reload without exposing the secret`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)

    val own = configuredPanel(controller)
    val storedOwn = (storage.record as StoredRecord.Present).payload
    assertFalse(storedOwn.contains(ownSecret))
    assertFalse(own.toString().contains(ownSecret))
    assertEquals("", own.secret)
    assertTrue(own.notice.orEmpty().contains("加密"))

    val reopened = controller(storage).panel()
    assertEquals(ModelSettingsStatus.READY, reopened.summary.status)
    assertEquals(api, reopened.summary.endpoint)
    assertEquals("gpt-x", reopened.summary.model)
    assertEquals(CredentialKind.OWN, reopened.summary.credentialKind)
    assertEquals("", reopened.secret)
    assertFalse(reopened.summary.toString().contains(ownSecret))
    assertFalse(statusMessage(reopened.summary).contains(ownSecret))

    val invite = configuredPanel(controller(storage), secret = inviteSecret, kind = CredentialKind.INVITE)
    assertEquals(CredentialKind.INVITE, invite.summary.credentialKind)
    assertFalse((storage.record as StoredRecord.Present).payload.contains(inviteSecret))
  }

  @Test
  fun `blank secret keeps the stored credential when the base URL is unchanged`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    configuredPanel(controller)

    val updated = controller.save(
      controller(storage).panel().copy(
        endpoint = "  https://API.Example.com:443/v1/  ",
        model = "text-model",
        supportsTools = false,
        secret = "   ",
      ),
    )

    assertNull(updated.error)
    assertEquals(ModelSettingsStatus.READY, updated.summary.status)
    assertEquals(api, updated.summary.endpoint)
    assertEquals("text-model", updated.summary.model)
    assertEquals(false, updated.summary.supportsTools)
    assertEquals(CredentialKind.OWN, updated.summary.credentialKind)
    assertEquals("", updated.secret)
    assertTrue(updated.notice.orEmpty().contains("沿用"))
    val reopenedPanel = controller(storage).panel()
    assertEquals(ModelSettingsStatus.READY, reopenedPanel.summary.status)
    val reopened = ModelConfigRepository(storage, SettingsFakeCipher()).read() as ModelConfigState.Ready
    assertEquals(ownSecret, reopened.config.credentialFor("https://api.example.com/v1/chat/completions"))
  }

  @Test
  fun `a new secret replaces the old one on the same base URL and can switch kind`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    configuredPanel(controller)

    val replaced = controller.save(
      controller(storage).panel().copy(
        credentialKind = CredentialKind.INVITE,
        secret = inviteSecret,
      ),
    )

    assertNull(replaced.error)
    assertEquals(CredentialKind.INVITE, replaced.summary.credentialKind)
    assertEquals("", replaced.secret)
    assertTrue(replaced.notice.orEmpty().contains("替换"))
    val stored = (storage.record as StoredRecord.Present).payload
    assertFalse(stored.contains(inviteSecret))
    assertFalse(stored.contains(ownSecret))
    val reopened = ModelConfigRepository(storage, SettingsFakeCipher()).read() as ModelConfigState.Ready
    assertEquals(inviteSecret, reopened.config.credentialFor(api))
  }

  @Test
  fun `changing the base URL without a fresh credential is rejected and keeps the prior config`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    configuredPanel(controller, endpoint = friend)
    val before = (storage.record as StoredRecord.Present).payload

    val rejected = controller.save(
      controller(storage).panel().copy(endpoint = other, secret = ""),
    )

    assertEquals(ModelSettingsError.CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL, rejected.error)
    assertEquals(ModelSettingsStatus.READY, rejected.summary.status)
    assertEquals(friend, rejected.summary.endpoint)
    assertEquals(before, (storage.record as StoredRecord.Present).payload)
  }

  @Test
  fun `changing the base URL rejects reusing the old secret until a fresh one is entered`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    configuredPanel(controller, endpoint = friend)

    val reused = controller.save(
      controller(storage).panel().copy(
        endpoint = other,
        secret = ownSecret,
      ),
    )
    assertEquals(ModelSettingsError.CREDENTIAL_REUSED_ON_BASE_URL_CHANGE, reused.error)
    assertEquals(friend, reused.summary.endpoint)

    val fresh = controller.save(
      reused.copy(
        endpoint = other,
        secret = freshSecret,
      ),
    )
    assertNull(fresh.error)
    assertEquals(other, fresh.summary.endpoint)
    assertEquals("", fresh.secret)
    val stored = (storage.record as StoredRecord.Present).payload
    assertFalse(stored.contains(freshSecret))
    assertFalse(stored.contains(ownSecret))
    val reopened = ModelConfigRepository(storage, SettingsFakeCipher()).read() as ModelConfigState.Ready
    assertEquals(freshSecret, reopened.config.credentialFor(other))
    assertNull(reopened.config.credentialFor(friend))
  }

  @Test
  fun `switching credential kind without a new secret waits for a fresh secret`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    configuredPanel(controller)

    val rejected = controller.save(
      controller(storage).panel().copy(
        credentialKind = CredentialKind.INVITE,
        secret = "",
      ),
    )

    assertEquals(ModelSettingsError.CREDENTIAL_KIND_CHANGE_REQUIRES_NEW_SECRET, rejected.error)
    assertEquals(CredentialKind.OWN, rejected.summary.credentialKind)

    val replaced = controller.save(rejected.copy(secret = inviteSecret))
    assertNull(replaced.error)
    assertEquals(CredentialKind.INVITE, replaced.summary.credentialKind)
  }

  @Test
  fun `validation reports useful Chinese errors and leaves storage untouched`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    val base = controller.panel().copy(model = "gpt-x", secret = ownSecret)

    val cases = listOf(
      base.copy(endpoint = "http://api.example.com/v1") to ModelSettingsError.INSECURE_ENDPOINT,
      base.copy(endpoint = "api.example.com/v1") to ModelSettingsError.INVALID_ENDPOINT,
      base.copy(endpoint = "https://user:$ownSecret@api.example.com/v1") to ModelSettingsError.ENDPOINT_HAS_USER_INFO,
      base.copy(endpoint = "https://api.example.com/v1?key=value") to ModelSettingsError.ENDPOINT_HAS_QUERY,
      base.copy(endpoint = "https://api.example.com/v1#frag") to ModelSettingsError.ENDPOINT_HAS_FRAGMENT,
      base.copy(endpoint = api, model = " ") to ModelSettingsError.INVALID_MODEL,
      base.copy(endpoint = api, secret = " ") to ModelSettingsError.MISSING_CREDENTIAL,
      base.copy(endpoint = api, secret = "bad\nkey") to ModelSettingsError.INVALID_CREDENTIAL,
    )

    for ((input, expected) in cases) {
      val result = controller.save(input)
      assertEquals(expected, result.error)
      assertNotNull(result.error)
      val error = result.error
      assertNotNull(error)
      assertFalse(result.toString().contains(ownSecret))
      assertFalse(error!!.message.contains(ownSecret))
      assertFalse(error.message.isBlank())
      assertEquals(ModelSettingsStatus.NOT_CONFIGURED, result.summary.status)
    }
    assertEquals(0, storage.writeCalls)
    assertEquals(StoredRecord.Absent, storage.record)
  }

  @Test
  fun `encryption and storage failures preserve the previous configuration and report a useful error`() {
    val storage = SettingsFakeStorage()
    val failingCipher = SettingsFakeCipher()
    val repository = ModelConfigRepository(storage, failingCipher)
    val controller = ModelSettingsController(repository)
    configuredPanel(controller)
    val before = (storage.record as StoredRecord.Present).payload

    storage.failWrites = true
    val storageError = controller.save(controller.panel().copy(model = "next-model", secret = ""))
    assertEquals(ModelSettingsError.STORAGE_FAILED, storageError.error)
    assertEquals("gpt-x", storageError.summary.model)
    storage.failWrites = false

    val brokenCipher = ModelConfigRepository(storage, object : ModelSecretCipher {
      override fun encrypt(plain: String): String? = null
      override fun decrypt(payload: String): String? = SettingsFakeCipher().decrypt(payload)
    })
    val cipherError = ModelSettingsController(brokenCipher).save(
      ModelSettingsController(brokenCipher).panel().copy(model = "next-model", secret = ""),
    )
    assertEquals(ModelSettingsError.ENCRYPTION_FAILED, cipherError.error)
    assertEquals(before, (storage.record as StoredRecord.Present).payload)
  }

  @Test
  fun `clear needs explicit confirmation and cancellation leaves config intact`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    val saved = configuredPanel(controller)

    val unchanged = controller.confirmClear(saved)
    assertEquals(ModelSettingsStatus.READY, unchanged.summary.status)
    assertEquals(CredentialKind.OWN, unchanged.summary.credentialKind)

    val asking = controller.requestClear(saved)
    assertTrue(asking.confirmingClear)
    assertEquals(ModelSettingsStatus.READY, asking.summary.status)
    assertTrue((storage.record as StoredRecord.Present).payload.isNotEmpty())

    val cancelled = controller.cancelClear(asking)
    assertFalse(cancelled.confirmingClear)
    assertEquals(ModelSettingsStatus.READY, cancelled.summary.status)

    val cleared = controller.confirmClear(controller.requestClear(saved))
    assertFalse(cleared.confirmingClear)
    assertEquals(ModelSettingsStatus.NOT_CONFIGURED, cleared.summary.status)
    assertEquals("", cleared.endpoint)
    assertEquals("", cleared.model)
    assertEquals("", cleared.secret)
    assertTrue(cleared.notice.orEmpty().contains("清除"))
    assertEquals(StoredRecord.Absent, storage.record)
  }

  @Test
  fun `failed clear keeps the prior configuration`() {
    val storage = SettingsFakeStorage()
    val controller = controller(storage)
    val saved = configuredPanel(controller)
    storage.failRemoves = true

    val failed = controller.confirmClear(controller.requestClear(saved))

    assertEquals(ModelSettingsError.CLEAR_FAILED, failed.error)
    assertEquals(ModelSettingsStatus.READY, failed.summary.status)
    assertEquals(api, failed.summary.endpoint)
    val reopened = ModelConfigRepository(storage, SettingsFakeCipher()).read() as ModelConfigState.Ready
    assertEquals(ownSecret, reopened.config.credentialFor(api))
  }

  @Test
  fun `corrupt or undecryptable records require reconfiguration and allow a fresh save`() {
    val corruptStorage = SettingsFakeStorage(StoredRecord.Present("not-a-record"))
    val corrupt = controller(corruptStorage).panel()
    assertEquals(ModelSettingsStatus.RECONFIGURE_REQUIRED, corrupt.summary.status)
    assertEquals(ReconfigureReason.CORRUPT_STORAGE, corrupt.summary.reconfigureReason)
    assertTrue(statusMessage(corrupt.summary).contains("重新"))

    val cryptoStorage = SettingsFakeStorage(StoredRecord.Present("v2:ciphertext"))
    val crypto = ModelSettingsController(
      ModelConfigRepository(cryptoStorage, SettingsFakeCipher().let { valid ->
        object : ModelSecretCipher {
          override fun encrypt(plain: String): String? = valid.encrypt(plain)
          override fun decrypt(payload: String): String? = null
        }
      }),
    ).panel()
    assertEquals(ModelSettingsStatus.RECONFIGURE_REQUIRED, crypto.summary.status)
    assertEquals(ReconfigureReason.CRYPTO_FAILURE, crypto.summary.reconfigureReason)
    assertTrue(statusMessage(crypto.summary).contains("密钥"))

    val recoveryStorage = SettingsFakeStorage(StoredRecord.Present("not-a-record"))
    val recovery = controller(recoveryStorage)
    val saved = recovery.save(
      recovery.panel().copy(endpoint = api, model = "gpt-x", supportsTools = false, secret = freshSecret),
    )
    assertNull(saved.error)
    assertEquals(ModelSettingsStatus.READY, saved.summary.status)
    assertEquals(false, saved.summary.supportsTools)
  }

  @Test
  fun `forms and panels redact secrets from string output and base change is detectable`() {
    val secret = "fixture-never-print-this-key"
    val form = ModelSettingsForm(
      endpoint = api,
      model = "gpt-x",
      supportsTools = true,
      credentialKind = CredentialKind.OWN,
      secret = secret,
    )
    assertFalse(form.toString().contains(secret))
    assertTrue(form.toString().contains("redacted"))
    assertFalse(form.copy(endpoint = "https://user:$secret@api.example.com/v1").toString().contains(secret))

    val panel = ModelSettingsPanel(
      summary = ModelSettingsSummary(status = ModelSettingsStatus.READY, endpoint = api),
      endpoint = other,
      model = "gpt-x",
      secret = secret,
    )
    assertFalse(panel.toString().contains(secret))
    assertTrue(panel.toString().contains("redacted"))
    assertTrue(panel.baseChanged())
    assertFalse(panel.copy(endpoint = " $api/ ", secret = "").baseChanged())
    assertFalse(panel.copy(summary = ModelSettingsSummary(ModelSettingsStatus.NOT_CONFIGURED), endpoint = other).baseChanged())
  }
}
