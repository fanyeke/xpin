package com.xpin.ui

import com.xpin.chat.ChatEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NekoUiStateTest {
    @Test
    fun cleanTimelineStartsWithNoMockMessages() {
        assertTrue("real chat must start from a clean shared timeline", NekoUiState().messages.isEmpty())
    }

    @Test
    fun fourPagesKeepApprovedOrderAndDefaultToDualCatHome() {
        assertEquals(
            listOf("HUB", "HOME", "CALENDAR", "RECORDER"),
            NekoScreen.entries.map { it.name },
        )
        assertEquals(
            listOf("日常", "双猫主页", "日历与习惯", "录音与信箱"),
            NekoScreen.entries.map { it.label },
        )
        val start = NekoUiState()
        assertEquals(NekoScreen.HOME, start.currentScreen)
        assertEquals(NekoScreen.HOME_INDEX, start.screenIndex)
        assertEquals(OverlayView.NONE, start.view)
        assertFalse(start.canHandleBack())

        assertEquals(NekoScreen.HUB, start.swipeToPage(0).currentScreen)
        assertEquals(NekoScreen.CALENDAR, start.swipeToPage(2).currentScreen)
        assertEquals(NekoScreen.RECORDER, start.swipeToPage(99).currentScreen)
        assertEquals(NekoScreen.HUB, start.goPage(-5).currentScreen)
        val calendar = start.goPage(2)
        assertTrue(calendar.canHandleBack())
        assertEquals(NekoScreen.HOME, calendar.handleBack().currentScreen)
        assertFalse(calendar.handleBack().canHandleBack())
    }

    @Test
    fun tappingEitherCatAndTextInputOpenSharedChatWithDraftAndPersona() {
        val drafted = NekoUiState().updateDraft("刚才说周末去哪？")
        val white = drafted.selectCatAndOpenChat(CatPersona.WHITE)
        assertEquals(OverlayView.CHAT, white.view)
        assertEquals(CatPersona.WHITE, white.role)
        assertEquals("刚才说周末去哪？", white.draft)
        assertTrue(white.heroFlightNonce > drafted.heroFlightNonce)

        val black = updateRoleFromHome(white)
        assertEquals(OverlayView.CHAT, black.view)
        assertEquals(CatPersona.BLACK, black.role)
        assertEquals(white.draft, black.draft)

        val viaInput = NekoUiState().updateDraft("周末去看展").openChatFromInput()
        assertEquals(OverlayView.CHAT, viaInput.view)
        assertEquals("周末去看展", viaInput.draft)

        val switched = viaInput.switchRole()
        assertEquals(CatPersona.BLACK, switched.role)
        assertEquals("周末去看展", switched.draft)
        assertTrue(switched.messages == viaInput.messages)

        val closed = viaInput.handleBack()
        assertEquals(OverlayView.NONE, closed.view)
        assertEquals("周末去看展", closed.draft)
        val reopened = closed.openChatFromInput()
        assertEquals("周末去看展", reopened.draft)
    }

    private fun updateRoleFromHome(state: NekoUiState): NekoUiState =
        state.handleBack().selectCatAndOpenChat(CatPersona.BLACK)

    @Test
    fun configChangeRoundTripPreservesDraftPersonaCitationAndSimulationFields() {
        val sent = NekoUiState()
            .setDarkMode(true)
            .updateDraft("引用文件继续问")
            .attachFile("note.txt", "周一要交的资料还差一张表。")
            .beginChatSend("引用文件继续问")
        val runId = sent.activeRun!!.id
        val state = sent
            .chatDelta(runId, "收到")
            .finishChatRun(runId, ChatEvent.Completed("收到，已经记下。"))
            .updateMemory(1, "午休读了一章")
            .forgetMemory(2)
            .setPressure(2)
        val restored = NekoUiState.decodeFromJson(state.encodeToJson())
        assertEquals(state.screenIndex, restored.screenIndex)
        assertEquals(state.darkMode, restored.darkMode)
        assertEquals(state.view, restored.view)
        assertEquals(state.role, restored.role)
        assertEquals(state.draft, restored.draft)
        assertEquals(state.ref, restored.ref)
        assertEquals(state.attachment, restored.attachment)
        assertEquals(state.messages.size, restored.messages.size)
        assertEquals(state.messages.last().paragraphs, restored.messages.last().paragraphs)
        assertEquals(state.messages.last().role, restored.messages.last().role)
        assertEquals(state.activeRun, restored.activeRun)
        assertEquals(state.chatNotice, restored.chatNotice)
        assertEquals(state.plans, restored.plans)
        assertEquals(state.habits, restored.habits)
        assertEquals(state.memoryText, restored.memoryText)
        assertEquals(state.recording, restored.recording)
        assertEquals(state.timerSeconds, restored.timerSeconds)
        assertEquals(state.pressure, restored.pressure)
        assertEquals(state.pressureDemoNonce, restored.pressureDemoNonce)
    }

    @Test
    fun letterCanBeMarkedQuotedIntoChatAndCanceledWithoutLosingDraft() {
        val letter = NekoUiState().openLetter()
        assertEquals(OverlayView.LETTER, letter.view)
        assertTrue(letter.toggleMarked().marked)
        assertFalse(letter.toggleMarked().toggleMarked().marked)

        val drafted = letter.updateDraft("资料已经交了")
        val quoted = drafted.quoteLetter()
        assertEquals(OverlayView.CHAT, quoted.view)
        assertEquals("散步的晚上", quoted.ref)
        assertEquals("资料已经交了", quoted.draft)

        val canceled = quoted.clearRef()
        assertEquals("", canceled.ref)
        assertEquals("资料已经交了", canceled.draft)
        assertEquals(OverlayView.CHAT, canceled.view)

        val sent = quoted.beginChatSend("资料已经交了")
        val user = sent.messages.last()
        assertTrue(user.isUser)
        assertEquals("散步的晚上", user.quote)
        assertEquals("", sent.ref)
        assertEquals("", sent.draft)
        val runId = sent.activeRun!!.id
        val stopped = sent.finishChatRun(runId, ChatEvent.Cancelled(""))
        assertNull(stopped.activeRun)
        assertTrue(stopped.messages.isEmpty())
        assertEquals("资料已经交了", stopped.draft)
        assertEquals("散步的晚上", stopped.ref)
    }

    @Test
    fun historySearchFiltersTopicsAndResumeCarriesCitationAndDraft() {
        val start = NekoUiState().updateDraft("保持草稿").openHistory()
        assertEquals(OverlayView.HISTORY, start.view)
        assertEquals(listOf(0, 1, 2, 3), start.filteredHistory)
        assertEquals(0, start.historySelected)

        val filtered = start.updateHistoryQuery("看展")
        assertEquals(listOf(0), filtered.filteredHistory)
        assertEquals(0, filtered.historySelected)
        val empty = start.updateHistoryQuery("不存在的线索")
        assertTrue(empty.filteredHistory.isEmpty())
        assertEquals(-1, empty.historySelected)

        val selected = start.selectHistoryTopic(2).resumeHistoryTopic(2)
        assertEquals(OverlayView.CHAT, selected.view)
        assertEquals("给小陈的资料", selected.ref)
        assertEquals("保持草稿", selected.draft)
        assertEquals(start.handleBack().draft, "保持草稿")
    }

    @Test
    fun memoryNotesFilterCorrectForgetAndShowEmptyState() {
        val start = NekoUiState().openMemory()
        assertEquals(OverlayView.MEMORY, start.view)
        assertEquals(listOf(1), start.visibleMemoryIndices)
        assertEquals(listOf(1, 2, 3), start.setMemoryFilter(MemoryFilter.ALL).visibleMemoryIndices)
        assertEquals(listOf(2), start.setMemoryFilter(MemoryFilter.PROMISE).visibleMemoryIndices)
        assertEquals(listOf(3), start.setMemoryFilter(MemoryFilter.EXPERIENCE).visibleMemoryIndices)

        val edited = start.updateMemory(1, "  午休读完了一章  ")
        assertEquals("午休读完了一章", edited.memoryText[1])
        assertEquals(start, start.updateMemory(1, "   "))
        val forgotten = edited.forgetMemory(1)
        assertEquals("", forgotten.memoryText[1])
        assertEquals("这条记忆已移除。", if (forgotten.memoryText[1].isBlank()) "这条记忆已移除。" else "")
    }

    @Test
    fun recordingSimulationIndicatorTicksPausesStopsAndWarns() {
        val start = NekoUiState()
        assertEquals(RecordingState.RECORDING, start.recording)
        assertEquals(8076, start.timerSeconds)

        val ticked = start.tickRecorderSecond()
        assertEquals(8077, ticked.timerSeconds)
        val paused = ticked.toggleRecordingPause()
        assertEquals(RecordingState.PAUSED, paused.recording)
        assertEquals(8077, paused.tickRecorderSecond().timerSeconds)
        assertEquals(RecordingState.RECORDING, paused.toggleRecordingPause().recording)
        val stopped = paused.stopRecording()
        assertEquals(RecordingState.IDLE, stopped.recording)
        assertEquals(0, stopped.timerSeconds)

        val busy = start.setWarning(WarningKind.MIC)
        assertEquals(WarningKind.MIC, busy.warning)
        assertEquals(RecordingState.BUSY, busy.recording)
        assertEquals(OverlayView.CHAT, busy.view)
        val released = busy.resolveWarning()
        assertNull(released.warning)
        assertEquals(RecordingState.RECORDING, released.recording)

        val full = start.setWarning(WarningKind.SPACE)
        assertEquals(RecordingState.IDLE, full.recording)
        val cleared = full.resolveWarning()
        assertNull(cleared.warning)
        assertEquals(RecordingState.IDLE, cleared.recording)
        assertTrue(full.toggleRecordingPause() == full)
        val refused = full.setWarning(WarningKind.MIC).resolveWarning()
        assertEquals(RecordingState.IDLE, refused.recording)
    }

    @Test
    fun netAndModelWarningsPreserveDraftWithoutStartingFakeRuns() {
        val drafted = NekoUiState().updateDraft("明早九点")
        val net = drafted.setWarning(WarningKind.NET)
        assertEquals(OverlayView.CHAT, net.view)
        assertEquals("明早九点", net.draft)
        assertNull(net.activeRun)
        val resolved = net.resolveWarning()
        assertNull(resolved.warning)
        assertEquals("明早九点", resolved.draft)

        val model = drafted.setWarning(WarningKind.MODEL)
        assertNull(model.activeRun)
        assertEquals("明早九点", model.draft)
        assertNull(model.resolveWarning().warning)
        assertEquals("明早九点", model.resolveWarning().draft)
    }

    @Test
    fun calendarPlansHabitsAddSortToggleAndEmptyDay() {
        val start = NekoUiState()
        assertEquals(3, start.plans.count { it.day == 4 })
        val toggled = start.togglePlan(1)
        assertTrue(toggled.plans.first { it.id == 1 }.done)
        val added = toggled.addPlan("  买猫粮  ", "08:15")
        assertTrue(added.plans.any { it.title == "买猫粮" && it.time == "08:15" && it.day == 4 })
        assertEquals(added.plans.map { it.time }, added.plans.sortedBy { it.time }.map { it.time })
        assertEquals(added, added.addPlan("   ", "10:00"))

        val otherDay = added.selectDay(2)
        assertTrue(otherDay.plans.none { it.day == 2 })
        val onDay = otherDay.addPlan("周末看展", "11:00")
        assertTrue(onDay.plans.any { it.day == 2 && it.title == "周末看展" })
        val habit = start.toggleHabit(1)
        assertFalse(4 in habit.habits.first { it.id == 1 }.days)
        assertTrue(4 in habit.toggleHabit(1).habits.first { it.id == 1 }.days)
    }

    @Test
    fun realChatStreamingDeltasCompleteWithPerTurnCatAndClearNotice() {
        var state = NekoUiState()
            .selectCatAndOpenChat(CatPersona.BLACK)
            .updateDraft("周末去看展")
        val sent = state.beginChatSend("周末去看展")
        val run = sent.activeRun!!
        assertEquals(RunPhase.WAITING, run.phase)
        assertEquals(CatPersona.BLACK, run.role)
        assertEquals("周末去看展", sent.messages.last().text)
        assertEquals("", sent.draft)

        state = sent.chatDelta(run.id, "记下")
        assertEquals(RunPhase.STREAMING, state.activeRun!!.phase)
        assertEquals("记下", state.activeRun!!.streamed.joinToString(""))
        state = state.chatDelta(run.id, "了。")
        assertEquals("记下了。", state.activeRun!!.streamed.joinToString(""))
        val finished = state.finishChatRun(run.id, ChatEvent.Completed("记下了。"))
        assertNull(finished.activeRun)
        val reply = finished.messages.last()
        assertFalse(reply.isUser)
        assertEquals(CatPersona.BLACK, reply.role)
        assertEquals("记下了。", reply.paragraphs.joinToString("") { it.text })
        assertNull(finished.chatNotice)

        val stopped = sent.chatDelta(run.id, "一半").stopChatRun()
        assertNull(stopped.activeRun)
        assertEquals("一半", stopped.messages.last().paragraphs.joinToString("") { it.text })
        assertEquals("已停止", stopped.messages.last().mutedStatus)
        assertEquals("周末去看展", stopped.messages.first().text)

        val ignored = stopped.chatDelta(run.id, "迟到")
        assertEquals(stopped, ignored)
    }

    @Test
    fun failedAndIncompleteRunsRestoreInputAndNeverReviveLateRuns() {
        val sent = NekoUiState()
            .updateDraft("保留输入")
            .quoteLetter()
            .beginChatSend("保留输入")
        val runId = sent.activeRun!!.id
        val failed = sent.finishChatRun(runId, ChatEvent.Failed(com.xpin.chat.ChatError.NotConfigured))
        assertNull(failed.activeRun)
        assertTrue(failed.messages.isEmpty())
        assertEquals("保留输入", failed.draft)
        assertEquals("散步的晚上", failed.ref)
        assertEquals(ChatNoticeKind.NOT_CONFIGURED, failed.chatNotice!!.kind)
        assertEquals(ChatNoticeAction.OPEN_HUB, failed.chatNotice!!.action)
        assertTrue(failed.chatNotice!!.message.contains("日常"))
        assertTrue(failed.chatNotice!!.message.contains("模型服务"))

        val opened = failed.openModelConfig()
        assertEquals(NekoScreen.HUB, opened.currentScreen)
        assertEquals(OverlayView.NONE, opened.view)
        assertEquals("保留输入", opened.draft)
        assertNull(opened.chatNotice)

        val partial = sent.chatDelta(runId, "说到一半")
            .finishChatRun(runId, ChatEvent.Incomplete("说到一半"))
        assertNull(partial.activeRun)
        assertEquals("保留输入", partial.draft)
        assertEquals("散步的晚上", partial.ref)
        assertEquals("说到一半", partial.messages.last().paragraphs.joinToString("") { it.text })
        assertEquals("回复没有完整结束", partial.messages.last().mutedStatus)
        assertEquals(ChatNoticeKind.INCOMPLETE, partial.chatNotice!!.kind)
    }

    @Test
    fun attachedTextIsBoundedForLocalCitationAndNeverFakeLocalReply() {
        val attached = NekoUiState().attachFile("note.txt", "第一行：周一交资料。\n第二行：表格已发给小陈。")
        assertEquals(OverlayView.CHAT, attached.view)
        assertEquals("文件 · note.txt", attached.ref)
        val sent = attached.beginChatSend("帮我看看这个")
        val user = sent.messages.last()
        assertEquals("文件 · note.txt", user.quote)
        assertEquals("", sent.ref)
        assertNull(sent.attachment)
        assertEquals(1, sent.messages.size)
    }

    @Test
    fun localFileImportValidationStaysLocalAndRejectsBadInputs() {
        assertTrue(NekoFileImport.hasAllowedExtension("notes.txt"))
        assertTrue(NekoFileImport.hasAllowedExtension("CAPTIONS.VTT"))
        assertTrue(NekoFileImport.hasAllowedExtension("captions.srt"))
        assertTrue(NekoFileImport.hasAllowedExtension("readme.md"))
        assertFalse(NekoFileImport.hasAllowedExtension("audio.wav"))
        assertFalse(NekoFileImport.hasAllowedExtension("notes.txt.exe"))
        assertEquals("你好", NekoFileImport.decodeUtf8("  你好  ".toByteArray()))
        assertNull(NekoFileImport.decodeUtf8("   ".toByteArray()))
        assertNull(NekoFileImport.decodeUtf8(byteArrayOf(0, 1, 2)))
        assertNull(NekoFileImport.decodeUtf8(byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0xFD.toByte())))
        assertNull(NekoFileImport.decodeUtf8(ByteArray(NekoFileImport.MAX_BYTES + 1) { 'a'.code.toByte() }))
        assertNotNull(NekoFileImport.decodeUtf8(ByteArray(NekoFileImport.MAX_BYTES) { 'a'.code.toByte() }))
    }

    @Test
    fun pressureCycleAndDarkModeStayLocal() {
        val start = NekoUiState()
        val pressured = start.requestPressureDemo().setPressure(9)
        assertEquals(2, pressured.pressure)
        assertEquals(0, pressured.setPressure(-1).pressure)
        assertTrue(start.toggleDarkMode().darkMode)
        assertTrue(start.setPressure(1).pressure == 1)
    }

    @Test
    fun nearOneMegabyteImportIsBoundedToPreviewCitationNameAndSave() {
        val nearLimitBytes = ByteArray(NekoFileImport.MAX_BYTES) { 'a'.code.toByte() }
        val fullText = NekoFileImport.decodeUtf8(nearLimitBytes)
        assertNotNull(fullText)
        assertEquals(NekoFileImport.MAX_BYTES, fullText!!.length)
        assertNull(NekoFileImport.decodeUtf8(ByteArray(NekoFileImport.MAX_BYTES + 1) { 'a'.code.toByte() }))

        val preview = NekoFileImport.boundedPreview(fullText)
        val citation = NekoFileImport.boundedCitation(fullText)
        assertEquals(NekoFileImport.PREVIEW_CHARS, preview.length)
        assertEquals(NekoFileImport.CITATION_CHARS, citation.length)
        assertTrue(fullText.length > preview.length)
        assertTrue(preview.startsWith(fullText.take(NekoFileImport.PREVIEW_CHARS)))
        assertTrue(citation.startsWith(fullText.take(NekoFileImport.CITATION_CHARS)))

        val longName = "很长的名字".repeat(700) + ".txt"
        val attached = NekoUiState().attachFile(longName, fullText)
        val attachment = attached.attachment!!
        assertEquals(NekoFileImport.CITATION_CHARS, attachment.text.length)
        assertTrue(attached.ref.startsWith("文件 · "))
        assertTrue(attached.ref.length <= NekoFileImport.MAX_NAME_CHARS + 5)

        val saved = attached.encodeToJson()
        assertTrue(saved.length <= NekoSaveLimits.MAX_JSON_CHARS)
        assertFalse(saved.contains("a".repeat(NekoFileImport.PREVIEW_CHARS + 1)))
        val restored = NekoUiState.decodeFromJson(saved)
        assertEquals(attachment, restored.attachment)
        assertEquals(attached.ref, restored.ref)
        assertEquals(OverlayView.CHAT, restored.view)
    }

    @Test
    fun hugeHistoryAndAttachmentStayWithinSavedStateBudget() {
        val huge = "数".repeat(320_000)
        val hugeName = "名".repeat(5_000) + ".md"
        val state = NekoUiState(
            screenIndex = 2,
            role = CatPersona.BLACK,
            view = OverlayView.HISTORY,
            draft = "保留草稿",
            ref = NekoFileImport.fileReference(hugeName),
            resumeText = huge,
            historyQuery = huge,
            attachment = Attachment(name = hugeName, text = huge),
            messages = (1..200).map { index ->
                ChatMessage(
                    id = 1_000 + index,
                    isUser = index % 2 == 0,
                    text = huge,
                    quote = huge,
                    paragraphs = listOf(ReplyBlock(huge), ReplyBlock(huge, small = true)),
                    small = huge,
                    trace = AgentTrace(
                        title = huge,
                        steps = (1..20).map { TraceStepView("note", huge, huge, huge) },
                        expanded = true,
                    ),
                )
            },
            memoryText = List(4) { huge },
            plans = demoPlans() + PlanItem(99, 4, "10:00", huge),
        )
        val saved = state.encodeToJson()
        assertTrue("saved JSON was ${saved.length} chars", saved.length <= NekoSaveLimits.MAX_JSON_CHARS)
        assertFalse(saved.contains(huge.take(1_000)))

        val restored = NekoUiState.decodeFromJson(saved)
        assertEquals("保留草稿", restored.draft)
        assertEquals(CatPersona.BLACK, restored.role)
        assertEquals(NekoScreen.CALENDAR, restored.currentScreen)
        assertEquals(OverlayView.HISTORY, restored.view)
        assertTrue(restored.messages.size <= NekoSaveLimits.MAX_SAVED_MESSAGES)
        assertTrue(restored.messages.none { it.text.length > NekoSaveLimits.MAX_MESSAGE_CHARS })
        assertTrue(restored.messages.none { message ->
            message.paragraphs.sumOf { it.text.length } > NekoSaveLimits.MAX_MESSAGE_CHARS
        })
        assertTrue(restored.messages.none { (it.trace?.steps?.size ?: 0) > NekoSaveLimits.MAX_TRACE_STEPS })
        assertTrue(restored.memoryText.all { it.length <= NekoSaveLimits.MAX_MEMORY_CHARS })
        assertTrue(restored.memoryText.size <= 4)
        assertTrue(restored.ref.length <= NekoSaveLimits.MAX_QUOTE_CHARS)
        assertTrue(restored.resumeText.length <= NekoSaveLimits.MAX_QUOTE_CHARS)
        assertTrue(restored.historyQuery.length <= NekoSaveLimits.MAX_QUERY_CHARS)
        assertTrue(restored.attachment!!.name.length <= NekoFileImport.MAX_NAME_CHARS)
        assertTrue(restored.attachment!!.text.length <= NekoFileImport.CITATION_CHARS)
        assertTrue(restored.plans.all { it.title.length <= NekoSaveLimits.MAX_PLAN_TITLE_CHARS })
    }

    @Test
    fun stoppedRunSurvivesBoundedSaveWithoutRevivingLateWrites() {
        var state = NekoUiState().updateDraft("保留草稿").selectCatAndOpenChat(CatPersona.BLACK)
        state = state.beginChatSend("保留草稿")
        val runId = state.activeRun!!.id
        state = state.chatDelta(runId, "一半").stopChatRun().updateDraft("停止后的草稿")
        val restored = NekoUiState.decodeFromJson(state.encodeToJson())
        assertNull(restored.activeRun)
        assertEquals("停止后的草稿", restored.draft)
        assertEquals(CatPersona.BLACK, restored.role)
        assertEquals("已停止", restored.messages.last().mutedStatus)
        assertEquals("一半", restored.messages.last().paragraphs.joinToString("") { it.text })
        assertEquals(restored, restored.chatDelta(runId, "迟到"))

        val pending = NekoUiState().beginChatSend("还没收到首字")
        val restoredPending = NekoUiState.decodeFromJson(pending.encodeToJson())
        assertNull(restoredPending.activeRun)
        assertTrue(restoredPending.messages.isEmpty())
        assertEquals("还没收到首字", restoredPending.draft)
        assertEquals(ChatNoticeKind.NETWORK, restoredPending.chatNotice!!.kind)
    }

    @Test
    fun staleImportTokensPreventLateOverwriteAfterCloseOrRestart() {
        assertFalse(NekoFileImport.isStaleImport(requestToken = 3, currentToken = 3, dialogOpen = true))
        assertTrue(NekoFileImport.isStaleImport(requestToken = 3, currentToken = 4, dialogOpen = true))
        assertTrue(NekoFileImport.isStaleImport(requestToken = 3, currentToken = 3, dialogOpen = false))
        val closedToken = 4
        assertTrue(NekoFileImport.isStaleImport(requestToken = 3, currentToken = closedToken, dialogOpen = false))
        val reopenedToken = 5
        assertTrue(NekoFileImport.isStaleImport(requestToken = 3, currentToken = reopenedToken, dialogOpen = true))
        assertFalse(NekoFileImport.isStaleImport(requestToken = 5, currentToken = reopenedToken, dialogOpen = true))

        val longName = NekoFileImport.boundedFileName("a".repeat(1_000) + ".vtt")
        assertTrue(longName.length <= NekoFileImport.MAX_NAME_CHARS)
        assertTrue(longName.endsWith(".vtt"))
        assertEquals("未命名文件", NekoFileImport.boundedFileName("   "))
    }
}
