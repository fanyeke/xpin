package com.xpin.ui

import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private fun formatTimer(totalSeconds: Int): String {
    val safe = totalSeconds.coerceAtLeast(0)
    val hours = (safe / 3600) % 24
    val minutes = (safe % 3600) / 60
    val seconds = safe % 60
    return "%02d:%02d:%02d".format(hours, minutes, seconds)
}

@Composable
fun RecorderScreen(
    state: NekoUiState,
    onToggleRecording: () -> Unit,
    onStopRecording: () -> Unit,
    onResolveWarning: () -> Unit,
    onOpenInbox: () -> Unit,
    onOpenLetter: () -> Unit,
    onImportFile: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    var dialogTitle by rememberSaveable { mutableStateOf<String?>(null) }
    var unsealing by rememberSaveable { mutableStateOf(false) }
    val dimAlpha by animateFloatAsState(
        targetValue = if (unsealing) 0.18f else 1f,
        animationSpec = tween(250),
        label = "recorder-unseal-dim",
    )
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 22.dp)
            .padding(bottom = 62.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().height(72.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Neko Echo",
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Bold,
                fontStyle = FontStyle.Italic,
                fontSize = 27.sp,
                letterSpacing = (-1.4).sp,
                color = palette.ink,
            )
            Spacer(Modifier.weight(1f))
            DemoMark(compact = true)
            IconAction("settings", "录音设置", onClick = { dialogTitle = "录音设置" })
        }

        if (state.warning == WarningKind.MIC || state.warning == WarningKind.SPACE) {
            val (text, action) = warningTextAndAction(state)
            Spacer(Modifier.height(4.dp))
            NoticeBox(
                text = text,
                actionLabel = action,
                onAction = onResolveWarning,
            )
            Spacer(Modifier.height(9.dp))
        }

        val paused = state.recording != RecordingState.RECORDING
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .alpha(dimAlpha)
                .padding(top = 10.dp, bottom = 25.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
            ) {
                RecordingDot(active = state.recording == RecordingState.RECORDING)
                Spacer(Modifier.width(7.dp))
                Text(
                    text = state.recording.label,
                    fontSize = 15.sp,
                    color = palette.ink,
                    fontWeight = FontWeight.Medium,
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                text = formatTimer(state.timerSeconds),
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Normal,
                fontSize = 52.sp,
                letterSpacing = (-2).sp,
                color = palette.ink,
            )
            Spacer(Modifier.height(10.dp))
            NekoWaves(
                animated = state.recording == RecordingState.RECORDING,
                modifier = Modifier.fillMaxWidth().height(104.dp),
                color = palette.ink,
                centerLine = true,
            )
            Spacer(Modifier.height(16.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(21.dp),
            ) {
                Box(
                    modifier = Modifier
                        .width(112.dp)
                        .height(48.dp)
                        .clip(RoundedCornerShape(32.dp))
                        .background(palette.ink)
                        .clickable(role = Role.Button, onClick = onToggleRecording)
                        .semantics { contentDescription = "暂停或继续模拟录音" },
                    contentAlignment = Alignment.Center,
                ) {
                    NekoIcon(
                        if (state.recording == RecordingState.RECORDING || state.recording == RecordingState.BUSY) "pause" else "play",
                        Modifier.size(18.dp),
                        tint = palette.page,
                    )
                }
                Box(
                    modifier = Modifier
                        .width(49.dp)
                        .height(48.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .border(1.dp, palette.ink, RoundedCornerShape(14.dp))
                        .clickable(role = Role.Button, onClick = onStopRecording)
                        .semantics { contentDescription = "停止" },
                    contentAlignment = Alignment.Center,
                ) {
                    NekoIcon("stop", Modifier.size(15.dp), tint = palette.ink)
                }
            }
            Spacer(Modifier.height(20.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                Box(
                    modifier = Modifier
                        .heightIn(min = 40.dp)
                        .clickable(role = Role.Button) { dialogTitle = "本机录音" }
                        .padding(horizontal = 15.dp, vertical = 7.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("本机录音　↗", fontSize = 14.sp, color = palette.ink)
                }
                Box(Modifier.width(1.dp).height(24.dp).background(palette.border))
                Box(
                    modifier = Modifier
                        .heightIn(min = 40.dp)
                        .clickable(role = Role.Button, onClick = onImportFile)
                        .padding(horizontal = 15.dp, vertical = 7.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("导入文件　↗", fontSize = 14.sp, color = palette.ink)
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(0.8.dp).background(palette.border))

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .alpha(dimAlpha)
                .padding(top = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "信箱",
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Bold,
                fontSize = 28.sp,
                lineHeight = 36.sp,
                color = palette.ink,
            )
            TextAction(text = "全部　›", onClick = onOpenInbox, color = palette.dim, fontSize = 13)
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 24.dp)
                .alpha(dimAlpha),
        ) {
            // Paper label behind the letter envelope, as in the approved source.
            Box(
                modifier = Modifier
                    .fillMaxWidth(0.90f)
                    .height(44.dp)
                    .graphicsLayer { rotationZ = -4f }
                    .shadow(4.dp, RoundedCornerShape(6.dp), clip = false)
                    .clip(RoundedCornerShape(6.dp))
                    .background(palette.page)
                    .padding(start = 32.dp, top = 4.dp, bottom = 4.dp),
            ) {
                Box(Modifier.fillMaxSize().paperTexture(alpha = 0.38f))
                Text(
                    text = "昨天的信",
                    fontFamily = FontFamily.Serif,
                    fontSize = 15.sp,
                    color = Color(0xFF483324),
                    modifier = Modifier.padding(start = 0.dp),
                )
            }
            NekoEnvelope(
                onOpen = onOpenLetter,
                rotationZ = 0f,
                onOpeningChange = { unsealing = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 28.dp),
            )
        }
        Spacer(Modifier.height(28.dp))
        Text(
            text = "模拟录音指示 · 不请求麦克风权限、不启动服务、不产生真实文件。",
            fontSize = 11.sp,
            color = palette.dim,
        )
    }

    if (dialogTitle != null) {
        NekoDialog(title = dialogTitle.orEmpty(), onDismiss = { dialogTitle = null }) {
            Text(
                text = "当前仅预览页面，未连接真实服务。",
                fontSize = 14.sp,
                lineHeight = 22.sp,
                color = palette.dim,
            )
            Spacer(Modifier.height(8.dp))
        }
    }
}

@Composable
private fun RecordingDot(active: Boolean) {
    val palette = LocalNekoPalette.current
    val alpha = if (active) {
        val transition = androidx.compose.animation.core.rememberInfiniteTransition(label = "rec-dot")
        val value by transition.animateFloat(
            initialValue = 0.35f,
            targetValue = 1f,
            animationSpec = androidx.compose.animation.core.infiniteRepeatable(
                androidx.compose.animation.core.tween(1000),
                repeatMode = androidx.compose.animation.core.RepeatMode.Reverse,
            ),
            label = "rec-dot-alpha",
        )
        value
    } else {
        1f
    }
    val color = if (active) palette.record else Color(0xFF998776)
    Box(
        modifier = Modifier
            .size(8.dp)
            .alpha(alpha)
            .clip(CircleShape)
            .background(color),
    )
}

fun warningTextAndAction(state: NekoUiState): Pair<String, String> = when (state.warning) {
    WarningKind.MIC -> {
        val text = if (state.recording != RecordingState.BUSY) {
            "麦克风正由其他应用使用，暂时无法录音。"
        } else {
            "麦克风正由其他应用使用，录音已暂停。"
        }
        text to "模拟释放"
    }
    WarningKind.NET -> "暂时没有网络。草稿还在，恢复后可发送。" to "恢复网络"
    WarningKind.SPACE -> "存储空间不足，已停止录音。" to "模拟清理"
    WarningKind.MODEL -> "模型服务暂时不可用，消息还没发出。" to "重新连接"
    null -> "" to ""
}
