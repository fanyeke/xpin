package com.xpin.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NekoUiStateTest {
    private fun completeRun(state: NekoUiState): NekoUiState {
        var current = state
        var guard = 0
        while (current.activeRun != null && guard < 4000) {
            current = current.advanceRun()
            guard++
        }
        assertNull("run should finish", current.activeRun)
        return current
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
        val state = NekoUiState()
            .setDarkMode(true)
            .updateDraft("资料已经交了")
            .attachFile("note.txt", "周一要交的资料还差一张表。")
            .updateDraft("引用文件继续问")
            .sendMessage("引用文件继续问")
            .advanceRun()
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
        assertEquals(state.activeRun, restored.activeRun)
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

        val sent = quoted.sendMessage("资料已经交了")
        val user = sent.messages.last()
        assertTrue(user.isUser)
        assertEquals("散步的晚上", user.quote)
        assertEquals("", sent.ref)
        assertEquals("", sent.draft)
        val finished = completeRun(sent)
        val reply = finished.messages.last()
        assertFalse(reply.isUser)
        assertTrue(reply.paragraphs.first().text.contains("雨还没完全停"))
        assertNotNull(reply.trace)
        assertTrue(reply.trace!!.steps.any { it.name == "阅读来信" })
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
        assertEquals("录音中", start.recording.liveLabel)

        val ticked = start.tickRecorderSecond()
        assertEquals(8077, ticked.timerSeconds)
        val paused = ticked.toggleRecordingPause()
        assertEquals(RecordingState.PAUSED, paused.recording)
        assertEquals("已暂停", paused.recording.liveLabel)
        assertEquals(8077, paused.tickRecorderSecond().timerSeconds)
        assertEquals(RecordingState.RECORDING, paused.toggleRecordingPause().recording)
        val stopped = paused.stopRecording()
        assertEquals(RecordingState.IDLE, stopped.recording)
        assertEquals(0, stopped.timerSeconds)
        assertEquals("未录音", stopped.recording.liveLabel)

        val busy = start.setWarning(WarningKind.MIC)
        assertEquals(WarningKind.MIC, busy.warning)
        assertEquals(RecordingState.BUSY, busy.recording)
        assertEquals(OverlayView.CHAT, busy.view)
        assertEquals("被占用", busy.recording.liveLabel)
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
    fun netAndModelWarningsPreserveDraftAndInterruptRunWithoutWrites() {
        val drafted = NekoUiState().updateDraft("明早九点")
        val net = drafted.setWarning(WarningKind.NET)
        assertEquals(OverlayView.CHAT, net.view)
        assertEquals("明早九点", net.draft)
        assertEquals(net, net.sendMessage("明早九点"))
        val resolved = net.resolveWarning()
        assertNull(resolved.warning)
        assertEquals("明早九点", resolved.draft)

        val model = drafted.setWarning(WarningKind.MODEL)
        assertNull(model.activeRun)
        assertEquals(model, model.sendMessage("明早九点"))
        assertNull(model.resolveWarning().warning)
        assertEquals("明早九点", model.resolveWarning().draft)

        var run = resolved.sendMessage("明早九点")
        run = run.advanceRun() // step 1 busy
        run = run.advanceRun() // step 2 busy (write pending)
        val interrupted = run.setWarning(WarningKind.MODEL).advanceRun()
        assertNull(interrupted.activeRun)
        assertTrue(interrupted.plans.all { it.day == 4 })
        assertEquals(4, interrupted.plans.first { it.title == "给小陈发资料" }.day)
        assertEquals("09:00", interrupted.plans.first { it.title == "给小陈发资料" }.time)
        val last = interrupted.messages.last()
        assertEquals(StepState.BREAK, last.trace!!.steps.last().state)
        assertEquals("连接中断", last.trace!!.steps.last().outcome)
        assertNull(last.changedNote)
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
    fun quickReminderRunsTraceStepsExpandableResultsAndUpdatesPlan() {
        var state = NekoUiState().sendMessage(
            "明早九点",
            listOf(ReplyBlock("记在明天早上九点了。你可以在日历里看到它。")),
        )
        assertEquals(RunPhase.WAITING, state.activeRun!!.phase)
        assertEquals("正在思考", state.activeRun!!.title)
        assertTrue(state.expanded)
        assertTrue(state.messages.last().isUser)

        state = state.advanceRun()
        assertEquals(RunPhase.STEP_RUNNING, state.activeRun!!.phase)
        assertEquals(1, state.activeRun!!.count)
        assertEquals("核对已有事项 · 示例", state.activeRun!!.title)
        assertTrue(state.activeRun!!.stepsExpanded)

        state = state.advanceRun()
        assertEquals(2, state.activeRun!!.count)
        assertEquals(StepState.SETTLED, state.activeRun!!.stepViews[0].state)
        assertEquals(StepState.BUSY, state.activeRun!!.stepViews[1].state)

        state = state.advanceRun()
        assertEquals(RunPhase.STREAMING, state.activeRun!!.phase)
        val plan = state.plans.first { it.title == "给小陈发资料" }
        assertEquals(5, plan.day)
        assertEquals("09:00", plan.time)

        state = state.advanceRun()
        assertTrue(state.activeRun!!.streamed.joinToString("").isNotEmpty())
        val finished = completeRun(state)
        assertNull(finished.activeRun)
        val reply = finished.messages.last()
        assertEquals("记在明天早上九点了。你可以在日历里看到它。", reply.paragraphs.joinToString("") { it.text })
        assertNotNull(reply.trace)
        assertEquals("查看 2 项操作 · 示例", reply.trace!!.title)
        assertFalse(reply.trace!!.expanded)
        assertEquals("✓", if (reply.trace!!.steps.last().state == StepState.SETTLED) "✓" else "")

        val expanded = finished.toggleMessageTrace(reply.id)
        assertTrue(expanded.messages.last().trace!!.expanded)
        val collapsed = expanded.toggleMessageTrace(reply.id)
        assertFalse(collapsed.messages.last().trace!!.expanded)
    }

    @Test
    fun doneQuickActionMarksPlanDoneAndReportsMissingItemOnRepeat() {
        var first = NekoUiState().sendMessage(
            "已经发了",
            listOf(ReplyBlock("好，这件事划掉了。")),
        )
        // step 1 -> step 2 -> streaming after the write step completes
        first = completeRun(first.advanceRun().advanceRun().advanceRun())
        assertTrue(first.plans.first { it.title == "给小陈发资料" }.done)
        assertEquals("好，这件事划掉了。", first.messages.last().paragraphs.joinToString("") { it.text })
        assertEquals("已标记完成", first.messages.last().trace!!.steps.last().outcome)

        var second = first.sendMessage("已经发了", listOf(ReplyBlock("好，这件事划掉了。")))
        second = completeRun(second)
        assertEquals("没有未完成的同名事项。", second.messages.last().paragraphs.joinToString("") { it.text })
        assertEquals("没有未完成的同名事项", second.messages.last().trace!!.steps.last().outcome)
    }

    @Test
    fun userCanExpandTraceDuringRunAndKeepItOpenAfterStreaming() {
        var state = NekoUiState().sendMessage(
            "明早九点",
            listOf(ReplyBlock("记在明天早上九点了。")),
        )
        state = state.advanceRun() // first step busy, auto expanded
        assertTrue(state.activeRun!!.stepsExpanded)
        val collapsed = state.toggleActiveTrace()
        assertFalse(collapsed.activeRun!!.stepsExpanded)
        assertTrue(collapsed.activeRun!!.userExpanded)
        val expandedAgain = collapsed.toggleActiveTrace()
        assertTrue(expandedAgain.activeRun!!.stepsExpanded)
        val finished = completeRun(expandedAgain)
        assertTrue(finished.messages.last().trace!!.expanded)
    }

    @Test
    fun stopDuringPendingWritePreventsLateWritesAndLateRunTicks() {
        var state = NekoUiState().sendMessage(
            "明早九点",
            listOf(ReplyBlock("记在明天早上九点了。")),
        )
        state = state.advanceRun() // step 1 busy
        state = state.advanceRun() // step 2 busy (write not applied yet)
        val stopped = state.stopRun()
        assertNull(stopped.activeRun)
        val plan = stopped.plans.first { it.title == "给小陈发资料" }
        assertEquals(4, plan.day)
        assertEquals("09:00", plan.time)
        val last = stopped.messages.last()
        assertEquals("已停止 · 示例", last.trace!!.title)
        assertEquals(StepState.BREAK, last.trace!!.steps.last().state)
        assertEquals("已停止", last.trace!!.steps.last().outcome)
        assertNull(last.changedNote)
        val messageCount = stopped.messages.size
        val late = stopped.advanceRun()
        assertEquals(stopped, late)
        assertEquals(messageCount, late.messages.size)
        assertEquals(4, late.plans.first { it.title == "给小陈发资料" }.day)
    }

    @Test
    fun stopAfterCompletedWriteKeepsChangeAndNotesIt() {
        var state = NekoUiState().sendMessage(
            "明早九点",
            listOf(ReplyBlock("记在明天早上九点了。")),
        )
        // WAITING -> step1 -> step2 -> STREAMING after the write is applied
        state = state.advanceRun().advanceRun().advanceRun()
        assertEquals(RunPhase.STREAMING, state.activeRun!!.phase)
        assertEquals(5, state.plans.first { it.title == "给小陈发资料" }.day)
        val stopped = state.stopRun()
        assertNull(stopped.activeRun)
        val last = stopped.messages.last()
        assertEquals("已保存的待办更改仍然有效。", last.changedNote)
        assertTrue(last.trace!!.steps.all { it.state == StepState.SETTLED })
        assertEquals(5, stopped.advanceRun().plans.first { it.title == "给小陈发资料" }.day)
    }

    @Test
    fun attachedTextFileIsCitedLocallyAndNeverPretendsToReachModel() {
        val attached = NekoUiState().attachFile("note.txt", "第一行：周一交资料。\n第二行：表格已发给小陈。")
        assertEquals(OverlayView.CHAT, attached.view)
        assertEquals("文件 · note.txt", attached.ref)
        val sent = attached.sendMessage("帮我看看这个")
        val user = sent.messages.last()
        assertEquals("文件 · note.txt", user.quote)
        assertEquals("", sent.ref)
        assertNull(sent.attachment)
        val finished = completeRun(sent)
        val reply = finished.messages.last()
        assertEquals("这段文字的开头是：", reply.paragraphs[0].text)
        assertTrue(reply.paragraphs[1].text.contains("周一交资料"))
        assertEquals("本地预览，未发送给模型。", reply.paragraphs.last().text)
        assertTrue(reply.paragraphs.last().small)
        assertEquals("读取本地文件", reply.trace!!.steps.single().name)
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
    fun traceDemoAndLongReplyGuardsAndPressureCycleStaySimulated() {
        val start = NekoUiState()
        val demo = start.sendTraceDemo()
        assertNotNull(demo.activeRun)
        assertEquals(RunPhase.WAITING, demo.activeRun!!.phase)
        assertTrue(demo.activeRun!!.reply.isNotEmpty())
        assertTrue(demo.messages.last().isUser)
        assertTrue(demo.messages.last().text.contains("小陈"))
        assertEquals(demo, demo.sendMessage("另一条"))
        assertEquals(demo, demo.sendTraceDemo())

        val cited = start.quoteLetter()
        assertEquals(cited, cited.sendTraceDemo())

        val longReply = cited.sendLongReply()
        assertTrue(longReply.pending)
        assertEquals("再聊聊散步的事。", longReply.messages.last().text)
        val finished = completeRun(longReply)
        assertTrue(finished.messages.last().paragraphs.joinToString("") { it.text }.contains("四个晚上"))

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
        assertTrue(attachment.name.length <= NekoFileImport.MAX_NAME_CHARS)
        assertTrue(attachment.name.endsWith(".txt"))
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
        val state = NekoUiState(
            screenIndex = 2,
            role = CatPersona.BLACK,
            view = OverlayView.HISTORY,
            draft = "保留草稿",
            ref = huge,
            resumeText = huge,
            historyQuery = huge,
            attachment = Attachment(name = "名".repeat(5_000) + ".md", text = huge),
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
        state = state.sendMessage("明早九点", listOf(ReplyBlock("记在明天早上九点了。")))
        state = state.advanceRun().advanceRun().advanceRun() // write applied, streaming
        state = state.stopRun().updateDraft("停止后的草稿")
        val restored = NekoUiState.decodeFromJson(state.encodeToJson())
        assertNull(restored.activeRun)
        assertEquals("停止后的草稿", restored.draft)
        assertEquals(CatPersona.BLACK, restored.role)
        assertEquals("已保存的待办更改仍然有效。", restored.messages.last().changedNote)
        assertEquals(5, restored.plans.first { it.title == "给小陈发资料" }.day)
        assertEquals(restored, restored.advanceRun())
        assertEquals(5, restored.advanceRun().plans.first { it.title == "给小陈发资料" }.day)

        var pending = NekoUiState().sendMessage("明早九点", listOf(ReplyBlock("记在明天早上九点了。")))
        pending = pending.advanceRun().advanceRun() // step 2 busy, write still pending
        val stoppedBeforeWrite = pending.stopRun()
        val restoredPending = NekoUiState.decodeFromJson(stoppedBeforeWrite.encodeToJson())
        assertNull(restoredPending.activeRun)
        assertEquals(4, restoredPending.plans.first { it.title == "给小陈发资料" }.day)
        assertEquals("已停止", restoredPending.messages.last().trace!!.steps.last().outcome)
        assertNull(restoredPending.messages.last().changedNote)
        assertEquals(restoredPending, restoredPending.advanceRun())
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
