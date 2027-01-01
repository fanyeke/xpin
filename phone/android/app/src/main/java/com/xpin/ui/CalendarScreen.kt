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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private data class DemoDay(val weekday: String, val day: String, val dots: List<Boolean>)

private val demoWeek = listOf(
    DemoDay("一", "28", listOf(true)),
    DemoDay("二", "29", listOf()),
    DemoDay("三", "30", listOf(true, true)),
    DemoDay("四", "31", listOf(true, true)),
    DemoDay("五", "1", listOf(false)),
    DemoDay("六", "2", listOf(true)),
    DemoDay("日", "3", listOf(false)),
)

@Composable
fun CalendarScreen(
    state: NekoUiState,
    onToggleTask: (Int) -> Unit,
    onNewTaskDraftChange: (String) -> Unit,
    onAddTask: () -> Unit,
    onClearTasks: () -> Unit,
    onRestoreDemoTasks: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(top = 14.dp, bottom = 88.dp),
    ) {
        ScreenHeader(
            title = "日历",
            subtitle = "第二屏 · 演示日期与本地待办",
        )
        Spacer(Modifier.height(18.dp))
        DemoNoticeBanner("演示原型 · 日期与事项均为模拟数据，不写系统日历、不联网。")
        Spacer(Modifier.height(20.dp))
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "12 月 31 日",
                fontFamily = BrandSerif,
                fontWeight = FontWeight.Bold,
                fontSize = 28.sp,
                letterSpacing = 1.sp,
                color = NekoColors.Ink,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "周四 · 演示日期（非真实系统日期）",
                fontSize = 12.sp,
                color = NekoColors.Muted,
            )
        }
        Spacer(Modifier.height(18.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            demoWeek.forEach { day ->
                val selected = day.day == "31"
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.width(36.dp),
                ) {
                    Text(day.weekday, fontSize = 12.sp, color = NekoColors.Muted)
                    Spacer(Modifier.height(6.dp))
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(if (selected) NekoColors.Ink else androidx.compose.ui.graphics.Color.Transparent),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = day.day,
                            fontSize = 15.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (selected) NekoColors.Page else NekoColors.Ink,
                        )
                    }
                    Spacer(Modifier.height(5.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        day.dots.forEach { record ->
                            Box(
                                modifier = Modifier
                                    .size(4.dp)
                                    .clip(CircleShape)
                                    .background(
                                        when {
                                            record -> NekoColors.Record
                                            else -> NekoColors.Line
                                        },
                                    ),
                            )
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(26.dp))
        SectionTitle("待办")
        Spacer(Modifier.height(8.dp))
        if (state.tasks.isEmpty()) {
            PaperCard(modifier = Modifier.fillMaxWidth(), contentPadding = 24.dp) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = "今天还没有待办",
                        fontFamily = BrandSerif,
                        fontWeight = FontWeight.Bold,
                        fontSize = 19.sp,
                        color = NekoColors.Ink,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "演示空状态：事项为空时仍可查看页面、进入对话和浏览来信。",
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                        color = NekoColors.Muted,
                    )
                    Spacer(Modifier.height(16.dp))
                    PillButton(
                        text = "恢复示例待办",
                        onClick = onRestoreDemoTasks,
                        primary = true,
                    )
                }
            }
        } else {
            PaperCard(modifier = Modifier.fillMaxWidth(), contentPadding = 8.dp) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    state.tasks.forEachIndexed { index, task ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .toggleable(
                                    value = task.done,
                                    role = Role.Checkbox,
                                    onValueChange = { onToggleTask(task.id) },
                                )
                                .padding(horizontal = 14.dp, vertical = 13.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CheckMark(done = task.done)
                            Spacer(Modifier.width(12.dp))
                            Text(
                                text = task.title,
                                fontSize = 16.sp,
                                color = if (task.done) NekoColors.Muted else NekoColors.Ink,
                                textDecoration = if (task.done) TextDecoration.LineThrough else TextDecoration.None,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                text = if (task.done) "已完成" else "待办",
                                fontSize = 11.sp,
                                color = NekoColors.Muted,
                            )
                        }
                        if (index != state.tasks.lastIndex) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp)
                                    .height(1.dp)
                                    .background(NekoColors.Line),
                            )
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BasicTextField(
                value = state.newTaskDraft,
                onValueChange = onNewTaskDraftChange,
                singleLine = true,
                textStyle = TextStyle(fontSize = 15.sp, color = NekoColors.Ink),
                cursorBrush = SolidColor(NekoColors.Ink),
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .semantics { contentDescription = "添加待办输入框" },
                decorationBox = { innerTextField ->
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(24.dp))
                            .background(NekoColors.Quiet)
                            .padding(horizontal = 18.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (state.newTaskDraft.isEmpty()) {
                            Text("添加待办…", fontSize = 15.sp, color = NekoColors.Muted)
                        }
                        innerTextField()
                    }
                },
            )
            Spacer(Modifier.width(8.dp))
            PillButton(
                text = "添加",
                onClick = onAddTask,
                enabled = state.newTaskDraft.isNotBlank(),
                primary = true,
            )
        }
        Spacer(Modifier.height(18.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "演示状态",
                fontSize = 12.sp,
                color = NekoColors.Muted,
                modifier = Modifier.weight(1f),
            )
            if (state.tasks.isEmpty()) {
                QuietButton(text = "恢复示例", onClick = onRestoreDemoTasks)
            } else {
                QuietButton(text = "清空待办（看空状态）", onClick = onClearTasks)
            }
        }
    }
}
