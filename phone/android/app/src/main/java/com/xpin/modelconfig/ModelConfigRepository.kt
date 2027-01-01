package com.xpin.modelconfig

import org.json.JSONObject

/**
 * Validates configuration updates, encrypts the whole record through [cipher], and stores it as
 * one value through [storage]. Reads either return a fully valid configuration or fail closed.
 */
class ModelConfigRepository(
  private val storage: ModelConfigStorage,
  private val cipher: ModelSecretCipher,
) : ModelConfigReader {
  @Synchronized
  override fun read(): ModelConfigState = readState()

  @Synchronized
  fun update(update: ModelConfigUpdate): SaveResult {
    val endpoint = when (val parsed = HttpsEndpoint.parse(update.endpoint)) {
      is EndpointResult.Valid -> parsed.endpoint
      is EndpointResult.Invalid -> return SaveResult.Rejected(parsed.error)
    }
    val model = ModelSpec.parse(update.model, update.supportsTools)
      ?: return SaveResult.Rejected(ConfigError.INVALID_MODEL)

    val provided = update.credential
    val providedSecret = provided?.valueForStorage()
    if (provided != null) {
      if (providedSecret.isNullOrEmpty()) return SaveResult.Rejected(ConfigError.MISSING_CREDENTIAL)
      if (providedSecret.any { it.isISOControl() }) {
        return SaveResult.Rejected(ConfigError.INVALID_CREDENTIAL)
      }
    }

    val existing = (readState() as? ModelConfigState.Ready)?.config
    val kind: CredentialKind
    val secret: String
    if (existing == null) {
      if (provided == null) return SaveResult.Rejected(ConfigError.MISSING_CREDENTIAL)
      kind = provided.kind
      secret = providedSecret!!
    } else if (existing.endpoint.origin == endpoint.origin) {
      if (provided == null) {
        kind = existing.credentialKind
        secret = existing.currentSecret()
      } else {
        kind = provided.kind
        secret = providedSecret!!
      }
    } else {
      if (provided == null) {
        return SaveResult.Rejected(ConfigError.CREDENTIAL_REQUIRED_FOR_NEW_ORIGIN)
      }
      if (providedSecret == existing.currentSecret()) {
        return SaveResult.Rejected(ConfigError.CREDENTIAL_REUSED_ON_ORIGIN_CHANGE)
      }
      kind = provided.kind
      secret = providedSecret!!
    }

    val plain = JSONObject()
      .put("version", RECORD_VERSION)
      .put("endpoint", endpoint.url)
      .put("model", model.id)
      .put("supportsTools", model.supportsTools)
      .put("credentialKind", kind.name)
      .put("credentialOrigin", endpoint.origin)
      .put("credential", secret)
      .toString()

    val encrypted = try {
      cipher.encrypt(plain)
    } catch (e: Exception) {
      null
    }
    if (encrypted.isNullOrBlank()) return SaveResult.Rejected(ConfigError.ENCRYPTION_FAILED)

    val saved = try {
      storage.write(STORAGE_PREFIX + encrypted)
    } catch (e: Exception) {
      false
    }
    if (!saved) return SaveResult.Rejected(ConfigError.STORAGE_FAILED)
    return SaveResult.Saved
  }

  @Synchronized
  fun clear(): SaveResult = try {
    if (storage.remove()) SaveResult.Saved else SaveResult.Rejected(ConfigError.STORAGE_FAILED)
  } catch (e: Exception) {
    SaveResult.Rejected(ConfigError.STORAGE_FAILED)
  }

  private fun readState(): ModelConfigState {
    val record = try {
      storage.read()
    } catch (e: Exception) {
      StoredRecord.Unreadable
    }
    val payload = when (record) {
      StoredRecord.Absent -> return ModelConfigState.NotConfigured
      StoredRecord.Unreadable -> {
        return ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE)
      }
      is StoredRecord.Present -> record.payload
    }

    if (!payload.startsWith(STORAGE_PREFIX)) {
      return ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE)
    }
    val encrypted = payload.removePrefix(STORAGE_PREFIX)
    if (encrypted.isBlank()) {
      return ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE)
    }
    val plain = try {
      cipher.decrypt(encrypted)
    } catch (e: Exception) {
      null
    } ?: return ModelConfigState.ReconfigureRequired(ReconfigureReason.CRYPTO_FAILURE)

    return parseRecord(plain)
  }

  private fun parseRecord(plain: String): ModelConfigState {
    val corrupt = ModelConfigState.ReconfigureRequired(ReconfigureReason.CORRUPT_STORAGE)
    if (plain.isBlank()) return corrupt
    val json = try {
      JSONObject(plain)
    } catch (e: Exception) {
      return corrupt
    }

    val version = json.opt("version")
    if (version !is Number || version.toInt() != RECORD_VERSION) return corrupt

    val endpointRaw = stringField(json, "endpoint") ?: return corrupt
    val endpoint = when (val parsed = HttpsEndpoint.parse(endpointRaw)) {
      is EndpointResult.Valid -> parsed.endpoint
      is EndpointResult.Invalid -> return corrupt
    }

    val modelId = stringField(json, "model") ?: return corrupt
    val supportsTools = json.opt("supportsTools") as? Boolean ?: return corrupt
    val model = ModelSpec.parse(modelId, supportsTools) ?: return corrupt

    val kindRaw = stringField(json, "credentialKind") ?: return corrupt
    val kind = CredentialKind.entries.firstOrNull { it.name == kindRaw } ?: return corrupt

    val origin = stringField(json, "credentialOrigin") ?: return corrupt
    if (origin != endpoint.origin) return corrupt

    val secret = stringField(json, "credential") ?: return corrupt
    if (secret.isBlank() || secret.any { it.isISOControl() }) return corrupt

    return ModelConfigState.Ready(
      ModelConfig(
        endpoint = endpoint,
        model = model,
        credentialKind = kind,
        secret = secret,
        boundOrigin = origin,
      ),
    )
  }

  private fun stringField(json: JSONObject, key: String): String? {
    if (!json.has(key) || json.isNull(key)) return null
    return json.opt(key) as? String
  }

  private companion object {
    const val RECORD_VERSION = 1
    const val STORAGE_PREFIX = "v1:"
  }
}
