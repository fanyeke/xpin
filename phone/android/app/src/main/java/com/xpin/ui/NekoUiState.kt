package com.xpin.ui

import org.json.JSONArray
import org.json.JSONObject

enum class NekoScreen(val label: String) {
    HUB("日常"),
    HOME("双猫主页"),
    CALENDAR("日历与习惯"),
    RECORDER("录音与信箱");

    companion object {
        const val HOME_INDEX = 1
        fun at(index: Int): NekoScreen = entries.getOrElse(index.coerceIn(0, entries.lastIndex)) { HOME }
    }
}

enum class CatPersona(val label: String) {
    WHITE("白猫"),
    BLACK("黑猫"),
}

enum class OverlayView {
    NONE, CHAT, LETTER, HISTORY, MEMORY, INBOX
}

enum class RecordingState(val code: Int, val label: String, val liveLabel: String) {
    IDLE(0, "未开始", "未录音"),
    RECORDING(1, "模拟录音中", "录音中"),
    PAUSED(2, "已暂停", "已暂停"),
    BUSY(3, "麦克风被占用", "被占用"),
}

enum class WarningKind(val key: String) {
    MIC("mic"),
    NET("net"),
    SPACE("space"),
    MODEL("model"),
}

enum class MemoryFilter(val index: Int, val label: String) {
    ALL(0, "全部"),
    PREFERENCE(1, "喜好"),
    PROMISE(2, "约定"),
    EXPERIENCE(3, "经历"),
}

enum class WriteOp {
    MORNING_REMINDER,
    MARK_DONE,
}

enum class StepState {
    BUSY, SETTLED, BREAK,
}

enum class RunPhase {
    WAITING, STEP_RUNNING, STREAMING,
}

enum class RunEnd(val label: String) {
    COMPLETED("完成"),
    STOPPED("已停止"),
    INTERRUPTED("连接中断"),
}

data class ReplyBlock(
    val text: String,
    val small: Boolean = false,
)

data class ChatMessage(
    val id: Int,
    val timestamp: String? = null,
    val isUser: Boolean = false,
    val role: CatPersona = CatPersona.WHITE,
    val text: String = "",
    val quote: String? = null,
    val paragraphs: List<ReplyBlock> = emptyList(),
    val audioSeconds: Int? = null,
    val small: String? = null,
    val trace: AgentTrace? = null,
    val changedNote: String? = null,
    val mutedStatus: String? = null,
)

data class AgentTrace(
    val title: String,
    val steps: List<TraceStepView>,
    val expanded: Boolean,
)

data class TraceStepSpec(
    val glyph: String,
    val name: String,
    val action: String,
    val result: String,
    val write: WriteOp? = null,
)

data class TraceStepView(
    val glyph: String,
    val name: String,
    val action: String,
    val outcome: String = "",
    val state: StepState = StepState.BUSY,
)

data class ActiveRun(
    val id: Int,
    val role: CatPersona,
    val reply: List<ReplyBlock>,
    val steps: List<TraceStepSpec>,
    val nextStep: Int = 0,
    val phase: RunPhase = RunPhase.WAITING,
    val title: String = "正在思考",
    val count: Int = 0,
    val changed: Boolean = false,
    val userExpanded: Boolean = false,
    val stepViews: List<TraceStepView> = emptyList(),
    val stepsExpanded: Boolean = false,
    val streamed: List<String> = emptyList(),
)

data class PlanItem(
    val id: Int,
    val day: Int,
    val time: String,
    val title: String,
    val done: Boolean = false,
)

data class Habit(
    val id: Int,
    val name: String,
    val icon: String,
    val days: Set<Int>,
)

data class Attachment(
    val name: String,
    val text: String,
)

data class MemoryItem(
    val title: String,
    val text: String,
)

val LONG_ANSWER_BLOCKS = listOf(
    ReplyBlock("我翻了上周的记录。你和小陈提过两件事，时间挨得很近。"),
    ReplyBlock("周一下午，你答应在周五之前把资料发过去。周三散步的时候，你又说想把上次会上大家问到的问题整理出来，附在资料后面。"),
    ReplyBlock("后来你提过表格已经整理好了。我还没找到发出去的记录。如果你已经发过了，告诉我一声就行。"),
)

const val DEMO_MARK = "模拟数据 · 仅界面演示，不联网、不录真实音频、不调用模型"

object NekoSaveLimits {
    const val MAX_JSON_CHARS = 64_000
    const val MAX_SAVED_MESSAGES = 16
    const val MAX_SAVED_PLANS = 32
    const val MAX_SAVED_HABITS = 16
    const val MAX_DRAFT_CHARS = 4_000
    const val MAX_MESSAGE_CHARS = 480
    const val MAX_MESSAGE_PARAGRAPHS = 8
    const val MAX_MESSAGE_SMALL_CHARS = 80
    const val MAX_QUOTE_CHARS = 140
    const val MAX_TRACE_TITLE_CHARS = 80
    const val MAX_TRACE_STEPS = 6
    const val MAX_TRACE_TEXT_CHARS = 60
    const val MAX_MEMORY_CHARS = 300
    const val MAX_QUERY_CHARS = 120
    const val MAX_PLAN_TITLE_CHARS = 80
    const val MAX_ACTIVE_REPLY_CHARS = 1_200

    fun cap(value: String, max: Int): String = if (value.length <= max) value else value.take(max)
}

