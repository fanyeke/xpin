package com.xpin.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.scrollBy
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.sin

@Composable
fun ChatScreen(
    state: NekoUiState,
    audioPlayingKey: String?,
    audioRemaining: Int,
    onBack: () -> Unit,
    onSwitchRole: () -> Unit,
    onDraftChange: (String) -> Unit,
    onSend: () -> Unit,
    onStopRun: () -> Unit,
    onToggleActiveTrace: () -> Unit,
    onToggleMessageTrace: (Int) -> Unit,
    onClearRef: () -> Unit,
    onQuick: (String) -> Unit,
    onAlertsWarning: (WarningKind) -> Unit,
    onResolveWarning: () -> Unit,
    onRequestPressureDemo: () -> Unit,
    onImportFile: () -> Unit,
    onOpenHistory: () -> Unit,
    onOpenConfig: () -> Unit,
    onDismissChatNotice: () -> Unit,
    onAudioClick: (String, Int) -> Unit,
) {
    val palette = LocalNekoPalette.current
    var showAlerts by rememberSaveable { mutableStateOf(false) }
    var showMore by rememberSaveable { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val density = LocalDensity.current
    val followThresholdPx = with(density) { ChatAutoFollow.THRESHOLD_DP.dp.toPx() }
    var followTail by remember { mutableStateOf(true) }
    var userScrolling by remember { mutableStateOf(false) }
    var programmaticScroll by remember { mutableStateOf(false) }
    var initializedTail by remember { mutableStateOf(false) }
    var previousMessageCount by remember { mutableStateOf(state.messages.size) }
    LaunchedEffect(listState, followThresholdPx) {
        snapshotFlow { listState.isScrollInProgress }.collect { scrolling ->
            if (!scrolling) {
                if (userScrolling) {
                    userScrolling = false
                    val info = listState.layoutInfo
                    val last = info.visibleItemsInfo.lastOrNull()
                    followTail = ChatAutoFollow.isNearBottom(
                        viewportEndOffset = info.viewportEndOffset,
                        totalItemsCount = info.totalItemsCount,
                        lastVisibleIndex = last?.index,
                        lastVisibleEndOffset = last?.let { it.offset + it.size } ?: 0,
                        thresholdPx = followThresholdPx,
                    )
                }
            } else if (!programmaticScroll) {
                userScrolling = true
                followTail = false
            }
        }
    }
    val reveal = remember { Animatable(0f) }
    val composerIn = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay(100)
        reveal.animateTo(1f, tween(500, easing = CubicBezierEasing(0.21f, 1f, 0.32f, 1f)))
    }
    LaunchedEffect(Unit) {
        delay(120)
        composerIn.animateTo(1f, tween(480, easing = CubicBezierEasing(0.21f, 1f, 0.32f, 1f)))
    }
    val streamedLength = state.activeRun?.streamed?.sumOf { it.length } ?: 0
    val stepCount = state.activeRun?.stepViews?.size ?: 0
    LaunchedEffect(state.messages.size, stepCount, streamedLength) {
        withFrameNanos { }
        val ownSend = state.messages.size > previousMessageCount &&
            state.messages.lastOrNull()?.isUser == true
        val shouldFollow = ChatAutoFollow.shouldFollow(
            isInitial = !initializedTail,
            ownSend = ownSend,
            followTail = followTail,
            userScrolling = userScrolling,
        )
        previousMessageCount = state.messages.size
        initializedTail = true
        if (shouldFollow) {
            val total = listState.layoutInfo.totalItemsCount
            if (total > 0) {
                programmaticScroll = true
                try {
                    listState.scrollToTrueEnd(total - 1)
                } finally {
                    programmaticScroll = false
                }
                if (ownSend) followTail = true
            }
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 20.dp)
            .padding(bottom = 15.dp),
    ) {
        PanelTopBar(
            onBack = onBack,
            title = "",
            onBackDescription = "返回",
            trailing = {
                IconAction(
                    icon = "bell",
                    description = "状态预览",
                    onClick = { showAlerts = true },
                    badge = state.warning != null,
                )
                IconAction(
                    icon = "history",
                    description = "历史话题",
                    onClick = onOpenHistory,
                )
            },
            center = {
                RoleSwitcher(
                    role = state.role,
                    pressure = state.pressure,
                    onClick = onSwitchRole,
                )
            },
        )
        if (state.warning != null) {
            val (text, action) = warningTextAndAction(state)
            NoticeBox(
                text = text,
                actionLabel = action,
                onAction = onResolveWarning,
                modifier = Modifier.padding(bottom = 9.dp),
            )
        }
        state.chatNotice?.let { notice ->
            NoticeBox(
                text = notice.message,
                actionLabel = if (notice.action == ChatNoticeAction.OPEN_HUB) "前往日常" else "知道了",
                onAction = {
                    if (notice.action == ChatNoticeAction.OPEN_HUB) onOpenConfig() else onDismissChatNotice()
                },
                modifier = Modifier.padding(bottom = 9.dp),
            )
        }
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .graphicsLayer {
                    alpha = reveal.value
                    translationY = (1f - reveal.value) * 17.dp.toPx()
                },
            contentPadding = PaddingValues(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(0.dp),
        ) {
            item(key = "chat-caption") {
                Text(
                    text = "真实对话 · 仅在发送时请求你配置的模型服务",
                    fontSize = 11.sp,
                    color = palette.dim.copy(alpha = 0.85f),
                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
                )
            }
            items(state.messages, key = { it.id }) { message ->
                ChatMessageRow(
                    message = message,
                    audioPlayingKey = audioPlayingKey,
                    audioRemaining = audioRemaining,
                    onToggleTrace = { onToggleMessageTrace(message.id) },
                    onAudioClick = onAudioClick,
                )
            }
            state.activeRun?.let { run ->
                item(key = "active-run") {
                    ActiveRunRow(
                        run = run,
                        onToggleTrace = onToggleActiveTrace,
                    )
                }
            }
            if (!state.expanded) {
                item(key = "quick-chips") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 42.dp, top = 4.dp, bottom = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        QuickChip("帮我理一理") { onQuick("帮我理一理") }
                        QuickChip("接着说") { onQuick("接着说") }
                        QuickChip("说详细点") { onQuick("说详细点") }
                    }
                }
            }
        }
        if (state.ref.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 7.dp)
                    .graphicsLayer {
                        alpha = composerIn.value
                        translationY = (1f - composerIn.value) * 15.dp.toPx()
                    }
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.border)
                    .padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = state.ref,
                    fontSize = 13.sp,
                    color = palette.ink,
                    modifier = Modifier.weight(1f),
                )
                Box(
                    modifier = Modifier
                        .heightIn(min = 36.dp)
                        .widthIn(min = 36.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .clickable(role = Role.Button, onClick = onClearRef)
                        .semantics { contentDescription = "取消引用" },
                    contentAlignment = Alignment.Center,
                ) {
                    Text("×", fontSize = 20.sp, color = palette.ink)
                }
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .graphicsLayer {
                    alpha = composerIn.value
                    translationY = (1f - composerIn.value) * 15.dp.toPx()
                }
                .clip(RoundedCornerShape(36.dp))
                .background(palette.light)
                .border(1.dp, Color.White.copy(alpha = 0.6f), RoundedCornerShape(36.dp))
                .padding(start = 15.dp, end = 9.dp, top = 7.dp, bottom = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            IconAction(
                icon = "plus",
                description = "更多",
                onClick = { showMore = true },
                modifier = Modifier.widthIn(min = 34.dp),
            )
            BasicTextField(
                value = state.draft,
                onValueChange = onDraftChange,
                singleLine = true,
                textStyle = TextStyle(fontSize = 16.sp, color = palette.ink),
                cursorBrush = SolidColor(palette.ink),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = {
                    if (!state.pending) onSend()
                }),
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 39.dp)
                    .semantics { contentDescription = "消息输入框" },
                decorationBox = { inner ->
                    Box(contentAlignment = Alignment.CenterStart) {
                        if (state.draft.isEmpty()) {
                            Text("说点什么…", fontSize = 16.sp, color = palette.dim)
                        }
                        inner()
                    }
                },
            )
            IconAction(
                icon = "clip",
                description = "选择文件",
                onClick = onImportFile,
                modifier = Modifier.widthIn(min = 34.dp),
            )
            Box(
                modifier = Modifier
                    .size(39.dp)
                    .clip(CircleShape)
                    .background(palette.ink)
                    .clickable(
                        role = Role.Button,
                        onClick = { if (state.pending) onStopRun() else onSend() },
                    )
                    .semantics { contentDescription = if (state.pending) "停止回答" else "发送" },
                contentAlignment = Alignment.Center,
            ) {
                NekoIcon(
                    if (state.pending) "stop" else "send",
                    Modifier.size(18.dp),
                    tint = palette.page,
                )
            }
        }
    }

    if (showMore) {
        NekoDialog(title = "聊天", onDismiss = { showMore = false }) {
            ChatMenuRow("选择文件") {
                showMore = false
                onImportFile()
            }
            ChatMenuRow("预览头像动效（演示）") {
                showMore = false
                onRequestPressureDemo()
            }
            ChatMenuRow("历史话题") {
                showMore = false
                onOpenHistory()
            }
        }
    }

    if (showAlerts) {
        NekoDialog(title = "模拟状态预览", onDismiss = { showAlerts = false }) {
            Text(
                text = "以下仅模拟界面警告样式，不会改变真实模型配置，可随时恢复。",
                fontSize = 13.sp,
                color = palette.dim,
                modifier = Modifier.padding(bottom = 8.dp),
            )
            if (state.warning != null) {
                val (text, action) = warningTextAndAction(state)
                NoticeBox(
                    text = text,
                    actionLabel = action,
                    onAction = {
                        showAlerts = false
                        onResolveWarning()
                    },
                    modifier = Modifier.padding(bottom = 9.dp),
                )
            }
            NekoDemo.warningButtonLabels.forEach { (kind, label) ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable(role = Role.Button) {
                            showAlerts = false
                            onAlertsWarning(kind)
                        }
                        .padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label, fontSize = 14.sp, color = palette.ink, modifier = Modifier.weight(1f))
                    NekoIcon("right", Modifier.size(16.dp), tint = palette.dim)
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button) {
                        showAlerts = false
                        onRequestPressureDemo()
                    }
                    .padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("预览头像整理动效", fontSize = 14.sp, color = palette.ink, modifier = Modifier.weight(1f))
            }
        }
    }
}


