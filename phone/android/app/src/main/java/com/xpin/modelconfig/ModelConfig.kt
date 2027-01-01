package com.xpin.modelconfig

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** How the model credential was obtained. Both kinds use the same persistence path. */
enum class CredentialKind {
  /** A key the user configured for their own model service. */
  OWN,

  /** An independent invitation key issued by a friend's gateway. */
  INVITE,
}

enum class ConfigError {
  INVALID_ENDPOINT,
  INSECURE_ENDPOINT,
  ENDPOINT_HAS_USER_INFO,
  ENDPOINT_HAS_QUERY,
  ENDPOINT_HAS_FRAGMENT,
  INVALID_MODEL,
  MISSING_CREDENTIAL,
  INVALID_CREDENTIAL,
  CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL,
  CREDENTIAL_REUSED_ON_BASE_URL_CHANGE,
  ENCRYPTION_FAILED,
  STORAGE_FAILED,
}

enum class ReconfigureReason {
  CORRUPT_STORAGE,
  CRYPTO_FAILURE,
}

sealed interface EndpointResult {
  data class Valid(val endpoint: HttpsEndpoint) : EndpointResult

  data class Invalid(val error: ConfigError) : EndpointResult
}

/**
 * A validated HTTPS service address. Plain HTTP, embedded accounts, queries and fragments are
 * rejected at this boundary so callers never have to re-check them.
 */
class HttpsEndpoint private constructor(
  val url: String,
  val origin: String,
) {
  override fun toString(): String = url

  override fun equals(other: Any?): Boolean = other is HttpsEndpoint && other.url == url

  override fun hashCode(): Int = url.hashCode()

  companion object {
    fun parse(raw: String): EndpointResult {
      val trimmed = raw.trim()
      val parsed = trimmed.toHttpUrlOrNull()
        ?: return EndpointResult.Invalid(ConfigError.INVALID_ENDPOINT)
      if (parsed.scheme != "https") {
        return EndpointResult.Invalid(ConfigError.INSECURE_ENDPOINT)
      }

      val authority = trimmed.substringAfter("://", "")
        .substringBefore('/')
        .substringBefore('?')
        .substringBefore('#')
      if (authority.contains('@') || parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) {
        return EndpointResult.Invalid(ConfigError.ENDPOINT_HAS_USER_INFO)
      }
      if (parsed.query != null) {
        return EndpointResult.Invalid(ConfigError.ENDPOINT_HAS_QUERY)
      }
      if (parsed.fragment != null) {
        return EndpointResult.Invalid(ConfigError.ENDPOINT_HAS_FRAGMENT)
      }

      val url = parsed.toString().trimEnd('/')
      val origin = parsed.newBuilder()
        .encodedPath("/")
        .query(null)
        .fragment(null)
        .build()
        .toString()
        .trimEnd('/')
      return EndpointResult.Valid(HttpsEndpoint(url, origin))
    }
  }
}

/** Model identifier plus whether the service accepts tool calls for that model. */
data class ModelSpec(
  val id: String,
  val supportsTools: Boolean,
) {
  companion object {
    fun parse(raw: String, supportsTools: Boolean): ModelSpec? {
      val trimmed = raw.trim()
      if (trimmed.isEmpty() || trimmed.any { it.isISOControl() }) return null
      return ModelSpec(trimmed, supportsTools)
    }
  }
}

/** Caller-supplied credential for a configuration update; its string form never shows the key. */
class CredentialInput(
  val kind: CredentialKind,
  secret: String,
) {
  private val value: String = secret.trim()

  internal fun valueForStorage(): String = value

  override fun toString(): String = "CredentialInput(kind=$kind, secret=<redacted>)"
}

/**
 * Full user update. A null credential keeps the stored one only when the normalized service base
 * URL did not change; a different base URL always requires a freshly supplied credential.
 */
class ModelConfigUpdate(
  val endpoint: String,
  val model: String,
  val supportsTools: Boolean,
  val credential: CredentialInput? = null,
) {
  override fun toString(): String =
    "ModelConfigUpdate(endpoint=<redacted>, model=$model, " +
      "supportsTools=$supportsTools, credential=$credential)"
}

/** Read-only configuration handed to the conversation layer. The secret has no public field. */
class ModelConfig internal constructor(
  val endpoint: HttpsEndpoint,
  val model: ModelSpec,
  val credentialKind: CredentialKind,
  private val secret: String,
  private val boundBaseUrl: String,
) {
  val supportsTools: Boolean
    get() = model.supportsTools

  fun credentialFor(target: HttpsEndpoint): String? {
    val allowed = target.url == boundBaseUrl || target.url.startsWith("$boundBaseUrl/")
    return secret.takeIf { allowed }
  }

  /** Returns the credential only for HTTPS targets at or below the bound service base URL. */
  fun credentialFor(targetUrl: String): String? {
    val parsed = HttpsEndpoint.parse(targetUrl)
    return if (parsed is EndpointResult.Valid) credentialFor(parsed.endpoint) else null
  }

  internal fun currentSecret(): String = secret

  override fun toString(): String =
    "ModelConfig(endpoint=$endpoint, model=$model, credentialKind=$credentialKind, " +
      "credential=<redacted>)"
}

sealed interface ModelConfigState {
  data object NotConfigured : ModelConfigState

  data class ReconfigureRequired(val reason: ReconfigureReason) : ModelConfigState

  data class Ready(val config: ModelConfig) : ModelConfigState
}

sealed interface SaveResult {
  data object Saved : SaveResult

  data class Rejected(val reason: ConfigError) : SaveResult
}

/** Read seam for later consumers such as the streaming conversation layer. */
interface ModelConfigReader {
  fun read(): ModelConfigState
}