object NekoDemo {
    val stories = listOf("周末去看展", "下班后的散步", "给小陈的资料", "那家面馆")
    val details = listOf(
        "周六下午，去看摄影展。",
        "周三那天下雨，你等雨小了才出门。",
        "周五之前，把资料发给小陈。",
        "下次来，记得少放辣。",
    )
    val storyTimes = listOf("19:36", "17:50", "21:08", "12:37")
    val storyIcons = listOf("ticket", "trees", "note", "bowl")
    val memoryList = listOf("阅读和散步", "读书的时间", "提醒的时间", "第一次看展")
    val defaultMemoryText = listOf(
        "最近常聊的两件小事。",
        "最近你更喜欢在午休时读书。",
        "晚上九点以后不催你读书。",
        "你说下次还想去看摄影展。",
    )
    val memoryOriginals = listOf(
        "",
        "午休还有半小时，正好读一章。",
        "九点以后就别催我看书啦。",
        "下次我们还来这家看展。",
    )
    val letterParagraphs = listOf(
        "上周有四个晚上，你吃完饭都出去了。",
        "周三那天下雨，你还特意等雨小了一点才出门。",
        "我记得上个月，你还说下班回家就只想躺着。",
    )
    val hubTools = listOf(
        "history" to "历史话题",
        "layers" to "模型服务",
        "bell" to "通知与提醒",
        "clock" to "生活日",
        "voice" to "朗读",
        "cloud" to "存储与备份",
    )
    val warningButtonLabels = listOf(
        WarningKind.MIC to "输入法占用麦克风",
        WarningKind.NET to "网络中断",
        WarningKind.SPACE to "存储空间不足",
        WarningKind.MODEL to "模型连接失败",
    )
}

fun initialChatMessages(): List<ChatMessage> = listOf(
    ChatMessage(1, timestamp = "昨天 · 19:26"),
    ChatMessage(2, isUser = true, text = "雨小了一点，出去走走。"),
    ChatMessage(3, paragraphs = listOf(ReplyBlock("记得带把伞。"))),
    ChatMessage(4, isUser = true, text = "还好带了，刚过桥就又下起来了。"),
    ChatMessage(5, paragraphs = listOf(ReplyBlock("你说的那条河边小路，下雨天走起来怎么样？"))),
    ChatMessage(6, isUser = true, text = "路边的小店都亮灯了，倒映在水里，还挺好看的。"),
    ChatMessage(7, timestamp = "今天 · 08:42"),
    ChatMessage(8, isUser = true, text = "我上周答应小陈什么了？"),
    ChatMessage(
        9,
        paragraphs = listOf(
            ReplyBlock("你说周五前把资料发给他。周一下午还特意问过他，要表格还是整份报告。"),
            ReplyBlock("他说先发一份表格就够了。原话在这儿。"),
        ),
        audioSeconds = 18,
        small = "周一　14:36",
    ),
    ChatMessage(10, role = CatPersona.BLACK, paragraphs = listOf(ReplyBlock("要我明早提醒你吗？"))),
)

fun demoPlans(): List<PlanItem> = listOf(
    PlanItem(1, 4, "09:00", "给小陈发资料"),
    PlanItem(2, 4, "14:30", "方案会"),
    PlanItem(3, 4, "19:00", "取快递"),
)

fun demoHabits(): List<Habit> = listOf(
    Habit(1, "阅读", "book", setOf(0, 1, 4)),
    Habit(2, "散步", "shoe", setOf(1, 3, 4)),
)

/**
 * Pure state for the native port of the approved HTML v3 design. Every value and side effect is
 * local simulation: no network, no real recording, no model calls, no persistent writes.
 */
