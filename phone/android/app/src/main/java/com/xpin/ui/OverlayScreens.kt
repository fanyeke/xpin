package com.xpin.ui

import androidx.compose.foundation.Image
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xpin.R

@Composable
fun InboxScreen(
    marked: Boolean,
    onBack: () -> Unit,
    onOpenLetter: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 20.dp)
            .padding(bottom = 15.dp),
    ) {
        PanelTopBar(onBack = onBack, title = "信箱")
        Column(modifier = Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .clickable(role = Role.Button, onClick = onOpenLetter)
                    .drawBehind {
                        drawLine(
                            color = palette.border,
                            start = Offset(0f, size.height),
                            end = Offset(size.width, size.height),
                            strokeWidth = 0.8.dp.toPx(),
                        )
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                NekoIcon("note", Modifier.size(23.dp), tint = palette.ink)
                Text(
                    text = "散步的晚上",
                    fontSize = 16.sp,
                    color = palette.ink,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = if (marked) "已收藏" else "昨天",
                    fontSize = 13.sp,
                    color = palette.dim,
                )
            }
            Spacer(Modifier.height(14.dp))
            Text("模拟信箱 · 仅静态样例信件", fontSize = 11.sp, color = palette.dim)
        }
    }
}

@Composable
fun HistoryScreen(
    state: NekoUiState,
    onBack: () -> Unit,
    onQueryChange: (String) -> Unit,
    onSelectTopic: (Int) -> Unit,
    onResumeTopic: (Int) -> Unit,
) {
    val palette = LocalNekoPalette.current
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 20.dp)
            .padding(bottom = 15.dp),
    ) {
        PanelTopBar(onBack = onBack, title = "历史话题")
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(bottom = 20.dp),
        ) {
            BasicTextField(
                value = state.historyQuery,
                onValueChange = onQueryChange,
                singleLine = true,
                textStyle = TextStyle(fontSize = 15.sp, color = palette.ink),
                cursorBrush = SolidColor(palette.ink),
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { contentDescription = "搜话题" },
                decorationBox = { inner ->
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(30.dp))
                            .background(palette.light)
                            .border(1.dp, palette.border, RoundedCornerShape(30.dp))
                            .padding(horizontal = 17.dp, vertical = 10.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (state.historyQuery.isEmpty()) {
                            Text("搜话题或原话", fontSize = 15.sp, color = palette.dim)
                        }
                        inner()
                    }
                },
            )
            Spacer(Modifier.height(8.dp))
            val filtered = state.filteredHistory
            if (filtered.isEmpty()) {
                Text(
                    text = "没有找到这段话题。",
                    fontSize = 15.sp,
                    color = palette.dim,
                    modifier = Modifier.padding(vertical = 18.dp),
                )
            } else {
                var lastGroup = ""
                filtered.forEach { index ->
                    val group = if (index < 2) "今天" else "昨天"
                    if (group != lastGroup) {
                        lastGroup = group
                        Text(
                            text = group,
                            fontSize = 12.sp,
                            letterSpacing = 0.8.sp,
                            color = palette.ink,
                            modifier = Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 3.dp),
                        )
                    }
                    val selected = state.historySelected == index
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp)
                            .clip(RoundedCornerShape(13.dp))
                            .background(if (selected) palette.border else Color.Transparent)
                            .clickable(role = Role.Button) { onSelectTopic(index) }
                            .padding(horizontal = 11.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(13.dp),
                    ) {
                        NekoIcon(NekoDemo.storyIcons[index], Modifier.size(26.dp), tint = palette.ink)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = NekoDemo.stories[index],
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.ink,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = NekoDemo.details[index],
                                fontSize = 12.sp,
                                color = palette.dim,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Text(NekoDemo.storyTimes[index], fontSize = 12.sp, color = palette.dim)
                    }
                }
            }
            if (state.historySelected in NekoDemo.stories.indices) {
                HistoryPreview(
                    index = state.historySelected,
                    onResume = { onResumeTopic(state.historySelected) },
                )
            }
            Spacer(Modifier.height(8.dp))
            Text("模拟历史话题 · 仅本地静态样例", fontSize = 11.sp, color = palette.dim)
        }
    }
}

