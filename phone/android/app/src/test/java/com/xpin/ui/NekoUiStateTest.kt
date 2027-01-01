package com.xpin.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NekoUiStateTest {
    @Test
    fun fourScreensKeepFixedOrderAndDefaultToDualCatHome() {
        assertEquals(
            listOf("HUB", "HOME", "CALENDAR", "RECORDER"),
            NekoScreen.entries.map { it.name },
        )
        val start = NekoUiState()
        assertEquals(NekoScreen.HOME, start.currentScreen)
        assertEquals(NekoScreen.HOME_INDEX, start.screenIndex)
        assertFalse(start.chatOpen)

        val hub = start.swipeTo(NekoScreen.HOME_INDEX - 1)
        assertEquals(NekoScreen.HUB, hub.currentScreen)
        assertEquals(NekoScreen.HOME, hub.swipeTo(NekoScreen.HOME_INDEX).currentScreen)
        assertEquals(NekoScreen.CALENDAR, hub.swipeTo(NekoScreen.HOME_INDEX + 1).currentScreen)
        assertEquals(NekoScreen.RECORDER, hub.swipeTo(99).currentScreen)
        assertEquals(NekoScreen.HUB, hub.swipeTo(-5).currentScreen)
    }

    @Test
    fun tappingEitherCatSetsPersonaAndEntersSharedChatWithoutLosingDraft() {
        val drafted = NekoUiState().updateDraft("刚才说周末去哪？")
        val white = drafted.selectPersonaAndOpenChat(CatPersona.WHITE)
        assertTrue(white.chatOpen)
        assertEquals(CatPersona.WHITE, white.selectedPersona)
        assertEquals("刚才说周末去哪？", white.draft)

        val black = white.switchScreen(NekoScreen.RECORDER.ordinal)
            .selectPersonaAndOpenChat(CatPersona.BLACK)
        assertTrue(black.chatOpen)
        assertEquals(CatPersona.BLACK, black.selectedPersona)
        assertEquals(white.draft, black.draft)
        assertTrue(black.messages.isEmpty())
    }

    @Test
    fun textInputOpensChatAndBackPreservesDraftPersonaAndConversation() {
        val state = NekoUiState()
            .updateDraft("周末去看展")
            .openChatFromInput()
            .switchPersona(CatPersona.BLACK)
        assertTrue(state.chatOpen)
        assertTrue(state.canHandleBack)

        val home = state.closeChatToHome()
        assertFalse(home.chatOpen)
        assertEquals(NekoScreen.HOME, home.currentScreen)
        assertEquals("周末去看展", home.draft)
        assertEquals(CatPersona.BLACK, home.selectedPersona)

        val reopened = home.openChatFromInput()
        assertEquals("周末去看展", reopened.draft)
        assertEquals(CatPersona.BLACK, reopened.selectedPersona)
    }

    @Test
    fun switchingPersonaScreensAndSwipingNeverClearsSharedDraftOrMessages() {
        val signedIn = NekoUiState()
            .updateDraft("给妈妈回电话")
            .selectPersonaAndOpenChat(CatPersona.WHITE)
            .updateDraft("给妈妈回电话，今晚八点")
        val sent = signedIn.sendMessage()
        assertEquals(1, sent.messages.size)
        assertEquals("你", sent.messages.single().speaker)
        assertEquals("", sent.draft)
        assertTrue(sent.notice!!.contains("未连接模型"))

        val typedAgain = sent.updateDraft("再补充一句")
        val switched = typedAgain.switchPersona(CatPersona.BLACK)
            .switchScreen(NekoScreen.CALENDAR.ordinal)
        assertEquals("再补充一句", switched.draft)
        assertEquals(CatPersona.BLACK, switched.selectedPersona)
        assertEquals(1, switched.messages.size)
        assertEquals(NekoScreen.HOME, switched.currentScreen)

        val backHome = switched.closeChatToHome()
        val reopened = backHome.openChatFromInput()
        assertEquals("再补充一句", reopened.draft)
        assertEquals(1, reopened.messages.size)
    }

    @Test
    fun backFromAnotherMainScreenReturnsToHomeOnly() {
        val calendar = NekoUiState().switchScreen(NekoScreen.CALENDAR.ordinal)
        assertTrue(calendar.canHandleBack)
        val home = calendar.goHome()
        assertEquals(NekoScreen.HOME, home.currentScreen)
        assertFalse(home.canHandleBack)
    }

    @Test
    fun configChangeRoundTripPreservesDraftPersonaQuoteAndMessages() {
        val state = NekoUiState()
            .updateDraft("资料已经交了")
            .quoteLetter(LetterQuote("昨日来信", "周一要交的资料还差一张表。"))
            .switchPersona(CatPersona.BLACK)
            .updateDraft("资料已经交了，引用这封来信")
            .sendMessage()
            .updateDraft("下一句还没发")
        val restored = NekoUiState.decodeFromJson(state.encodeToJson())
        assertEquals(state.screenIndex, restored.screenIndex)
        assertEquals(state.chatOpen, restored.chatOpen)
        assertEquals(state.selectedPersona, restored.selectedPersona)
        assertEquals(state.draft, restored.draft)
        assertEquals(state.messages, restored.messages)
        assertEquals(state.quotedLetter, restored.quotedLetter)
        assertEquals(state.tasks, restored.tasks)
        assertEquals(state.notice, restored.notice)
    }

    @Test
    fun quoteLetterOpensChatAndSendAttachesQuoteThenConsumesIt() {
        val letter = LetterQuote("昨日来信", "周一要交的资料还差一张表。")
        val quoted = NekoUiState()
            .updateDraft("资料已经交了")
            .quoteLetter(letter)
        assertTrue(quoted.chatOpen)
        assertEquals(letter, quoted.quotedLetter)
        assertEquals("资料已经交了", quoted.draft)

        val cancelled = quoted.clearQuote()
        assertNull(cancelled.quotedLetter)
        assertEquals("资料已经交了", cancelled.draft)
        assertEquals(NekoScreen.HOME, cancelled.currentScreen)

        val sent = quoted.sendMessage()
        assertEquals(1, sent.messages.size)
        assertTrue(sent.messages.single().quote!!.contains("昨日来信"))
        assertEquals("资料已经交了", sent.messages.single().text)
        assertNull(sent.quotedLetter)
        assertEquals("", sent.draft)
    }

    @Test
    fun seekSliderUpdatesPlaybackWithoutChangingMainScreen() {
        val recorder = NekoUiState().switchScreen(NekoScreen.RECORDER.ordinal)
        val playing = recorder.toggleLetterPlayback()
        assertTrue(playing.letterPlaying)
        val sought = playing.seekLetter(43.5f)
        assertEquals(43.5f, sought.letterPositionSec, 0.001f)
        assertEquals(NekoScreen.RECORDER, sought.currentScreen)
        assertEquals(3, sought.screenIndex)

        val clamped = sought.seekLetter(-10f)
        assertEquals(0f, clamped.letterPositionSec, 0.001f)
        val error = clamped.setLettersView(LettersDemoState.ERROR)
        assertFalse(error.letterPlaying)
        assertEquals(NekoScreen.RECORDER, error.currentScreen)
        assertEquals(LettersDemoState.EMPTY, error.setLettersView(LettersDemoState.EMPTY).lettersView)
    }

    @Test
    fun tasksCanToggleAddReachEmptyStateAndRestoreDemoData() {
        val start = NekoUiState()
        assertEquals(3, start.tasks.size)
        val toggled = start.toggleTask(start.tasks.first().id)
        assertTrue(toggled.tasks.first().done)

        val added = toggled.updateNewTaskDraft("  买猫粮  ").addTask()
        assertEquals(4, added.tasks.size)
        assertEquals("买猫粮", added.tasks.last().title)
        assertEquals("", added.newTaskDraft)

        val empty = added.clearTasks()
        assertTrue(empty.tasks.isEmpty())
        assertEquals(3, empty.restoreDemoTasks().tasks.size)
    }

    @Test
    fun simulatedRecorderStatesStayExplicitlyDemoOnly() {
        val start = NekoUiState()
        assertEquals(DemoRecorderState.IDLE, start.recorderState)
        val recording = start.setRecorderState(DemoRecorderState.RECORDING)
        assertEquals(DemoRecorderState.RECORDING, recording.recorderState)
        val paused = recording.setRecorderState(DemoRecorderState.PAUSED)
        assertEquals(DemoRecorderState.PAUSED, paused.recorderState)
        assertEquals(DemoRecorderState.IDLE, paused.setRecorderState(DemoRecorderState.IDLE).recorderState)
    }
}