data class NekoUiState(
    val screenIndex: Int = NekoScreen.HOME_INDEX,
    val darkMode: Boolean = false,
    val view: OverlayView = OverlayView.NONE,
    val role: CatPersona = CatPersona.WHITE,
    val draft: String = "",
    val messages: List<ChatMessage> = initialChatMessages(),
    val activeRun: ActiveRun? = null,
    val expanded: Boolean = false,
    val ref: String = "",
    val attachment: Attachment? = null,
    val resumeText: String = "",
    val activeDay: Int = 4,
    val plans: List<PlanItem> = demoPlans(),
    val habits: List<Habit> = demoHabits(),
    val recording: RecordingState = RecordingState.RECORDING,
    val timerSeconds: Int = 8076,
    val priorRecording: RecordingState = RecordingState.RECORDING,
    val warning: WarningKind? = null,
    val marked: Boolean = false,
    val pressure: Int = 0,
    val memoryFilter: MemoryFilter = MemoryFilter.PREFERENCE,
    val memoryText: List<String> = NekoDemo.defaultMemoryText,
    val historyQuery: String = "",
    val historySelected: Int = 0,
    val nextId: Int = 20,
    val heroFlightNonce: Int = 0,
    val pressureDemoNonce: Int = 0,
) {
    val currentScreen: NekoScreen get() = NekoScreen.at(screenIndex)
    val pending: Boolean get() = activeRun != null
    val filteredHistory: List<Int>
        get() {
            val query = historyQuery.trim()
            return NekoDemo.stories.indices.filter { index ->
                query.isEmpty() || (NekoDemo.stories[index] + NekoDemo.details[index]).contains(query)
            }
        }
    val visibleMemoryIndices: List<Int>
        get() = if (memoryFilter == MemoryFilter.ALL) listOf(1, 2, 3) else listOf(memoryFilter.index)
    val canReadLetterAudio: Boolean get() = view == OverlayView.LETTER

    fun canHandleBack(): Boolean = view != OverlayView.NONE || screenIndex != NekoScreen.HOME_INDEX

    fun handleBack(): NekoUiState = when {
        view != OverlayView.NONE -> copy(view = OverlayView.NONE)
        screenIndex != NekoScreen.HOME_INDEX -> copy(screenIndex = NekoScreen.HOME_INDEX)
        else -> this
    }

    fun swipeToPage(index: Int): NekoUiState =
        copy(screenIndex = index.coerceIn(0, NekoScreen.entries.lastIndex), view = OverlayView.NONE)

    fun goPage(index: Int): NekoUiState = swipeToPage(index)

    fun setDarkMode(enabled: Boolean): NekoUiState = copy(darkMode = enabled)

    fun toggleDarkMode(): NekoUiState = copy(darkMode = !darkMode)

    fun selectCatAndOpenChat(persona: CatPersona): NekoUiState =
        copy(role = persona, view = OverlayView.CHAT, heroFlightNonce = heroFlightNonce + 1)

    fun openChatFromInput(): NekoUiState =
        copy(view = OverlayView.CHAT, heroFlightNonce = heroFlightNonce + 1)

    fun openChat(): NekoUiState = copy(view = OverlayView.CHAT)

    fun closeView(): NekoUiState = copy(view = OverlayView.NONE)

    fun switchRole(): NekoUiState =
        copy(role = if (role == CatPersona.WHITE) CatPersona.BLACK else CatPersona.WHITE)

    fun updateDraft(text: String): NekoUiState = copy(draft = text)

    fun openLetter(): NekoUiState = copy(view = OverlayView.LETTER)

    fun toggleMarked(): NekoUiState = copy(marked = !marked)

    fun quoteLetter(): NekoUiState = copy(ref = "散步的晚上", view = OverlayView.CHAT)

    fun openInbox(): NekoUiState = copy(view = OverlayView.INBOX)

    fun openHistory(): NekoUiState {
        val filtered = filteredHistory
        return copy(
            view = OverlayView.HISTORY,
            historySelected = if (historySelected in filtered) historySelected else filtered.firstOrNull() ?: -1,
        )
    }

    fun updateHistoryQuery(query: String): NekoUiState {
        val filtered = NekoDemo.stories.indices.filter { index ->
            val q = query.trim()
            q.isEmpty() || (NekoDemo.stories[index] + NekoDemo.details[index]).contains(q)
        }
        return copy(
            historyQuery = query,
            historySelected = if (historySelected in filtered) historySelected else filtered.firstOrNull() ?: -1,
        )
    }

    fun selectHistoryTopic(index: Int): NekoUiState =
        if (index in filteredHistory) copy(historySelected = index) else this

    fun resumeHistoryTopic(index: Int): NekoUiState {
        if (index !in NekoDemo.stories.indices) return this
        return copy(ref = NekoDemo.stories[index], view = OverlayView.CHAT)
    }

    fun openMemory(): NekoUiState = copy(view = OverlayView.MEMORY)

    fun setMemoryFilter(filter: MemoryFilter): NekoUiState = copy(memoryFilter = filter)

    fun updateMemory(index: Int, text: String): NekoUiState {
        val value = text.trim()
        if (value.isEmpty() || index !in memoryText.indices) return this
        return copy(memoryText = memoryText.toMutableList().also { it[index] = value })
    }

    fun forgetMemory(index: Int): NekoUiState {
        if (index !in memoryText.indices) return this
        return copy(memoryText = memoryText.toMutableList().also { it[index] = "" })
    }

    fun attachFile(name: String, text: String): NekoUiState {
        val safeName = NekoFileImport.boundedFileName(name)
        val safeText = NekoFileImport.boundedCitation(text)
        return copy(
            attachment = Attachment(safeName, safeText),
            ref = "文件 · $safeName",
            view = OverlayView.CHAT,
        )
    }

    fun clearRef(): NekoUiState = copy(ref = "", attachment = null)

    fun selectDay(index: Int): NekoUiState = copy(activeDay = index.coerceIn(0, 6))

    fun togglePlan(id: Int): NekoUiState =
        copy(plans = plans.map { if (it.id == id) it.copy(done = !it.done) else it })

    fun addPlan(title: String, time: String): NekoUiState {
        val clean = title.trim()
        if (clean.isEmpty()) return this
        val item = PlanItem(nextId, activeDay, time.ifBlank { "15:00" }, clean)
        return copy(
            plans = (plans + item).sortedBy { it.time },
            nextId = nextId + 1,
        )
    }

    fun toggleHabit(id: Int): NekoUiState =
        copy(
            habits = habits.map { habit ->
                if (habit.id != id) {
                    habit
                } else {
                    val days = habit.days.toMutableSet()
                    if (!days.add(activeDay)) days.remove(activeDay)
                    habit.copy(days = days)
                }
            },
        )

    fun toggleRecordingPause(): NekoUiState = when {
        recording == RecordingState.RECORDING || recording == RecordingState.BUSY ->
            copy(recording = RecordingState.PAUSED)
        warning == WarningKind.MIC || warning == WarningKind.SPACE -> this
        else -> copy(recording = RecordingState.RECORDING)
    }

    fun stopRecording(): NekoUiState = copy(recording = RecordingState.IDLE, timerSeconds = 0)

    fun tickRecorderSecond(): NekoUiState =
        if (recording == RecordingState.RECORDING) copy(timerSeconds = timerSeconds + 1) else this

    fun setWarning(kind: WarningKind): NekoUiState {
        val resolved = resolveWarning()
        val nextRecording = when {
            kind == WarningKind.MIC && resolved.recording == RecordingState.RECORDING ->
                resolved.copy(priorRecording = resolved.recording).recording to RecordingState.BUSY
            else -> resolved.recording to resolved.recording
        }
        var next = resolved.copy(
            recording = nextRecording.second,
            priorRecording = nextRecording.first,
            warning = kind,
            view = OverlayView.CHAT,
        )
        if (kind == WarningKind.SPACE) {
            next = next.copy(recording = RecordingState.IDLE)
        }
        return next
    }

    fun resolveWarning(): NekoUiState =
        if (recording == RecordingState.BUSY) {
            copy(recording = priorRecording, warning = null)
        } else {
            copy(warning = null)
        }

    fun requestPressureDemo(): NekoUiState = copy(pressureDemoNonce = pressureDemoNonce + 1)

    fun setPressure(value: Int): NekoUiState = copy(pressure = value.coerceIn(0, 2))

    fun sendMessage(textRaw: String, customAnswer: List<ReplyBlock>? = null): NekoUiState {
        if (warning == WarningKind.NET || warning == WarningKind.MODEL) return this
        if (activeRun != null) return this
        val text = textRaw.trim()
        if (text.isEmpty()) return this
        val subject = ref.ifEmpty { resumeText }
        val answer = customAnswer ?: replyFor(text, subject)
        val steps = toolsFor(text, subject, answer)
        val userId = nextId
        val runId = nextId + 1
        val userMessage = ChatMessage(
            id = userId,
            isUser = true,
            text = text,
            quote = ref.takeIf { it.isNotBlank() },
        )
        val run = ActiveRun(
            id = runId,
            role = role,
            reply = answer,
            steps = steps,
        )
        return copy(
            messages = messages + userMessage,
            activeRun = run,
            expanded = true,
            draft = "",
            ref = "",
            attachment = null,
            resumeText = subject,
            nextId = nextId + 2,
        )
    }

    fun sendLongReply(): NekoUiState {
        if (pending) return this
        val text = if (ref == "散步的晚上") "再聊聊散步的事。" else "再说详细一点。"
        val answer = if (ref == "散步的晚上") {
            listOf(
                ReplyBlock("你上周有四个晚上出门散步。周三那天还下着雨，你等到雨小了才出门。"),
                ReplyBlock("上个月，你还说下班回家只想躺着。我翻到那天的记录时想到，最近走的这几趟里，你最喜欢的是哪一段路？"),
            )
        } else {
            LONG_ANSWER_BLOCKS
        }
        return sendMessage(text, answer)
    }

    fun sendTraceDemo(): NekoUiState {
        if (pending || ref.isNotEmpty() || attachment != null) return this
        return sendMessage("帮我查查上周答应小陈的事。", LONG_ANSWER_BLOCKS)
    }

    fun stopRun(): NekoUiState {
        val run = activeRun ?: return this
        return finishActiveRun(RunEnd.STOPPED, run)
    }

    fun advanceRun(): NekoUiState {
        val run = activeRun ?: return this
        if (warning == WarningKind.NET || warning == WarningKind.MODEL) {
            return finishActiveRun(RunEnd.INTERRUPTED, run)
        }
        return when (run.phase) {
            RunPhase.WAITING ->
                if (run.steps.isEmpty()) startStreamingFor(run) else startStepFor(run, 0)
            RunPhase.STEP_RUNNING -> completeCurrentStep(run)
            RunPhase.STREAMING -> advanceStream(run)
        }
    }

    fun toggleActiveTrace(): NekoUiState {
        val run = activeRun ?: return this
        if (run.stepViews.isEmpty()) return this
        return copy(
            activeRun = run.copy(
                stepsExpanded = !run.stepsExpanded,
                userExpanded = true,
            ),
        )
    }

    fun toggleMessageTrace(id: Int): NekoUiState =
        copy(
            messages = messages.map { message ->
                val trace = message.trace
                if (message.id == id && trace != null) {
                    message.copy(trace = trace.copy(expanded = !trace.expanded))
                } else {
                    message
                }
            },
        )

    private fun startStepFor(run: ActiveRun, index: Int): NekoUiState {
        val spec = run.steps[index]
        val view = TraceStepView(spec.glyph, spec.name, spec.action, state = StepState.BUSY)
        val expanded = if (run.stepViews.isEmpty() && !run.userExpanded) true else run.stepsExpanded
        return copy(
            activeRun = run.copy(
                nextStep = index,
                phase = RunPhase.STEP_RUNNING,
                title = "${spec.action} · 示例",
                count = run.count + 1,
                stepViews = run.stepViews + view,
                stepsExpanded = expanded,
            ),
        )
    }

    private fun completeCurrentStep(run: ActiveRun): NekoUiState {
        if (run.nextStep !in run.steps.indices) return startStreamingFor(run)
        val spec = run.steps[run.nextStep]
        var newPlans = plans
        var newNextId = nextId
        var outcome = spec.result
        var changed = run.changed
        var reply = run.reply
        if (spec.write != null) {
            changed = true
            when (spec.write) {
                WriteOp.MORNING_REMINDER -> {
                    val index = newPlans.indexOfFirst { !it.done && it.title == "给小陈发资料" }
                    if (index >= 0) {
                        newPlans = newPlans.toMutableList().also {
                            it[index] = it[index].copy(day = 5, time = "09:00")
                        }
                    } else {
                        newPlans = newPlans + PlanItem(newNextId, 5, "09:00", "给小陈发资料")
                        newNextId += 1
                    }
                    outcome = "已设为明早 09:00"
                }
                WriteOp.MARK_DONE -> {
                    val index = newPlans.indexOfFirst { !it.done && it.title == "给小陈发资料" }
                    if (index >= 0) {
                        newPlans = newPlans.toMutableList().also {
                            it[index] = it[index].copy(done = true)
                        }
                        outcome = "已标记完成"
                    } else {
                        outcome = "没有未完成的同名事项"
                        reply = listOf(ReplyBlock("$outcome。"))
                    }
                }
            }
        }
        val steps = run.stepViews.toMutableList()
        steps[steps.lastIndex] = steps.last().copy(outcome = outcome, state = StepState.SETTLED)
        val nextIndex = run.nextStep + 1
        val updatedRun = run.copy(
            stepViews = steps,
            changed = changed,
            nextStep = nextIndex,
            reply = reply,
        )
        val base = copy(plans = newPlans, nextId = newNextId, activeRun = updatedRun)
        return if (nextIndex < run.steps.size) {
            base.startStepFor(updatedRun, nextIndex)
        } else {
            base.startStreamingFor(updatedRun)
        }
    }

    private fun startStreamingFor(run: ActiveRun): NekoUiState =
        copy(
            activeRun = run.copy(
                phase = RunPhase.STREAMING,
                title = "查看 ${run.count} 项操作 · 示例",
                stepsExpanded = if (run.userExpanded) run.stepsExpanded else false,
                streamed = emptyList(),
            ),
        )

    private fun advanceStream(run: ActiveRun): NekoUiState {
        val blocks = run.reply
        if (blocks.isEmpty()) return finishActiveRun(RunEnd.COMPLETED, run)
        if (run.streamed.isEmpty()) {
            return copy(
                activeRun = run.copy(streamed = listOf(blocks.first().text.take(2))),
            )
        }
        val index = run.streamed.lastIndex
        val full = blocks[index].text
        val current = run.streamed[index]
        if (current.length < full.length) {
            val next = current + full.substring(current.length, minOf(current.length + 2, full.length))
            return copy(
                activeRun = run.copy(
                    streamed = run.streamed.dropLast(1) + next,
                ),
            )
        }
        if (index + 1 < blocks.size) {
            return copy(
                activeRun = run.copy(
                    streamed = run.streamed + blocks[index + 1].text.take(2),
                ),
            )
        }
        return finishActiveRun(RunEnd.COMPLETED, run)
    }

    private fun finishActiveRun(end: RunEnd, run: ActiveRun): NekoUiState {
        val breakLabel = if (end == RunEnd.INTERRUPTED) "连接中断" else end.label
        val steps = run.stepViews.map { step ->
            if (step.state == StepState.BUSY) step.copy(outcome = breakLabel, state = StepState.BREAK) else step
        }
        val hasSteps = steps.isNotEmpty()
        val title = when {
            end == RunEnd.COMPLETED && run.count > 0 -> "查看 ${run.count} 项操作 · 示例"
            end == RunEnd.COMPLETED -> "回复完成 · 示例"
            else -> "$breakLabel · 示例"
        }
        val trace = if (hasSteps) AgentTrace(title = title, steps = steps, expanded = run.stepsExpanded) else null
        val mutedStatus = if (!hasSteps && end != RunEnd.COMPLETED) title else null
        val paragraphs = run.streamed.mapIndexed { index, text ->
            ReplyBlock(text, run.reply.getOrNull(index)?.small ?: false)
        }.filter { it.text.isNotEmpty() }
        val message = ChatMessage(
            id = run.id,
            role = run.role,
            paragraphs = paragraphs,
            trace = trace,
            mutedStatus = mutedStatus,
            changedNote = if (run.changed && end != RunEnd.COMPLETED) {
                "已保存的待办更改仍然有效。"
            } else {
                null
            },
        )
        return copy(messages = messages + message, activeRun = null)
    }

    private fun replyFor(text: String, subject: String): List<ReplyBlock> {
        val attachmentValue = attachment
        if (attachmentValue != null && ref == "文件 · ${attachmentValue.name}") {
            return listOf(
                ReplyBlock("这段文字的开头是："),
                ReplyBlock(attachmentValue.text.take(96)),
                ReplyBlock("本地预览，未发送给模型。", small = true),
            )
        }
        return when {
            subject == "散步的晚上" || Regex("散步|下雨").containsMatchIn(text) ->
                listOf(ReplyBlock("周三那天你出门时，雨还没完全停。你还记得走到哪儿了吗？"))
            Regex("小陈|文件|资料").containsMatchIn(text) -> LONG_ANSWER_BLOCKS
            Regex("看展|周六").containsMatchIn(text) ->
                listOf(ReplyBlock("你上回想周六下午去看摄影展。要不要翻一下当时聊的安排？"))
            subject in NekoDemo.stories -> listOf(ReplyBlock(NekoDemo.details[NekoDemo.stories.indexOf(subject)]))
            else -> listOf(ReplyBlock("这是一条本地示例回复。试试问我“上周答应小陈什么了？”"))
        }
    }

    private fun toolsFor(text: String, subject: String, answer: List<ReplyBlock>): List<TraceStepSpec> {
        val attachmentValue = attachment
        if (attachmentValue != null && ref == "文件 · ${attachmentValue.name}") {
            return listOf(TraceStepSpec("note", "读取本地文件", "查看开头的文字", "已读取文件开头"))
        }
        if (text == "明早九点" || text == "已经发了") {
            return listOf(
                TraceStepSpec("clock", "查询日历", "核对已有事项", "已核对「给小陈发资料」"),
                TraceStepSpec(
                    glyph = "note",
                    name = "更新待办",
                    action = if (text == "明早九点") "正在设置明早的提醒" else "正在标记完成",
                    result = "",
                    write = if (text == "明早九点") WriteOp.MORNING_REMINDER else WriteOp.MARK_DONE,
                ),
            )
        }
        if (Regex("散步|下雨").containsMatchIn(subject + text)) {
            return listOf(
                TraceStepSpec("note", "阅读来信", "翻到「散步的晚上」", "散步的晚上 · 昨天"),
                TraceStepSpec("history", "检索过往聊天", "查找下雨那天的对话", "周三 · 过桥以后又下雨了"),
            )
        }
        if (Regex("看展|周六").containsMatchIn(text + subject)) {
            return listOf(TraceStepSpec("ticket", "检索历史话题", "查找看展的安排", "周末去看展 · 周六下午"))
        }
        if (answer == LONG_ANSWER_BLOCKS || Regex("小陈|资料|文件").containsMatchIn(text)) {
            val pendingPlan = plans.any { it.title == "给小陈发资料" && !it.done }
            return listOf(
                TraceStepSpec("history", "搜索聊天记录", "查找你提过小陈的对话", "找到与资料有关的对话"),
                TraceStepSpec("voice", "查看录音转写", "翻到周一下午的记录", "周一 14:36 · 先发表格"),
                TraceStepSpec(
                    "clock",
                    "核对待办",
                    "查看资料有没有发出",
                    if (pendingPlan) "给小陈发资料 · 尚未勾选" else "没有同名未完成事项",
                ),
            )
        }
        if (subject in NekoDemo.stories) {
            return listOf(TraceStepSpec("history", "检索历史话题", "正在找相关记录", subject))
        }
        return emptyList()
    }

    fun encodeToJson(): String {
        val full = buildSavedRoot(saveMessages = true, saveActiveRun = true).toString()
        if (full.length <= NekoSaveLimits.MAX_JSON_CHARS) return full
        val noRun = buildSavedRoot(saveMessages = true, saveActiveRun = false).toString()
        if (noRun.length <= NekoSaveLimits.MAX_JSON_CHARS) return noRun
        return buildSavedRoot(saveMessages = false, saveActiveRun = false).toString()
    }

    private fun buildSavedRoot(saveMessages: Boolean, saveActiveRun: Boolean): JSONObject {
        val root = JSONObject()
        root.put("screen", screenIndex)
        root.put("dark", darkMode)
        root.put("view", view.name)
        root.put("role", role.name)
        root.put("draft", NekoSaveLimits.cap(draft, NekoSaveLimits.MAX_DRAFT_CHARS))
        root.put("expanded", expanded)
        root.put("ref", NekoSaveLimits.cap(ref, NekoSaveLimits.MAX_QUOTE_CHARS))
        root.put("resumeText", NekoSaveLimits.cap(resumeText, NekoSaveLimits.MAX_QUOTE_CHARS))
        root.put("activeDay", activeDay)
        root.put("recording", recording.name)
        root.put("timer", timerSeconds)
        root.put("priorRecording", priorRecording.name)
        root.put("warning", warning?.name ?: JSONObject.NULL)
        root.put("marked", marked)
        root.put("pressure", pressure)
        root.put("memoryFilter", memoryFilter.name)
        root.put("historyQuery", NekoSaveLimits.cap(historyQuery, NekoSaveLimits.MAX_QUERY_CHARS))
        root.put("historySelected", historySelected)
        root.put("nextId", nextId)
        root.put("heroFlightNonce", heroFlightNonce)
        root.put("pressureDemoNonce", pressureDemoNonce)
        root.put(
            "attachment",
            attachment?.let {
                JSONObject()
                    .put("name", NekoFileImport.boundedFileName(it.name))
                    .put("text", NekoFileImport.boundedCitation(it.text))
            } ?: JSONObject.NULL,
        )
        root.put(
            "memoryText",
            JSONArray().also { array ->
                memoryText.take(4).forEach { array.put(NekoSaveLimits.cap(it, NekoSaveLimits.MAX_MEMORY_CHARS)) }
            },
        )
        root.put(
            "messages",
            JSONArray().also { array ->
                if (saveMessages) {
                    messages.takeLast(NekoSaveLimits.MAX_SAVED_MESSAGES).forEach { array.put(messageToJson(it)) }
                }
            },
        )
        root.put(
            "plans",
            JSONArray().also { array ->
                plans.takeLast(NekoSaveLimits.MAX_SAVED_PLANS).forEach { plan ->
                    array.put(
                        JSONObject()
                            .put("id", plan.id)
                            .put("day", plan.day)
                            .put("time", NekoSaveLimits.cap(plan.time, 16))
                            .put("title", NekoSaveLimits.cap(plan.title, NekoSaveLimits.MAX_PLAN_TITLE_CHARS))
                            .put("done", plan.done),
                    )
                }
            },
        )
        root.put(
            "habits",
            JSONArray().also { array ->
                habits.takeLast(NekoSaveLimits.MAX_SAVED_HABITS).forEach { habit ->
                    array.put(
                        JSONObject()
                            .put("id", habit.id)
                            .put("name", NekoSaveLimits.cap(habit.name, 40))
                            .put("icon", NekoSaveLimits.cap(habit.icon, 20))
                            .put("days", JSONArray(habit.days.sorted().take(7))),
                    )
                }
            },
        )
        root.put(
            "activeRun",
            if (saveActiveRun) activeRun?.let { runToJson(it) } ?: JSONObject.NULL else JSONObject.NULL,
        )
        return root
    }

    companion object {
        fun decodeFromJson(value: String): NekoUiState {
            val root = JSONObject(value)
            val messages = mutableListOf<ChatMessage>()
            root.optJSONArray("messages")?.let { array ->
                for (i in 0 until array.length()) messages += messageFromJson(array.getJSONObject(i))
            }
            val plans = mutableListOf<PlanItem>()
            root.optJSONArray("plans")?.let { array ->
                for (i in 0 until array.length()) {
                    val item = array.getJSONObject(i)
                    plans += PlanItem(item.getInt("id"), item.getInt("day"), item.getString("time"), item.getString("title"), item.optBoolean("done"))
                }
            }
            val habits = mutableListOf<Habit>()
            root.optJSONArray("habits")?.let { array ->
                for (i in 0 until array.length()) {
                    val item = array.getJSONObject(i)
                    val days = mutableSetOf<Int>()
                    item.optJSONArray("days")?.let { d -> for (j in 0 until d.length()) days += d.getInt(j) }
                    habits += Habit(item.getInt("id"), item.getString("name"), item.getString("icon"), days)
                }
            }
            val memoryText = mutableListOf<String>()
            root.optJSONArray("memoryText")?.let { array ->
                for (i in 0 until array.length()) memoryText += array.getString(i)
            }
            val attachment = root.optJSONObject("attachment")?.let {
                Attachment(
                    NekoFileImport.boundedFileName(it.getString("name")),
                    NekoFileImport.boundedCitation(it.getString("text")),
                )
            }
            val activeRun = root.optJSONObject("activeRun")?.let { runFromJson(it) }
            return NekoUiState(
                screenIndex = root.optInt("screen", NekoScreen.HOME_INDEX).coerceIn(0, NekoScreen.entries.lastIndex),
                darkMode = root.optBoolean("dark", false),
                view = enumOrDefault(root.optString("view"), OverlayView.NONE),
                role = enumOrDefault(root.optString("role"), CatPersona.WHITE),
                draft = root.optString("draft", ""),
                messages = messages,
                activeRun = activeRun,
                expanded = root.optBoolean("expanded", false),
                ref = root.optString("ref", ""),
                attachment = attachment,
                resumeText = root.optString("resumeText", ""),
                activeDay = root.optInt("activeDay", 4).coerceIn(0, 6),
                plans = plans,
                habits = habits,
                recording = enumOrDefault(root.optString("recording"), RecordingState.RECORDING),
                timerSeconds = root.optInt("timer", 8076),
                priorRecording = enumOrDefault(root.optString("priorRecording"), RecordingState.RECORDING),
                warning = if (root.isNull("warning")) null else enumOrDefault(root.optString("warning"), WarningKind.MIC),
                marked = root.optBoolean("marked", false),
                pressure = root.optInt("pressure", 0).coerceIn(0, 2),
                memoryFilter = enumOrDefault(root.optString("memoryFilter"), MemoryFilter.PREFERENCE),
                memoryText = if (memoryText.isEmpty()) NekoDemo.defaultMemoryText else memoryText,
                historyQuery = root.optString("historyQuery", ""),
                historySelected = root.optInt("historySelected", 0),
                nextId = root.optInt("nextId", 20),
                heroFlightNonce = root.optInt("heroFlightNonce", 0),
                pressureDemoNonce = root.optInt("pressureDemoNonce", 0),
            )
        }

        private fun messageToJson(message: ChatMessage): JSONObject {
            val obj = JSONObject()
            obj.put("id", message.id)
            obj.put("timestamp", NekoSaveLimits.cap(message.timestamp ?: "", 40).takeIf { message.timestamp != null } ?: JSONObject.NULL)
            obj.put("isUser", message.isUser)
            obj.put("role", message.role.name)
            obj.put("text", NekoSaveLimits.cap(message.text, NekoSaveLimits.MAX_MESSAGE_CHARS))
            obj.put("quote", message.quote?.let { NekoSaveLimits.cap(it, NekoSaveLimits.MAX_QUOTE_CHARS) } ?: JSONObject.NULL)
            obj.put("audioSeconds", message.audioSeconds ?: JSONObject.NULL)
            obj.put("small", message.small?.let { NekoSaveLimits.cap(it, NekoSaveLimits.MAX_MESSAGE_SMALL_CHARS) } ?: JSONObject.NULL)
            obj.put("changedNote", message.changedNote?.let { NekoSaveLimits.cap(it, NekoSaveLimits.MAX_MESSAGE_SMALL_CHARS) } ?: JSONObject.NULL)
            obj.put("mutedStatus", message.mutedStatus?.let { NekoSaveLimits.cap(it, NekoSaveLimits.MAX_MESSAGE_SMALL_CHARS) } ?: JSONObject.NULL)
            obj.put("paragraphs", JSONArray().also { array ->
                var remaining = NekoSaveLimits.MAX_MESSAGE_CHARS
                var count = 0
                message.paragraphs.forEach { block ->
                    if (count >= NekoSaveLimits.MAX_MESSAGE_PARAGRAPHS || remaining <= 0) return@forEach
                    val text = NekoSaveLimits.cap(block.text, remaining)
                    remaining -= text.length
                    count += 1
                    array.put(JSONObject().put("text", text).put("small", block.small))
                }
            })
            obj.put("trace", message.trace?.let { traceToJson(it) } ?: JSONObject.NULL)
            return obj
        }

        private fun messageFromJson(obj: JSONObject): ChatMessage {
            val paragraphs = mutableListOf<ReplyBlock>()
            obj.optJSONArray("paragraphs")?.let { array ->
                for (i in 0 until array.length()) {
                    val block = array.getJSONObject(i)
                    paragraphs += ReplyBlock(block.getString("text"), block.optBoolean("small"))
                }
            }
            return ChatMessage(
                id = obj.getInt("id"),
                timestamp = if (obj.isNull("timestamp")) null else obj.getString("timestamp"),
                isUser = obj.optBoolean("isUser"),
                role = enumOrDefault(obj.optString("role"), CatPersona.WHITE),
                text = obj.optString("text", ""),
                quote = if (obj.isNull("quote")) null else obj.getString("quote"),
                paragraphs = paragraphs,
                audioSeconds = if (obj.isNull("audioSeconds")) null else obj.getInt("audioSeconds"),
                small = if (obj.isNull("small")) null else obj.getString("small"),
                trace = obj.optJSONObject("trace")?.let { traceFromJson(it) },
                changedNote = if (obj.isNull("changedNote")) null else obj.getString("changedNote"),
                mutedStatus = if (obj.isNull("mutedStatus")) null else obj.getString("mutedStatus"),
            )
        }

        private fun traceToJson(trace: AgentTrace): JSONObject {
            val obj = JSONObject()
            obj.put("title", NekoSaveLimits.cap(trace.title, NekoSaveLimits.MAX_TRACE_TITLE_CHARS))
            obj.put("expanded", trace.expanded)
            obj.put("steps", JSONArray().also { array ->
                trace.steps.take(NekoSaveLimits.MAX_TRACE_STEPS).forEach { step ->
                    array.put(
                        JSONObject()
                            .put("glyph", NekoSaveLimits.cap(step.glyph, 20))
                            .put("name", NekoSaveLimits.cap(step.name, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("action", NekoSaveLimits.cap(step.action, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("outcome", NekoSaveLimits.cap(step.outcome, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("state", step.state.name),
                    )
                }
            })
            return obj
        }

        private fun traceFromJson(obj: JSONObject): AgentTrace {
            val steps = mutableListOf<TraceStepView>()
            obj.optJSONArray("steps")?.let { array ->
                for (i in 0 until array.length()) {
                    val s = array.getJSONObject(i)
                    steps += TraceStepView(
                        s.getString("glyph"),
                        s.getString("name"),
                        s.getString("action"),
                        s.optString("outcome"),
                        enumOrDefault(s.optString("state"), StepState.SETTLED),
                    )
                }
            }
            return AgentTrace(obj.getString("title"), steps, obj.optBoolean("expanded"))
        }

        private fun runToJson(run: ActiveRun): JSONObject {
            val obj = JSONObject()
            obj.put("id", run.id)
            obj.put("role", run.role.name)
            obj.put("nextStep", run.nextStep)
            obj.put("phase", run.phase.name)
            obj.put("title", NekoSaveLimits.cap(run.title, NekoSaveLimits.MAX_TRACE_TITLE_CHARS))
            obj.put("count", run.count)
            obj.put("changed", run.changed)
            obj.put("userExpanded", run.userExpanded)
            obj.put("stepsExpanded", run.stepsExpanded)
            obj.put("streamed", JSONArray().also { array ->
                var remaining = NekoSaveLimits.MAX_ACTIVE_REPLY_CHARS
                run.streamed.take(NekoSaveLimits.MAX_MESSAGE_PARAGRAPHS).forEach { value ->
                    if (remaining <= 0) return@forEach
                    val text = NekoSaveLimits.cap(value, remaining)
                    remaining -= text.length
                    array.put(text)
                }
            })
            obj.put("reply", JSONArray().also { array ->
                var remaining = NekoSaveLimits.MAX_ACTIVE_REPLY_CHARS
                var count = 0
                run.reply.forEach { block ->
                    if (count >= NekoSaveLimits.MAX_MESSAGE_PARAGRAPHS || remaining <= 0) return@forEach
                    val text = NekoSaveLimits.cap(block.text, remaining)
                    remaining -= text.length
                    count += 1
                    array.put(JSONObject().put("text", text).put("small", block.small))
                }
            })
            obj.put("steps", JSONArray().also { array ->
                run.steps.take(NekoSaveLimits.MAX_TRACE_STEPS).forEach { step ->
                    array.put(
                        JSONObject()
                            .put("glyph", NekoSaveLimits.cap(step.glyph, 20))
                            .put("name", NekoSaveLimits.cap(step.name, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("action", NekoSaveLimits.cap(step.action, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("result", NekoSaveLimits.cap(step.result, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("write", step.write?.name ?: JSONObject.NULL),
                    )
                }
            })
            obj.put("stepViews", JSONArray().also { array ->
                run.stepViews.take(NekoSaveLimits.MAX_TRACE_STEPS).forEach { step ->
                    array.put(
                        JSONObject()
                            .put("glyph", NekoSaveLimits.cap(step.glyph, 20))
                            .put("name", NekoSaveLimits.cap(step.name, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("action", NekoSaveLimits.cap(step.action, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("outcome", NekoSaveLimits.cap(step.outcome, NekoSaveLimits.MAX_TRACE_TEXT_CHARS))
                            .put("state", step.state.name),
                    )
                }
            })
            return obj
        }

        private fun runFromJson(obj: JSONObject): ActiveRun {
            val reply = mutableListOf<ReplyBlock>()
            obj.optJSONArray("reply")?.let { array ->
                for (i in 0 until array.length()) {
                    val b = array.getJSONObject(i)
                    reply += ReplyBlock(b.getString("text"), b.optBoolean("small"))
                }
            }
            val steps = mutableListOf<TraceStepSpec>()
            obj.optJSONArray("steps")?.let { array ->
                for (i in 0 until array.length()) {
                    val s = array.getJSONObject(i)
                    steps += TraceStepSpec(
                        s.getString("glyph"),
                        s.getString("name"),
                        s.getString("action"),
                        s.optString("result"),
                        if (s.isNull("write")) null else enumOrDefault(s.optString("write"), WriteOp.MARK_DONE),
                    )
                }
            }
            val stepViews = mutableListOf<TraceStepView>()
            obj.optJSONArray("stepViews")?.let { array ->
                for (i in 0 until array.length()) {
                    val s = array.getJSONObject(i)
                    stepViews += TraceStepView(
                        s.getString("glyph"),
                        s.getString("name"),
                        s.getString("action"),
                        s.optString("outcome"),
                        enumOrDefault(s.optString("state"), StepState.BUSY),
                    )
                }
            }
            val streamed = mutableListOf<String>()
            obj.optJSONArray("streamed")?.let { array ->
                for (i in 0 until array.length()) streamed += array.getString(i)
            }
            val rawPhase = enumOrDefault(obj.optString("phase"), RunPhase.WAITING)
            val phase = if (rawPhase == RunPhase.STEP_RUNNING && steps.isEmpty()) RunPhase.WAITING else rawPhase
            val nextStep = if (steps.isEmpty()) {
                0
            } else {
                obj.optInt("nextStep", 0).coerceIn(0, steps.lastIndex)
            }
            return ActiveRun(
                id = obj.getInt("id"),
                role = enumOrDefault(obj.optString("role"), CatPersona.WHITE),
                reply = reply,
                steps = steps,
                nextStep = nextStep,
                phase = phase,
                title = obj.optString("title", "正在思考"),
                count = obj.optInt("count", 0),
                changed = obj.optBoolean("changed", false),
                userExpanded = obj.optBoolean("userExpanded", false),
                stepViews = stepViews,
                stepsExpanded = obj.optBoolean("stepsExpanded", false),
                streamed = streamed,
            )
        }

        private inline fun <reified T : Enum<T>> enumOrDefault(name: String, fallback: T): T =
            enumValues<T>().firstOrNull { it.name == name } ?: fallback
    }
}