@Composable
private fun HistoryPreview(index: Int, onResume: () -> Unit) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 13.dp, bottom = 13.dp)
            .aspectRatio(587f / 338f)
            .clip(RoundedCornerShape(17.dp))
            .background(Color(0xFFF9EBDA)),
    ) {
        if (index == 0) {
            Image(
                painter = painterResource(R.drawable.neko_ticket),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                    .drawWithContent {
                        drawContent()
                        drawRect(
                            brush = Brush.horizontalGradient(
                                0f to Color.Transparent,
                                0.62f to Color.Transparent,
                                0.70f to Color.Black,
                                1f to Color.Black,
                            ),
                            blendMode = BlendMode.DstIn,
                        )
                    },
            )
        } else {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(end = 38.dp, top = 40.dp)
                    .size(74.dp)
                    .graphicsLayer {
                        rotationZ = -13f
                        alpha = 0.55f
                    },
            ) {
                NekoIcon(NekoDemo.storyIcons[index], Modifier.fillMaxSize(), tint = palette.ink)
            }
        }
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 16.dp, vertical = 28.dp),
        ) {
            Text(
                text = NekoDemo.stories[index],
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Bold,
                fontSize = 21.sp,
                color = palette.ink,
            )
            Spacer(Modifier.height(12.dp))
            Text(
                text = NekoDemo.details[index],
                fontSize = 14.sp,
                lineHeight = 21.sp,
                color = palette.ink,
                modifier = Modifier.fillMaxWidth(0.62f),
            )
            Spacer(Modifier.weight(1f))
            SolidButton(
                text = "接着聊　↗",
                onClick = onResume,
            )
        }
    }
}

@Composable
fun MemoryScreen(
    state: NekoUiState,
    onBack: () -> Unit,
    onSelectFilter: (MemoryFilter) -> Unit,
    onUpdateMemory: (Int, String) -> Unit,
    onForgetMemory: (Int) -> Unit,
) {
    val palette = LocalNekoPalette.current
    var originalIndex by rememberSaveable { mutableStateOf<Int?>(null) }
    var correctIndex by rememberSaveable { mutableStateOf<Int?>(null) }
    var editText by rememberSaveable { mutableStateOf("") }
    var forgetIndex by rememberSaveable { mutableStateOf<Int?>(null) }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 20.dp)
            .padding(bottom = 15.dp),
    ) {
        PanelTopBar(onBack = onBack, title = "关于我")
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(bottom = 20.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                MemoryFilter.entries.forEach { filter ->
                    FilterChip(
                        text = filter.label,
                        isSelected = state.memoryFilter == filter,
                        onClick = { onSelectFilter(filter) },
                    )
                }
            }
            Spacer(Modifier.height(4.dp))
            state.visibleMemoryIndices.forEach { index ->
                val text = state.memoryText.getOrElse(index) { "" }
                if (text.isBlank()) {
                    Text(
                        text = "这条记忆已移除。",
                        fontSize = 15.sp,
                        color = palette.dim,
                        modifier = Modifier.padding(vertical = 18.dp),
                    )
                } else {
                    MemoryNoteCard(
                        index = index,
                        text = text,
                        onOriginal = { originalIndex = index },
                        onCorrect = {
                            editText = text
                            correctIndex = index
                        },
                        onForget = { forgetIndex = index },
                    )
                }
            }
            Text("模拟记忆样例 · 仅本地演示，不保存到设备。", fontSize = 11.sp, color = palette.dim)
        }
    }

    if (originalIndex != null) {
        val index = originalIndex ?: 0
        NekoDialog(title = "当时说过", onDismiss = { originalIndex = null }) {
            Text(
                text = NekoDemo.memoryOriginals.getOrElse(index) { "" },
                fontSize = 15.sp,
                lineHeight = 24.sp,
                color = palette.ink,
            )
        }
    }
    if (correctIndex != null) {
        val index = correctIndex ?: 0
        NekoDialog(title = "纠正记忆", onDismiss = { correctIndex = null }) {
            DemoTextField(
                value = editText,
                onValueChange = { editText = it },
                placeholder = "记忆内容",
            )
            Spacer(Modifier.height(16.dp))
            SolidButton(
                text = "保存",
                enabled = editText.trim().isNotEmpty(),
                onClick = {
                    onUpdateMemory(index, editText)
                    correctIndex = null
                },
            )
        }
    }
    if (forgetIndex != null) {
        val index = forgetIndex ?: 0
        NekoDialog(title = "忘记这条记忆？", onDismiss = { forgetIndex = null }) {
            Text(
                text = "原来的聊天会保留。",
                fontSize = 15.sp,
                color = palette.ink,
            )
            Spacer(Modifier.height(16.dp))
            SolidButton(
                text = "确认忘记",
                onClick = {
                    onForgetMemory(index)
                    forgetIndex = null
                },
            )
        }
    }
}

