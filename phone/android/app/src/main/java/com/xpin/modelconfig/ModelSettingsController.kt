package com.xpin.modelconfig

enum class ModelSettingsStatus {
  NOT_CONFIGURED,
  READY,
  RECONFIGURE_REQUIRED,
}

enum class ModelSettingsError(val message: String) {
  INVALID_ENDPOINT("服务地址格式无效，请输入以 https:// 开头的完整地址"),
  INSECURE_ENDPOINT("服务地址必须使用 HTTPS"),
  ENDPOINT_HAS_USER_INFO("服务地址不能包含账号或密码"),
  ENDPOINT_HAS_QUERY("服务地址不能包含查询参数（? 后面的内容）"),
  ENDPOINT_HAS_FRAGMENT("服务地址不能包含 # 片段"),
  INVALID_MODEL("请填写模型名称，且不能包含控制字符"),
  MISSING_CREDENTIAL("请填写密钥"),
  INVALID_CREDENTIAL("密钥格式无效，不能包含换行或控制字符"),
  CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL("服务地址已更改，请重新填写新密钥"),
  CREDENTIAL_REUSED_ON_BASE_URL_CHANGE("服务地址已更改，不能继续使用旧密钥，请填写新密钥"),
  CREDENTIAL_KIND_CHANGE_REQUIRES_NEW_SECRET("更换密钥类型时请填写新密钥"),
  ENCRYPTION_FAILED("无法加密保存，原有配置未改变，请重试"),
  STORAGE_FAILED("保存失败，原有配置未改变，请重试"),
  CLEAR_FAILED("清除失败，原有配置未改变，请重试"),
}

/** Secret-free view of the persisted configuration for the settings UI and tests. */
data class ModelSettingsSummary(
  val status: ModelSettingsStatus,
  val endpoint: String = "",
  val model: String = "",
  val supportsTools: Boolean = true,
  val credentialKind: CredentialKind? = null,
  val reconfigureReason: ReconfigureReason? = null,
) {
  val configured: Boolean
    get() = status == ModelSettingsStatus.READY

  override fun toString(): String =
    "ModelSettingsSummary(status=$status, endpoint=$endpoint, model=$model, " +
      "supportsTools=$supportsTools, credentialKind=$credentialKind, " +
      "reconfigureReason=$reconfigureReason)"
}

/** Transient form values. The secret is only kept in memory and never rendered by toString. */
data class ModelSettingsForm(
  val endpoint: String = "",
  val model: String = "",
  val supportsTools: Boolean = true,
  val credentialKind: CredentialKind = CredentialKind.OWN,
  val secret: String = "",
) {
  override fun toString(): String =
    "ModelSettingsForm(endpoint=<redacted>, model=$model, supportsTools=$supportsTools, " +
      "credentialKind=$credentialKind, secret=<redacted>)"
}

/** Local settings panel state. It intentionally has no saveable serialization. */
data class ModelSettingsPanel(
  val summary: ModelSettingsSummary = ModelSettingsSummary(ModelSettingsStatus.NOT_CONFIGURED),
  val endpoint: String = "",
  val model: String = "",
  val supportsTools: Boolean = true,
  val credentialKind: CredentialKind = CredentialKind.OWN,
  val secret: String = "",
  val error: ModelSettingsError? = null,
  val notice: String? = null,
  val confirmingClear: Boolean = false,
) {
  fun baseChanged(): Boolean {
    if (!summary.configured) return false
    val parsed = HttpsEndpoint.parse(endpoint)
    return parsed is EndpointResult.Valid && parsed.endpoint.url != summary.endpoint
  }

  override fun toString(): String =
    "ModelSettingsPanel(summary=$summary, endpoint=<redacted>, model=$model, " +
      "supportsTools=$supportsTools, credentialKind=$credentialKind, secret=<redacted>, " +
      "error=$error, notice=$notice, confirmingClear=$confirmingClear)"
}

fun reconfigureMessage(reason: ReconfigureReason): String = when (reason) {
  ReconfigureReason.CORRUPT_STORAGE -> "已保存的模型配置损坏，请重新填写并保存。"
  ReconfigureReason.CRYPTO_FAILURE -> "配置解密失败（可能因换机或系统密钥失效），请重新填写密钥并保存。"
}

fun statusMessage(summary: ModelSettingsSummary): String = when (summary.status) {
  ModelSettingsStatus.NOT_CONFIGURED -> "尚未配置模型服务。填写并保存后才会使用模型服务。"
  ModelSettingsStatus.READY ->
    "已保存。密钥不会回显；服务地址不变时，留空密钥会沿用已保存的密钥。"
  ModelSettingsStatus.RECONFIGURE_REQUIRED ->
    reconfigureMessage(summary.reconfigureReason ?: ReconfigureReason.CORRUPT_STORAGE)
}

/**
 * Settings actions over T04's shared encrypted repository. No network calls happen here; the UI
 * only reads and writes the same record used by later consumers.
 */
