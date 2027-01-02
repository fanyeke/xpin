package com.xpin.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpin.modelconfig.AndroidModelConfig
import com.xpin.modelconfig.CredentialKind
import com.xpin.modelconfig.ModelSettingsController
import com.xpin.modelconfig.ModelSettingsPanel
import com.xpin.modelconfig.ModelSettingsStatus
import com.xpin.modelconfig.statusMessage

/**
 * Model service settings connected to T04's real encrypted storage. Only local reads/writes are
 * performed here; nothing in this dialog makes a network request.
 */
@Composable
fun ModelSettingsDialog(onDismiss: () -> Unit) {
    val palette = LocalNekoPalette.current
    val context = LocalContext.current.applicationContext
    val controller = remember(context) {
        ModelSettingsController(AndroidModelConfig.open(context))
    }
    // Intentionally not rememberSaveable: a secret and the edit buffer stay out of saved state.
    // Reopening or a cold restart reloads the encrypted summary from the shared T04 record.
    var panel by remember(controller) { mutableStateOf(controller.panel()) }

    NekoDialog(title = "模型服务", onDismiss = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 480.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            if (panel.confirmingClear) {
                ClearConfirmation(
                    panel = panel,
                    onCancel = { panel = controller.cancelClear(panel) },
                    onConfirm = { panel = controller.confirmClear(panel) },
                )
            } else {
                ModelSettingsForm(
                    panel = panel,
                    onPanelChange = { next ->
                        panel = next.copy(error = null, notice = null)
                    },
                    onSave = { panel = controller.save(panel) },
                    onRequestClear = { panel = controller.requestClear(panel) },
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = "保存只写入本机加密存储，不调用模型；发送聊天时，内容会发送到你填写的服务地址，不会静默改用其他服务。",
                fontSize = 11.sp,
                lineHeight = 16.sp,
                color = palette.dim,
            )
        }
    }
}

@Composable
private fun ModelSettingsForm(
    panel: ModelSettingsPanel,
    onPanelChange: (ModelSettingsPanel) -> Unit,
    onSave: () -> Unit,
    onRequestClear: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    val summary = panel.summary
    val baseChanged = panel.baseChanged()
    val kindChanged = summary.configured &&
        summary.credentialKind != null &&
        panel.credentialKind != summary.credentialKind
    val secretBlank = panel.secret.trim().isEmpty()
    val saveLabel = when {
        !summary.configured -> "保存并加密"
        !secretBlank -> "保存并替换密钥"
        baseChanged || kindChanged -> "保存"
        else -> "保存（保留原密钥）"
    }
    val secretHint = when {
        !summary.configured -> "填写服务提供的密钥"
        baseChanged -> "服务地址已更改，请填写新密钥"
        kindChanged -> "更换密钥类型，请填写新密钥"
        else -> "留空则保留已保存的密钥；填写则替换"
    }

    Text(
        text = statusMessage(summary),
        fontSize = 13.sp,
        lineHeight = 19.sp,
        color = if (summary.status == ModelSettingsStatus.READY) palette.ink else palette.dim,
    )
    if (summary.configured) {
        Spacer(Modifier.height(8.dp))
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(palette.light)
                .padding(horizontal = 12.dp, vertical = 10.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("当前服务：${summary.endpoint}", fontSize = 12.sp, lineHeight = 17.sp, color = palette.ink)
                Text(
                    "模型：${summary.model} · ${if (summary.supportsTools) "支持工具调用" else "仅文字"}",
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    color = palette.ink,
                )
                Text(
                    "密钥：${credentialKindLabel(summary.credentialKind)} · 已加密保存，不回显",
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    color = palette.dim,
                )
            }
        }
    }
    Spacer(Modifier.height(12.dp))

    FieldLabel("服务地址（HTTPS）")
    DemoTextField(
        value = panel.endpoint,
        onValueChange = { onPanelChange(panel.copy(endpoint = it)) },
        placeholder = "https://api.example.com/v1",
    )
    if (baseChanged) {
        Spacer(Modifier.height(5.dp))
        Text(
            text = "服务地址已更改，必须同时填写新密钥；旧密钥只绑定原地址。",
            fontSize = 12.sp,
            lineHeight = 17.sp,
            color = palette.record,
        )
    }
    Spacer(Modifier.height(10.dp))

    FieldLabel("模型名称")
    DemoTextField(
        value = panel.model,
        onValueChange = { onPanelChange(panel.copy(model = it)) },
        placeholder = "例如 gpt-4o-mini",
    )
    Spacer(Modifier.height(10.dp))

    FieldLabel("工具能力")
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(
            text = "支持工具调用",
            isSelected = panel.supportsTools,
            onClick = { onPanelChange(panel.copy(supportsTools = true)) },
        )
        FilterChip(
            text = "仅文字",
            isSelected = !panel.supportsTools,
            onClick = { onPanelChange(panel.copy(supportsTools = false)) },
        )
    }
    if (!panel.supportsTools) {
        Spacer(Modifier.height(5.dp))
        Text(
            text = "仅文字模型仍可聊天，事项请在日历里手工创建。",
            fontSize = 12.sp,
            lineHeight = 17.sp,
            color = palette.dim,
        )
    }
    Spacer(Modifier.height(10.dp))

    FieldLabel("密钥来源")
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(
            text = "自备密钥",
            isSelected = panel.credentialKind == CredentialKind.OWN,
            onClick = { onPanelChange(panel.copy(credentialKind = CredentialKind.OWN)) },
        )
        FilterChip(
            text = "邀请密钥",
            isSelected = panel.credentialKind == CredentialKind.INVITE,
            onClick = { onPanelChange(panel.copy(credentialKind = CredentialKind.INVITE)) },
        )
    }
    Spacer(Modifier.height(5.dp))
    Text(
        text = "自备：填写自己模型服务的密钥。邀请：使用朋友提供的独立邀请密钥。两者共用同一份加密存储。",
        fontSize = 12.sp,
        lineHeight = 17.sp,
        color = palette.dim,
    )
    Spacer(Modifier.height(10.dp))

    FieldLabel("密钥")
    SecretField(
        value = panel.secret,
        onValueChange = { onPanelChange(panel.copy(secret = it)) },
        placeholder = secretHint,
    )
    Spacer(Modifier.height(5.dp))
    Text(
        text = secretHint + "。",
        fontSize = 12.sp,
        lineHeight = 17.sp,
        color = if (baseChanged || kindChanged) palette.record else palette.dim,
    )
    Spacer(Modifier.height(4.dp))
    Text(
        text = "发送聊天时，相关聊天、记忆与转写会按需发送到上方服务地址；云端 ASR 是否上传音频会另行说明。",
        fontSize = 12.sp,
        lineHeight = 17.sp,
        color = palette.dim,
    )

    panel.error?.let { error ->
        Spacer(Modifier.height(10.dp))
        Text(
            text = error.message,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            color = palette.record,
            fontWeight = FontWeight.Medium,
        )
    }
    panel.notice?.let { notice ->
        Spacer(Modifier.height(10.dp))
        Text(
            text = notice,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            color = palette.ink,
        )
    }

    Spacer(Modifier.height(14.dp))
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        SolidButton(
            text = saveLabel,
            onClick = onSave,
            modifier = Modifier.weight(1f),
        )
        if (summary.status != ModelSettingsStatus.NOT_CONFIGURED) {
            TextAction(
                text = "清除配置",
                onClick = onRequestClear,
                color = palette.record,
                fontSize = 13,
            )
        }
    }
}