/** Aligns the last item to the viewport top, then keeps scrolling if a very tall item exceeds it. */
private suspend fun androidx.compose.foundation.lazy.LazyListState.scrollToTrueEnd(lastIndex: Int) {
    scrollToItem(lastIndex)
    var pass = 0
    while (pass < 8) {
        val info = layoutInfo
        val last = info.visibleItemsInfo.lastOrNull() ?: break
        val overflow = ChatAutoFollow.distancePastViewportEnd(
            viewportEndOffset = info.viewportEndOffset,
            lastVisibleEndOffset = last.offset + last.size,
        )
        if (overflow <= 0 && !canScrollForward) break
        val request = if (overflow > 0) overflow.toFloat() + 1f else 100_000f
        val consumed = scrollBy(request)
        pass++
        if (consumed <= 0f && !canScrollForward) break
    }
}

@Composable
private fun RoleSwitcher(role: CatPersona, pressure: Int, onClick: () -> Unit) {
    val palette = LocalNekoPalette.current
    val scale = remember { androidx.compose.animation.core.Animatable(1f) }
    val land = remember { Animatable(0f) }
    LaunchedEffect(role) {
        scale.snapTo(0.4f)
        scale.animateTo(1f, androidx.compose.animation.core.spring(dampingRatio = 0.5f, stiffness = 420f))
    }
    LaunchedEffect(Unit) {
        land.animateTo(1f, tween(174, delayMillis = 406, easing = LinearEasing))
    }
    Row(
        modifier = Modifier
            .heightIn(min = 44.dp)
            .graphicsLayer { alpha = land.value }
            .clip(RoundedCornerShape(999.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "切换回复头像" }
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        CatAvatar(
            role = role,
            big = true,
            pressure = pressure,
            modifier = Modifier.graphicsLayer {
                scaleX = scale.value
                scaleY = scale.value
            },
        )
        NekoIcon("down", Modifier.size(15.dp), tint = palette.dim)
    }
}

@Composable
private fun ChatMessageRow(
    message: ChatMessage,
    audioPlayingKey: String?,
    audioRemaining: Int,
    onToggleTrace: () -> Unit,
    onAudioClick: (String, Int) -> Unit,
) {
    val palette = LocalNekoPalette.current
    if (message.timestamp != null) {
        Text(
            text = message.timestamp,
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 16.dp),
            fontSize = 12.sp,
            color = palette.dim,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        return
    }
    if (message.isUser) {
        Box(modifier = Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 17.dp)) {
            Column(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .widthIn(max = 290.dp)
                    .clip(RoundedCornerShape(19.dp, 19.dp, 5.dp, 19.dp))
                    .background(palette.mine)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                if (message.quote != null) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 8.dp)
                            .clip(RoundedCornerShape(13.dp))
                            .background(Color.White.copy(alpha = 0.35f))
                            .padding(10.dp),
                    ) {
                        Text(message.quote, fontSize = 13.sp, color = palette.mineInk)
                    }
                }
                Text(
                    text = message.text,
                    fontSize = 15.sp,
                    lineHeight = 25.sp,
                    color = palette.mineInk,
                )
            }
        }
        return
    }
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CatAvatar(role = message.role, modifier = Modifier.padding(top = 2.dp))
        Column(modifier = Modifier.weight(1f)) {
            message.paragraphs.forEachIndexed { index, block ->
                if (index > 0) Spacer(Modifier.height(8.dp))
                Text(
                    text = block.text,
                    fontSize = if (block.small) 12.sp else 15.sp,
                    lineHeight = if (block.small) 18.sp else 25.sp,
                    color = if (block.small) palette.dim else palette.ink,
                )
            }
            if (message.audioSeconds != null) {
                val key = "msg-${message.id}"
                val playing = audioPlayingKey == key
                Spacer(Modifier.height(9.dp))
                MockAudioButton(
                    seconds = message.audioSeconds,
                    displaySeconds = if (playing) audioRemaining else message.audioSeconds,
                    playing = playing,
                    onClick = { onAudioClick(key, message.audioSeconds) },
                )
            }
            if (message.small != null) {
                Spacer(Modifier.height(4.dp))
                Text(message.small, fontSize = 12.sp, color = palette.dim)
            }
            if (message.trace != null) {
                Spacer(Modifier.height(6.dp))
                TraceBlock(
                    title = message.trace.title,
                    steps = message.trace.steps,
                    expanded = message.trace.expanded,
                    running = false,
                    hasSteps = true,
                    onToggle = onToggleTrace,
                )
            }
            if (message.mutedStatus != null) {
                Spacer(Modifier.height(6.dp))
                Text(message.mutedStatus, fontSize = 12.sp, color = palette.dim)
            }
            if (message.changedNote != null) {
                Spacer(Modifier.height(6.dp))
                Text(message.changedNote, fontSize = 12.sp, color = palette.dim)
            }
        }
    }
}