class ModelSettingsController(
  private val repository: ModelConfigRepository,
) {
  @Synchronized
  fun panel(): ModelSettingsPanel {
    val summary = load()
    return ModelSettingsPanel(
      summary = summary,
      endpoint = summary.endpoint,
      model = summary.model,
      supportsTools = summary.supportsTools,
      credentialKind = summary.credentialKind ?: CredentialKind.OWN,
    )
  }

  @Synchronized
  fun load(): ModelSettingsSummary = when (val state = repository.read()) {
    ModelConfigState.NotConfigured -> ModelSettingsSummary(ModelSettingsStatus.NOT_CONFIGURED)
    is ModelConfigState.ReconfigureRequired -> ModelSettingsSummary(
      status = ModelSettingsStatus.RECONFIGURE_REQUIRED,
      reconfigureReason = state.reason,
    )
    is ModelConfigState.Ready -> ModelSettingsSummary(
      status = ModelSettingsStatus.READY,
      endpoint = state.config.endpoint.url,
      model = state.config.model.id,
      supportsTools = state.config.supportsTools,
      credentialKind = state.config.credentialKind,
    )
  }

  @Synchronized
  fun save(panel: ModelSettingsPanel): ModelSettingsPanel {
    val before = load()
    val form = ModelSettingsForm(
      endpoint = panel.endpoint,
      model = panel.model,
      supportsTools = panel.supportsTools,
      credentialKind = panel.credentialKind,
      secret = panel.secret,
    )
    val error = validate(form, before)
    if (error != null) {
      return panel.copy(summary = before, error = error, notice = null, confirmingClear = false)
    }

    val secret = form.secret.trim()
    val update = ModelConfigUpdate(
      endpoint = form.endpoint,
      model = form.model,
      supportsTools = form.supportsTools,
      credential = if (secret.isEmpty()) {
        null
      } else {
        CredentialInput(form.credentialKind, secret)
      },
    )
    return when (val result = repository.update(update)) {
      SaveResult.Saved -> {
        val summary = load()
        val sameBase = before.configured && summary.endpoint == before.endpoint
        val notice = when {
          !before.configured -> "已保存并加密，密钥不会在界面或日志中显示。"
          secret.isEmpty() -> "已保存，沿用已保存的密钥。"
          sameBase -> "已保存，已用新密钥替换原密钥。"
          else -> "已保存，新密钥仅用于新的服务地址。"
        }
        panel.copy(
          summary = summary,
          endpoint = summary.endpoint,
          model = summary.model,
          supportsTools = summary.supportsTools,
          credentialKind = summary.credentialKind ?: panel.credentialKind,
          secret = "",
          error = null,
          notice = notice,
          confirmingClear = false,
        )
      }
      is SaveResult.Rejected -> panel.copy(
        summary = before,
        error = mapConfigError(result.reason),
        notice = null,
        confirmingClear = false,
      )
    }
  }

  @Synchronized
  fun requestClear(panel: ModelSettingsPanel): ModelSettingsPanel {
    if (panel.summary.status == ModelSettingsStatus.NOT_CONFIGURED) return panel
    return panel.copy(confirmingClear = true, error = null, notice = null, secret = "")
  }

  @Synchronized
  fun cancelClear(panel: ModelSettingsPanel): ModelSettingsPanel =
    panel.copy(confirmingClear = false)

  @Synchronized
  fun confirmClear(panel: ModelSettingsPanel): ModelSettingsPanel {
    if (!panel.confirmingClear) return panel
    return when (repository.clear()) {
      SaveResult.Saved -> panel.copy(
        summary = load(),
        endpoint = "",
        model = "",
        supportsTools = true,
        credentialKind = CredentialKind.OWN,
        secret = "",
        error = null,
        notice = "已清除模型配置，密钥已从本机加密存储中移除。",
        confirmingClear = false,
      )
      is SaveResult.Rejected -> panel.copy(
        summary = load(),
        error = ModelSettingsError.CLEAR_FAILED,
        notice = null,
        confirmingClear = false,
      )
    }
  }

  private fun validate(form: ModelSettingsForm, before: ModelSettingsSummary): ModelSettingsError? {
    val parsedEndpoint = when (val parsed = HttpsEndpoint.parse(form.endpoint)) {
      is EndpointResult.Valid -> parsed.endpoint
      is EndpointResult.Invalid -> return mapConfigError(parsed.error)
    }
    if (ModelSpec.parse(form.model, form.supportsTools) == null) {
      return ModelSettingsError.INVALID_MODEL
    }
    val secret = form.secret.trim()
    if (before.configured && parsedEndpoint.url != before.endpoint && secret.isEmpty()) {
      return ModelSettingsError.CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL
    }
    if (
      before.configured &&
      secret.isEmpty() &&
      before.credentialKind != null &&
      form.credentialKind != before.credentialKind
    ) {
      return ModelSettingsError.CREDENTIAL_KIND_CHANGE_REQUIRES_NEW_SECRET
    }
    return null
  }

  private fun mapConfigError(error: ConfigError): ModelSettingsError = when (error) {
    ConfigError.INVALID_ENDPOINT -> ModelSettingsError.INVALID_ENDPOINT
    ConfigError.INSECURE_ENDPOINT -> ModelSettingsError.INSECURE_ENDPOINT
    ConfigError.ENDPOINT_HAS_USER_INFO -> ModelSettingsError.ENDPOINT_HAS_USER_INFO
    ConfigError.ENDPOINT_HAS_QUERY -> ModelSettingsError.ENDPOINT_HAS_QUERY
    ConfigError.ENDPOINT_HAS_FRAGMENT -> ModelSettingsError.ENDPOINT_HAS_FRAGMENT
    ConfigError.INVALID_MODEL -> ModelSettingsError.INVALID_MODEL
    ConfigError.MISSING_CREDENTIAL -> ModelSettingsError.MISSING_CREDENTIAL
    ConfigError.INVALID_CREDENTIAL -> ModelSettingsError.INVALID_CREDENTIAL
    ConfigError.CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL ->
      ModelSettingsError.CREDENTIAL_REQUIRED_FOR_NEW_BASE_URL
    ConfigError.CREDENTIAL_REUSED_ON_BASE_URL_CHANGE ->
      ModelSettingsError.CREDENTIAL_REUSED_ON_BASE_URL_CHANGE
    ConfigError.ENCRYPTION_FAILED -> ModelSettingsError.ENCRYPTION_FAILED
    ConfigError.STORAGE_FAILED -> ModelSettingsError.STORAGE_FAILED
  }
}
