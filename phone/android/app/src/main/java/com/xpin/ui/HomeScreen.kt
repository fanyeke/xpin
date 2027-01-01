package com.xpin.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun HomeScreen(
    state: NekoUiState,
    onSelectPersona: (CatPersona) -> Unit,
    onOpenChatFromInput: () -> Unit,
) {
    val greeting = when (state.selectedPersona) {
        CatPersona.WHITE -> "慢慢说，我在听。"
        CatPersona.BLACK -> "放这儿，我来记。"
    }
    val conversationSummary = when {
        state.draft.isNotBlank() -> "未发送草稿：${state.draft.trim()}"
        state.messages.isNotEmpty() -> state.messages.last().text
        state.quotedLetter != null -> "已引用《${state.quotedLetter.title}》"
        else -> ""
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(top = 12.dp, bottom = 88.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(text = "Neko Echo", style = BrandTextStyle)
            Spacer(Modifier.weight(1f))
            WaveMark()
            Spacer(Modifier.width(10.dp))
            DemoPill("演示原型")
        }
        Spacer(Modifier.height(8.dp))
        Text(
            text = "四屏原生原型 · 模拟数据，不录音、不联网、不调用模型",
            fontSize = 11.sp,
            color = NekoColors.Muted,
            modifier = Modifier.align(Alignment.Start),
        )
        Spacer(Modifier.height(26.dp))
        DualCatArtwork(
            onSelectPersona = onSelectPersona,
            modifier = Modifier.align(Alignment.CenterHorizontally),
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = greeting,
            fontFamily = FontFamily.Serif,
            fontWeight = FontWeight.SemiBold,
            fontSize = 20.sp,
            letterSpacing = 1.sp,
            color = NekoColors.Ink,
        )
        Spacer(Modifier.height(10.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(NekoColors.Quiet)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Text(
                    text = "本轮回复：${state.selectedPersona.label} · ${state.selectedPersona.role}",
                    fontSize = 12.sp,
                    color = NekoColors.Ink,
                    fontWeight = FontWeight.Medium,
                )
            }
            Spacer(Modifier.width(8.dp))
            Text("点任意一只猫进入共享对话", fontSize = 11.sp, color = NekoColors.Muted)
        }
        Spacer(Modifier.height(26.dp))
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(RoundedCornerShape(28.dp))
                .background(NekoColors.Quiet)
                .clickable(
                    role = Role.Button,
                    onClickLabel = "进入共享对话",
                    onClick = onOpenChatFromInput,
                )
                .padding(horizontal = 20.dp, vertical = 12.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = state.draft.ifBlank { "说点什么…" },
                    modifier = Modifier.weight(1f),
                    fontSize = 16.sp,
                    color = if (state.draft.isBlank()) NekoColors.Muted else NekoColors.Ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    text = "进入对话 →",
                    fontSize = 13.sp,
                    color = NekoColors.Ink,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
        if (state.hasConversation) {
            Spacer(Modifier.height(16.dp))
            PaperCard(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(24.dp))
                    .clickable(role = Role.Button, onClick = onOpenChatFromInput),
                contentPadding = 16.dp,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "继续刚才的对话",
                            fontFamily = BrandFontFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 16.sp,
                            color = NekoColors.Ink,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = conversationSummary,
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                            color = NekoColors.Muted,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = "草稿、选中的猫与对话都会保留",
                            fontSize = 11.sp,
                            color = NekoColors.Muted,
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Text("→", fontSize = 18.sp, color = NekoColors.Muted)
                }
            }
        }
    }
}

private val BrandFontFamily = FontFamily.Serif