@Composable
private fun ActiveRunRow(
    run: ActiveRun,
    onToggleTrace: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    val running = run.phase == RunPhase.WAITING || run.phase == RunPhase.STEP_RUNNING
    val streaming = run.phase == RunPhase.STREAMING
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CatAvatar(role = run.role, breathing = running, modifier = Modifier.padding(top = 2.dp))
        Column(modifier = Modifier.weight(1f)) {
            val showTrace = run.steps.isNotEmpty() || running
            if (showTrace) {
                TraceBlock(
                    title = run.title,
                    steps = run.stepViews,
                    expanded = run.stepsExpanded,
                    running = running,
                    hasSteps = run.stepViews.isNotEmpty(),
                    onToggle = onToggleTrace,
                )
            }
            run.streamed.forEachIndexed { index, text ->
                if (index > 0) Spacer(Modifier.height(8.dp))
                val small = run.reply.getOrNull(index)?.small ?: false
                val isLast = index == run.streamed.lastIndex
                val content = if (streaming && isLast) {
                    buildAnnotatedString {
                        append(text)
                        withStyle(SpanStyle(color = Color(0xFFB47C50))) { append("▍") }
                    }
                } else {
                    buildAnnotatedString { append(text) }
                }
                Text(
                    text = content,
                    fontSize = if (small) 12.sp else 15.sp,
                    lineHeight = if (small) 18.sp else 25.sp,
                    color = if (small) palette.dim else palette.ink,
                )
            }
        }
    }
}