@Composable
private fun ClearConfirmation(
    panel: ModelSettingsPanel,
    onCancel: () -> Unit,
    onConfirm: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    Text(
        text = "清除模型配置？",
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = palette.ink,
    )
    Spacer(Modifier.height(8.dp))
    Text(
        text = "将删除本机加密保存的服务地址、模型、工具设置和密钥。清除后需重新填写密钥才能再次使用模型；不会删除聊天、记忆或事项。",
        fontSize = 14.sp,
        lineHeight = 21.sp,
        color = palette.ink,
    )
    panel.error?.let { error ->
        Spacer(Modifier.height(10.dp))
        Text(
            text = error.message,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            color = palette.record,
        )
    }
    Spacer(Modifier.height(16.dp))
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        TextAction(
            text = "取消",
            onClick = onCancel,
            color = palette.dim,
            fontSize = 14,
        )
        Spacer(Modifier.weight(1f))
        SolidButton(
            text = "确认清除",
            onClick = onConfirm,
        )
    }
}

@Composable
private fun FieldLabel(text: String) {
    Text(
        text = text,
        fontSize = 12.sp,
        fontWeight = FontWeight.Medium,
        color = LocalNekoPalette.current.dim,
        modifier = Modifier.padding(bottom = 5.dp),
    )
}

@Composable
private fun SecretField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
) {
    val palette = LocalNekoPalette.current
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(
            keyboardType = KeyboardType.Password,
            imeAction = ImeAction.Done,
        ),
        textStyle = TextStyle(fontSize = 15.sp, color = palette.ink),
        cursorBrush = SolidColor(palette.ink),
        modifier = Modifier
            .fillMaxWidth()
            .semantics { contentDescription = "密钥" },
        decorationBox = { inner ->
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.border)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (value.isEmpty()) {
                    Text(placeholder, fontSize = 14.sp, color = palette.dim)
                }
                inner()
            }
        },
    )
}

private fun credentialKindLabel(kind: CredentialKind?): String = when (kind) {
    CredentialKind.OWN -> "自备密钥"
    CredentialKind.INVITE -> "邀请密钥"
    null -> "未保存"
}
