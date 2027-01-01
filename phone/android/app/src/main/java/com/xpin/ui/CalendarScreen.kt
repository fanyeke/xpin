package com.xpin.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val weekNames = listOf("一", "二", "三", "四", "五", "六", "日")

@Composable
fun CalendarScreen(
    state: NekoUiState,
    onSelectDay: (Int) -> Unit,
    onTogglePlan: (Int) -> Unit,
    onToggleHabit: (Int) -> Unit,
    onAddPlan: (String, String) -> Unit,
) {
    val palette = LocalNekoPalette.current
    var showAddDialog by rememberSaveable { mutableStateOf(false) }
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
                text = "一月",
                fontFamily = FontFamily.Serif,
                fontWeight = FontWeight.Bold,
                fontSize = 38.sp,
                lineHeight = 48.sp,
                letterSpacing = 0.6.sp,
                color = palette.ink,
                modifier = Modifier.weight(1f),
            )
            Box(
                modifier = Modifier
                    .size(39.dp)
                    .clip(CircleShape)
                    .background(palette.ink)
                    .clickable(role = Role.Button, onClick = { showAddDialog = true })
                    .semantics { contentDescription = "新建待办" },
                contentAlignment = Alignment.Center,
            ) {
                NekoIcon("plus", Modifier.size(20.dp), tint = palette.page)
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 15.dp, bottom = 19.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            weekNames.forEachIndexed { index, weekday ->
                val selected = state.activeDay == index
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(14.dp))
                        .clickable(role = Role.Button, onClick = { onSelectDay(index) })
                        .padding(vertical = 2.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("周$weekday", fontSize = 12.sp, color = palette.dim)
                    Spacer(Modifier.height(6.dp))
                    Box(
                        modifier = Modifier
                            .size(37.dp)
                            .clip(CircleShape)
                            .background(if (selected) palette.ink else Color.Transparent),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = (index + 4).toString(),
                            fontFamily = FontFamily.Serif,
                            fontSize = 20.sp,
                            color = if (selected) palette.page else palette.ink,
                        )
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(0.8.dp).background(palette.border))
        Spacer(Modifier.height(18.dp))
        Text(
            text = if (state.activeDay == 4) "今天" else "1 月 ${4 + state.activeDay} 日",
            fontFamily = FontFamily.Serif,
            fontWeight = FontWeight.Bold,
            fontSize = 28.sp,
            lineHeight = 36.sp,
            color = palette.ink,
        )
        Spacer(Modifier.height(4.dp))
        val dayPlans = state.plans.filter { it.day == state.activeDay }.sortedBy { it.time }
        if (dayPlans.isEmpty()) {
            Text(
                text = "这天还没有安排。",
                fontSize = 15.sp,
                color = palette.dim,
                modifier = Modifier.padding(vertical = 18.dp),
            )
        } else {
            dayPlans.forEachIndexed { index, plan ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 59.dp)
                        .clickable(role = Role.Checkbox, onClick = { onTogglePlan(plan.id) })
                        .semantics { contentDescription = "${plan.time} ${plan.title}${if (plan.done) "，已完成" else ""}" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Text(
                        text = plan.time,
                        fontFamily = FontFamily.Serif,
                        fontSize = 17.sp,
                        color = palette.dim,
                    )
                    Text(
                        text = plan.title,
                        fontSize = 16.sp,
                        color = if (plan.done) palette.dim else palette.ink,
                        textDecoration = if (plan.done) TextDecoration.LineThrough else TextDecoration.None,
                        modifier = Modifier.weight(1f),
                    )
                    CheckBubble(done = plan.done)
                }
                if (index != dayPlans.lastIndex) {
                    Box(Modifier.fillMaxWidth().height(0.8.dp).background(palette.border))
                }
            }
        }
        Spacer(Modifier.height(20.dp))
        Box(Modifier.fillMaxWidth().height(0.8.dp).background(palette.border))
        Spacer(Modifier.height(32.dp))
        Text(
            text = "习惯",
            fontFamily = FontFamily.Serif,
            fontWeight = FontWeight.Bold,
            fontSize = 28.sp,
            lineHeight = 36.sp,
            color = palette.ink,
        )
        Spacer(Modifier.height(17.dp))
        Row(
            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Spacer(Modifier.weight(2.6f))
            weekNames.forEach { day ->
                Text(
                    text = day,
                    modifier = Modifier.weight(1f),
                    fontSize = 12.sp,
                    color = palette.dim,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
        }
        state.habits.forEach { habit ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 36.dp)
                    .clickable(role = Role.Button, onClick = { onToggleHabit(habit.id) })
                    .padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(2.6f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                ) {
                    NekoIcon(habit.icon, Modifier.size(22.dp), tint = palette.ink)
                    Text(habit.name, fontSize = 14.sp, color = palette.ink, maxLines = 1)
                }
                weekNames.indices.forEach { dayIndex ->
                    Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        val has = dayIndex in habit.days
                        val active = has && dayIndex == state.activeDay
                        val past = has && dayIndex != state.activeDay
                        val bg = when {
                            active -> palette.ink
                            past -> Color(0xFFB68863)
                            else -> palette.border
                        }
                        Box(
                            modifier = Modifier
                                .size(18.dp)
                                .clip(CircleShape)
                                .background(bg),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (active) {
                                Text("✓", fontSize = 11.sp, color = palette.page, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(18.dp))
        Text("模拟日历与习惯 · 仅本地演示，不写系统日历。", fontSize = 11.sp, color = palette.dim)
    }

    if (showAddDialog) {
        var title by rememberSaveable { mutableStateOf("") }
        var time by rememberSaveable { mutableStateOf("15:00") }
        NekoDialog(title = "添加待办", onDismiss = { showAddDialog = false }) {
            DemoTextField(value = title, onValueChange = { title = it }, placeholder = "想做什么？")
            Spacer(Modifier.height(8.dp))
            DemoTextField(value = time, onValueChange = { time = it }, placeholder = "时间（如 15:00）")
            Spacer(Modifier.height(14.dp))
            SolidButton(
                text = "添加",
                enabled = title.isNotBlank(),
                onClick = {
                    onAddPlan(title, time)
                    showAddDialog = false
                },
            )
        }
    }
}

@Composable
private fun CheckBubble(done: Boolean) {
    val palette = LocalNekoPalette.current
    val scale by animateFloatAsState(
        targetValue = if (done) 1f else 0.92f,
        animationSpec = spring(dampingRatio = 0.45f, stiffness = 500f),
        label = "check-pop",
    )
    Box(
        modifier = Modifier
            .size(21.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(CircleShape)
            .background(if (done) palette.ink else Color.Transparent)
            .border(1.dp, if (done) palette.ink else palette.dim, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (done) {
            Text("✓", fontSize = 13.sp, color = palette.page, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
fun DemoTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = TextStyle(fontSize = 15.sp, color = palette.ink),
        cursorBrush = SolidColor(palette.ink),
        modifier = modifier.fillMaxWidth(),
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
                    Text(placeholder, fontSize = 15.sp, color = palette.dim)
                }
                inner()
            }
        },
    )
}
