package com.xpin.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun ChatScreen(
    state: NekoUiState,
    onDraftChange: (String) -> Unit,
    onSend: () -> Unit,
    onSwitchPersona: (CatPersona) -> Unit,
    onClearQuote: () -> Unit,
    onBack: () -> Unit,
) {
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        runCatching { focusRequester.requestFocus() }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(NekoColors.Page),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(top = 8.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(NekoColors.Quiet)
                    .clickable(
                        role = Role.Button,
                        onClickLabel = "返回双猫主页",
                        onClick = onBack,
                    )
                    .padding(horizontal = 15.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "← 主页",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    color = NekoColors.Ink,
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "共享对话",
                    fontFamily = BrandSerif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp,
                    color = NekoColors.Ink,
                )
                Text(
                    text = "黑猫与白猫共用这一条时间线",
                    fontSize = 11.sp,
                    color = NekoColors.Muted,
                )
            }
            Spacer(Modifier.width(8.dp))
            DemoPill("演示 · 未联网")
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(top = 6.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("本轮回复", fontSize = 12.sp, color = NekoColors.Muted)
            CatPersona.entries.forEach { persona ->
                SelectChip(
                    text = "${persona.label} · ${persona.role}",
                    selected = state.selectedPersona == persona,
                    onClick = { onSwitchPersona(persona) },
                )
            }
        }
        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item(key = "demo-sample") {
                PaperCard(modifier = Modifier.fillMaxWidth(), contentPadding = 16.dp) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            DemoPill("静态示例 · 模拟")
                            Text(
                                text = "用于示意说话者，不是模型回复",
                                fontSize = 11.sp,
                                color = NekoColors.Muted,
                            )
                        }
                        Spacer(Modifier.height(12.dp))
                        DEMO_CHAT_LINES.forEach { line ->
                            Row(
                                modifier = Modifier.padding(vertical = 4.dp),
                                verticalAlignment = Alignment.Top,
                            ) {
                                Text(
                                    text = line.speaker,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (line.speaker == "白猫") NekoColors.Muted else NekoColors.Accent,
                                    modifier = Modifier.width(42.dp),
                                )
                                Text(
                                    text = line.text,
                                    fontSize = 14.sp,
                                    lineHeight = 22.sp,
                                    color = NekoColors.Ink,
                                )
                            }
                        }
                    }
                }
            }
            if (state.messages.isEmpty()) {
                item(key = "empty-chat") {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(20.dp))
                            .border(BorderStroke(1.dp, NekoColors.Line), RoundedCornerShape(20.dp))
                            .padding(horizontal = 18.dp, vertical = 18.dp),
                    ) {
                        Text(
                            text = "还没有你的消息。写点什么开始；演示原型不会发送到网络，也不会调用模型。",
                            fontSize = 13.sp,
                            lineHeight = 21.sp,
                            color = NekoColors.Muted,
                        )
                    }
                }
            }
            if (state.notice != null) {
                item(key = "model-notice") {
                    DemoNoticeBanner(state.notice, accent = false)
                }
            }
            items(state.messages, key = { it.id }) { message ->
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.End,
                ) {
                    if (message.quote != null) {
                        Box(
                            modifier = Modifier
                                .widthIn(max = 300.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(NekoColors.Paper)
                                .border(BorderStroke(1.dp, NekoColors.Line), RoundedCornerShape(14.dp))
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            Text(
                                text = "引用 · ${message.quote}",
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                color = NekoColors.Muted,
                            )
                        }
                        Spacer(Modifier.height(6.dp))
                    }
                    Box(
                        modifier = Modifier
                            .widthIn(max = 300.dp)
                            .clip(RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp))
                            .background(NekoColors.Ink)
                            .padding(horizontal = 16.dp, vertical = 11.dp),
                    ) {
                        Text(
                            text = message.text,
                            fontSize = 15.sp,
                            lineHeight = 23.sp,
                            color = NekoColors.Page,
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "你 · 仅保存在本次本机会话",
                        fontSize = 11.sp,
                        color = NekoColors.Muted,
                    )
                }
            }
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(top = 6.dp, bottom = 8.dp),
        ) {
            if (state.quotedLetter != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(NekoColors.Paper)
                        .border(BorderStroke(1.dp, NekoColors.Line), RoundedCornerShape(16.dp))
                        .padding(start = 12.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "引用 · 《${state.quotedLetter.title}》",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = NekoColors.Ink,
                        )
                        Text(
                            text = state.quotedLetter.excerpt,
                            fontSize = 12.sp,
                            color = NekoColors.Muted,
                            maxLines = 1,
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .clickable(role = Role.Button, onClick = onClearQuote)
                            .padding(horizontal = 12.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "取消引用",
                            fontSize = 12.sp,
                            color = NekoColors.Muted,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
            ) {
                BasicTextField(
                    value = state.draft,
                    onValueChange = onDraftChange,
                    textStyle = TextStyle(
                        fontSize = 16.sp,
                        lineHeight = 22.sp,
                        color = NekoColors.Ink,
                    ),
                    cursorBrush = SolidColor(NekoColors.Ink),
                    maxLines = 4,
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 52.dp)
                        .focusRequester(focusRequester)
                        .semantics { contentDescription = "聊天输入框，保留草稿" },
                    decorationBox = { innerTextField ->
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 52.dp)
                                .clip(RoundedCornerShape(26.dp))
                                .background(NekoColors.Quiet)
                                .padding(horizontal = 18.dp, vertical = 14.dp),
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            if (state.draft.isEmpty()) {
                                Text(
                                    text = "说点什么…",
                                    fontSize = 16.sp,
                                    color = NekoColors.Muted,
                                )
                            }
                            innerTextField()
                        }
                    },
                )
                Spacer(Modifier.width(8.dp))
                PillButton(
                    text = "发送",
                    onClick = onSend,
                    enabled = state.draft.isNotBlank(),
                    primary = true,
                    minHeight = 52.dp,
                )
            }
        }
    }
}
