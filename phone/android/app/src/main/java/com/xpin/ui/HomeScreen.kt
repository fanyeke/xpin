package com.xpin.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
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
import androidx.compose.runtime.remember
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun HomeScreen(
    state: NekoUiState,
    recording: RecordingUiState,
    onToggleDark: () -> Unit,
    onGoRecorder: () -> Unit,
    onOpenHistory: () -> Unit,
    onSelectCat: (CatPersona) -> Unit,
    onOpenChatFromInput: () -> Unit,
    onOpenLetter: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    var unsealing by remember { mutableStateOf(false) }
    val dimAlpha by animateFloatAsState(
        targetValue = if (unsealing) 0.18f else 1f,
        animationSpec = tween(250),
        label = "home-unseal-dim",
    )
    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val contentWidth = maxWidth
        val contentHeight = maxHeight
        val sceneWidth = contentWidth - 44.dp
        val skyHeight = maxOf(144.dp, minOf(contentWidth * 0.68f, contentHeight * 0.32f))
        val catSize = minOf(contentWidth * 0.49f, contentHeight * 0.26f)
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 22.dp)
                .padding(bottom = 58.dp),
        ) {
            // Header: brand + live recorder pill + moon + history, matching the v3 source.
            Row(
                modifier = Modifier.fillMaxWidth().height(72.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Neko Echo",
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontStyle = FontStyle.Italic,
                    fontSize = 26.sp,
                    letterSpacing = (-1.4).sp,
                    color = palette.ink,
                )
                Spacer(Modifier.weight(1f))
                LiveRecordingPill(
                    recording = recording,
                    onClick = onGoRecorder,
                )
                IconAction("moon", "切换明暗", onToggleDark)
                IconAction("history", "历史话题", onOpenHistory)
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(skyHeight)
                    .alpha(dimAlpha),
                contentAlignment = Alignment.Center,
            ) {
                // Soft orbital ring behind the cat mark.
                Box(
                    modifier = Modifier
                        .fillMaxWidth(0.97f)
                        .height(skyHeight * 0.64f)
                        .graphicsLayer { rotationZ = -18f }
                        .border(1.dp, Color(0x26BA7A44), CircleShape),
                )
                Sparkle("✦", Modifier.offset(x = sceneWidth * 0.12f, y = skyHeight * 0.26f), 17)
                Sparkle("✧", Modifier.align(Alignment.TopEnd).offset(x = -sceneWidth * 0.12f, y = skyHeight * 0.14f), 17)
                Sparkle("✦", Modifier.align(Alignment.BottomEnd).offset(x = -sceneWidth * 0.20f, y = -skyHeight * 0.21f), 11)

                DualCatCanvas(modifier = Modifier.size(catSize))
                val blackInteraction = remember { MutableInteractionSource() }
                Box(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .offset(x = sceneWidth * 0.25f, y = skyHeight * 0.10f)
                        .size(sceneWidth * 0.50f, skyHeight * 0.44f)
                        .clip(CircleShape)
                        .clickable(
                            interactionSource = blackInteraction,
                            indication = null,
                            role = Role.Button,
                            onClickLabel = "和小黑猫聊",
                            onClick = { onSelectCat(CatPersona.BLACK) },
                        )
                        .semantics { contentDescription = "和小黑猫聊" },
                )
                val whiteInteraction = remember { MutableInteractionSource() }
                Box(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .offset(x = sceneWidth * 0.30f, y = skyHeight * 0.54f)
                        .size(sceneWidth * 0.45f, skyHeight * 0.40f)
                        .clip(CircleShape)
                        .clickable(
                            interactionSource = whiteInteraction,
                            indication = null,
                            role = Role.Button,
                            onClickLabel = "和小白猫聊",
                            onClick = { onSelectCat(CatPersona.WHITE) },
                        )
                        .semantics { contentDescription = "和小白猫聊" },
                )
            }

            Text(
                text = "晚上好，\n今天想聊点什么？",
                modifier = Modifier.alpha(dimAlpha).padding(top = 8.dp, bottom = 4.dp),
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.SemiBold,
                fontSize = 34.sp,
                lineHeight = 46.sp,
                letterSpacing = 0.2.sp,
                color = palette.ink,
            )
            Text(
                text = "模拟数据 · 仅界面演示",
                modifier = Modifier.alpha(dimAlpha).padding(bottom = 20.dp),
                fontSize = 11.sp,
                color = palette.dim,
            )

            Box(
                modifier = Modifier.fillMaxWidth().alpha(dimAlpha),
                contentAlignment = Alignment.Center,
            ) {
                NekoEnvelope(
                    onOpen = onOpenLetter,
                    rotationZ = -3f,
                    onOpeningChange = { unsealing = it },
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            // Composer-style chat entrance, with a plus icon rather than a microphone.
            Box(
                modifier = Modifier
                    .alpha(dimAlpha)
                    .padding(top = 22.dp)
                    .fillMaxWidth()
                    .heightIn(min = 55.dp)
                    .shadow(8.dp, RoundedCornerShape(36.dp), clip = false, ambientColor = Color(0x16774521), spotColor = Color(0x16774521))
                    .clip(RoundedCornerShape(36.dp))
                    .background(palette.light)
                    .border(1.dp, Color.White.copy(alpha = 0.6f), RoundedCornerShape(36.dp))
                    .clickable(
                        role = Role.Button,
                        onClickLabel = "进入共享对话",
                        onClick = onOpenChatFromInput,
                    )
                    .padding(start = 17.dp, end = 9.dp, top = 7.dp, bottom = 7.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(10.dp),
                ) {
                    NekoIcon("plus", Modifier.size(20.dp), tint = palette.ink)
                    Text(
                        text = state.draft.ifBlank { "说点什么…" },
                        modifier = Modifier.weight(1f),
                        fontSize = 16.sp,
                        color = if (state.draft.isBlank()) palette.dim else palette.ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Box(
                        modifier = Modifier
                            .size(39.dp)
                            .clip(CircleShape)
                            .background(palette.ink),
                        contentAlignment = Alignment.Center,
                    ) {
                        NekoIcon("send", Modifier.size(20.dp), tint = palette.page)
                    }
                }
            }
        }
    }
}

@Composable
private fun LiveRecordingPill(
    recording: RecordingUiState,
    onClick: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    val twinkle = if (recording.isCapturing) {
        val transition = rememberInfiniteTransition(label = "live-dot")
        val alpha by transition.animateFloat(
            initialValue = 0.35f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1150), repeatMode = RepeatMode.Reverse),
            label = "live-dot-alpha",
        )
        alpha
    } else {
        1f
    }
    val dotColor = when (recording.phase) {
        RecordingUiPhase.RECORDING -> Color(0xFFB44230)
        RecordingUiPhase.SYSTEM_RESTRICTED,
        RecordingUiPhase.UNKNOWN,
        RecordingUiPhase.RECOVERY_FAILED,
        RecordingUiPhase.PERMISSION_DENIED -> Color(0xFFBC7721)
        else -> Color(0xFF90897C)
    }
    Row(
        modifier = Modifier
            .heightIn(min = 31.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(Color(0xFFBC6233).copy(alpha = 0.075f))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "录音状态：${recording.liveLabel}，进入录音与信箱" }
            .padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .alpha(twinkle)
                .clip(CircleShape)
                .background(dotColor),
        )
        Text(
            text = recording.liveLabel,
            fontSize = 12.sp,
            color = palette.ink,
            maxLines = 1,
        )
    }
}

@Composable
private fun Sparkle(text: String, modifier: Modifier = Modifier, size: Int) {
    val transition = rememberInfiniteTransition(label = "sparkle")
    val alpha by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(3000), repeatMode = RepeatMode.Reverse),
        label = "sparkle-alpha",
    )
    Text(
        text = text,
        modifier = modifier.alpha(alpha),
        color = Color(0xFF93673F),
        fontFamily = FontFamily.Serif,
        fontSize = size.sp,
    )
}