@Composable
private fun TraceBlock(
    title: String,
    steps: List<TraceStepView>,
    expanded: Boolean,
    running: Boolean,
    hasSteps: Boolean,
    onToggle: () -> Unit,
) {
    val palette = LocalNekoPalette.current
    val arrow = animateFloatAsStateCompat(if (expanded) 180f else 0f)
    Column(modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
        Row(
            modifier = Modifier
                .heightIn(min = 32.dp)
                .clip(RoundedCornerShape(999.dp))
                .clickable(enabled = hasSteps, role = Role.Button, onClick = onToggle)
                .semantics {
                    contentDescription = if (expanded) "收起操作步骤" else "展开操作步骤"
                },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            Text(title, fontSize = 12.sp, color = palette.dim)
            if (running) TypingDots()
            if (hasSteps) {
                NekoIcon(
                    "down",
                    Modifier.size(14.dp).graphicsLayer { rotationZ = arrow },
                    tint = palette.dim,
                )
            }
        }
        if (expanded && steps.isNotEmpty()) {
            Column(
                modifier = Modifier
                    .padding(start = 3.dp, top = 6.dp, bottom = 8.dp)
                    .padding(start = 11.dp)
                    .drawBehind {
                        drawLine(
                            color = Color(0xFFB88C5E).copy(alpha = 0.33f),
                            start = Offset(0f, 0f),
                            end = Offset(0f, size.height),
                            strokeWidth = 1.dp.toPx(),
                        )
                    },
            ) {
                Column(modifier = Modifier.padding(start = 1.dp)) {
                    steps.forEach { step ->
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                            verticalAlignment = Alignment.Top,
                            horizontalArrangement = Arrangement.spacedBy(9.dp),
                        ) {
                            NekoIcon(step.glyph, Modifier.padding(top = 2.dp).size(16.dp), tint = palette.dim)
                            Column(modifier = Modifier.weight(1f)) {
                                Text(step.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.ink)
                                Text(
                                    text = if (step.state == StepState.BUSY) step.action else step.outcome,
                                    fontSize = 12.sp,
                                    lineHeight = 17.sp,
                                    color = palette.dim,
                                )
                            }
                            Text(
                                text = when (step.state) {
                                    StepState.BUSY -> "进行中"
                                    StepState.SETTLED -> "✓"
                                    StepState.BREAK -> step.outcome
                                },
                                fontSize = 11.sp,
                                color = when (step.state) {
                                    StepState.SETTLED -> Color(0xFF788157)
                                    StepState.BREAK -> Color(0xFFAD5733)
                                    StepState.BUSY -> palette.dim
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun animateFloatAsStateCompat(target: Float): Float {
    val value by androidx.compose.animation.core.animateFloatAsState(
        targetValue = target,
        animationSpec = tween(220),
        label = "trace-arrow",
    )
    return value
}

@Composable
private fun TypingDots() {
    val palette = LocalNekoPalette.current
    val transition = rememberInfiniteTransition(label = "thinking-dots")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(860, easing = LinearEasing)),
        label = "thinking-dots-phase",
    )
    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        repeat(3) { index ->
            val local = (phase - index * 0.13f + 1f) % 1f
            val leap = if (local < 0.5f) -4f * sin(local * 2f * PI.toFloat()) else 0f
            Box(
                modifier = Modifier
                    .size(4.dp)
                    .graphicsLayer { translationY = leap }
                    .clip(CircleShape)
                    .background(Color(0xFFB07345)),
            )
        }
    }
}

@Composable
private fun QuickChip(text: String, onClick: () -> Unit) {
    val palette = LocalNekoPalette.current
    Box(
        modifier = Modifier
            .heightIn(min = 32.dp)
            .clip(RoundedCornerShape(28.dp))
            .border(1.dp, Color(0xFF9F886C).copy(alpha = 0.5f), RoundedCornerShape(28.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, fontSize = 13.sp, color = palette.ink, maxLines = 1)
    }
}

@Composable
private fun ChatMenuRow(label: String, onClick: () -> Unit) {
    val palette = LocalNekoPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 14.sp, color = palette.ink, modifier = Modifier.weight(1f))
    }
}