@Composable
private fun MemoryNoteCard(
    index: Int,
    text: String,
    onOriginal: () -> Unit,
    onCorrect: () -> Unit,
    onForget: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 20.dp)
            .shadow(9.dp, RoundedCornerShape(2.dp), clip = false, ambientColor = Color(0x1C503116), spotColor = Color(0x1C503116))
            .clip(RoundedCornerShape(2.dp))
            .background(palette.page)
            .paperTexture(alpha = 0.42f)
            .drawBehind {
                val step = 30.dp.toPx()
                val x = 10.dp.toPx()
                var y = 15.dp.toPx()
                while (y < size.height) {
                    drawCircle(Color(0xFFBDA485), radius = 2.dp.toPx(), center = Offset(x, y))
                    y += step
                }
            },
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 32.dp, end = 19.dp, top = 28.dp, bottom = 34.dp),
        ) {
            Text(
                text = NekoDemo.memoryList[index],
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Bold,
                fontSize = 23.sp,
                lineHeight = 30.sp,
                color = Color(0xFF342418),
            )
            Spacer(Modifier.height(12.dp))
            Text(
                text = text,
                fontSize = 15.sp,
                lineHeight = 24.sp,
                color = Color(0xFF342418),
            )
            if (index == 1) {
                Spacer(Modifier.height(14.dp))
                Text("1 月 8 日", fontSize = 13.sp, color = Color(0xFF695039))
                Spacer(Modifier.height(6.dp))
                Text("午休读完了一章", fontSize = 15.sp, color = Color(0xFF342418))
                Spacer(Modifier.height(14.dp))
                Text("12 月 20 日", fontSize = 13.sp, color = Color(0xFF695039))
                Spacer(Modifier.height(6.dp))
                Text("睡前读了十分钟", fontSize = 15.sp, color = Color(0xFF342418))
            }
            Spacer(Modifier.height(14.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clickable(role = Role.Button, onClick = onOriginal)
                    .drawBehind {
                        drawLine(
                            color = Color(0xFF946835).copy(alpha = 0.16f),
                            start = Offset(0f, size.height),
                            end = Offset(size.width, size.height),
                            strokeWidth = 0.8.dp.toPx(),
                        )
                    },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("查看原话　›", fontSize = 14.sp, color = Color(0xFF342418))
            }
            Spacer(Modifier.height(18.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                TextAction(text = "纠正", onClick = onCorrect, color = Color(0xFF342418), fontSize = 13)
                TextAction(text = "忘记这条", onClick = onForget, color = Color(0xFF342418), fontSize = 13)
            }
        }
    }
}
