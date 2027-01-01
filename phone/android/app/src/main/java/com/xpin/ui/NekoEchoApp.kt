package com.xpin.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.material3.Surface

private val NekoStateSaver = Saver<NekoUiState, String>(
    save = { it.encodeToJson() },
    restore = { saved -> runCatching { NekoUiState.decodeFromJson(saved) }.getOrNull() },
)

@Composable
fun NekoEchoApp() {
    NekoTheme {
        var state by rememberSaveable(stateSaver = NekoStateSaver) { mutableStateOf(NekoUiState()) }

        BackHandler(enabled = state.canHandleBack) {
            state = if (state.chatOpen) state.closeChatToHome() else state.goHome()
        }

        Surface(
            modifier = Modifier.fillMaxSize(),
            color = NekoColors.Page,
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .safeDrawingPadding(),
            ) {
                if (state.chatOpen) {
                    ChatScreen(
                        state = state,
                        onDraftChange = { state = state.updateDraft(it) },
                        onSend = { state = state.sendMessage() },
                        onSwitchPersona = { state = state.switchPersona(it) },
                        onClearQuote = { state = state.clearQuote() },
                        onBack = { state = state.closeChatToHome() },
                    )
                } else {
                    NekoMainPager(
                        state = state,
                        onStateChange = { state = it },
                    )
                }
            }
        }
    }
}

@Composable
private fun NekoMainPager(
    state: NekoUiState,
    onStateChange: (NekoUiState) -> Unit,
) {
    val pagerState = rememberPagerState(
        initialPage = state.screenIndex,
        pageCount = { NekoScreen.entries.size },
    )
    val currentOnStateChange by rememberUpdatedState(onStateChange)
    val currentState by rememberUpdatedState(state)

    LaunchedEffect(pagerState) {
        snapshotFlow { pagerState.settledPage }.collect { page ->
            if (page != currentState.screenIndex) {
                currentOnStateChange(currentState.swipeTo(page))
            }
        }
    }
    LaunchedEffect(state.screenIndex) {
        if (pagerState.currentPage != state.screenIndex && !pagerState.isScrollInProgress) {
            pagerState.animateScrollToPage(state.screenIndex)
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        HorizontalPager(
            state = pagerState,
            modifier = Modifier.fillMaxSize(),
        ) { page ->
            when (NekoScreen.entries[page]) {
                NekoScreen.HUB -> HubScreen(
                    state = state,
                    onOpenChat = { onStateChange(state.openChatFromInput()) },
                )
                NekoScreen.HOME -> HomeScreen(
                    state = state,
                    onSelectPersona = { persona ->
                        onStateChange(state.selectPersonaAndOpenChat(persona))
                    },
                    onOpenChatFromInput = { onStateChange(state.openChatFromInput()) },
                )
                NekoScreen.CALENDAR -> CalendarScreen(
                    state = state,
                    onToggleTask = { onStateChange(state.toggleTask(it)) },
                    onNewTaskDraftChange = { onStateChange(state.updateNewTaskDraft(it)) },
                    onAddTask = { onStateChange(state.addTask()) },
                    onClearTasks = { onStateChange(state.clearTasks()) },
                    onRestoreDemoTasks = { onStateChange(state.restoreDemoTasks()) },
                )
                NekoScreen.RECORDER -> RecorderScreen(
                    state = state,
                    onRecorderState = { onStateChange(state.setRecorderState(it)) },
                    onLettersView = { onStateChange(state.setLettersView(it)) },
                    onTogglePlayback = { onStateChange(state.toggleLetterPlayback()) },
                    onSeek = { onStateChange(state.seekLetter(it)) },
                    onQuoteLetter = { onStateChange(state.quoteLetter(it)) },
                )
            }
        }
        PageIndicator(
            currentIndex = state.screenIndex,
            onSelect = { index ->
                if (index != state.screenIndex) {
                    onStateChange(state.switchScreen(index))
                }
            },
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 10.dp),
        )
    }
}

@Composable
private fun PageIndicator(
    currentIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NekoScreen.entries.forEachIndexed { index, screen ->
            val isSelected = index == currentIndex
            Box(
                modifier = Modifier
                    .size(width = 44.dp, height = 48.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .clickable(
                        role = Role.Button,
                        onClickLabel = "跳转到${screen.label}",
                        onClick = { onSelect(index) },
                    )
                    .semantics {
                        contentDescription = if (isSelected) {
                            "第 ${index + 1} 屏，当前：${screen.label}"
                        } else {
                            "第 ${index + 1} 屏：${screen.label}"
                        }
                        selected = isSelected
                    },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(width = if (isSelected) 24.dp else 6.dp, height = 6.dp)
                        .clip(CircleShape)
                        .background(if (isSelected) NekoColors.Ink else NekoColors.Line),
                )
            }
        }
    }
}
