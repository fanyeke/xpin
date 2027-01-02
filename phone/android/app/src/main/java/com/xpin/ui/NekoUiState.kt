package com.xpin.ui

import com.xpin.chat.ChatError
import com.xpin.chat.ChatEvent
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
    val reply: List<ReplyBlock> = emptyList(),
    val steps: List<TraceStepSpec> = emptyList(),
    val nextStep: Int = 0,
    val phase: RunPhase = RunPhase.WAITING,
    val title: String = "正在思考",
    val count: Int = 0,
    val changed: Boolean = false,
    val userExpanded: Boolean = false,
    val stepViews: List<TraceStepView> = emptyList(),
    val stepsExpanded: Boolean = false,
    val streamed: List<String> = emptyList(),
    val userId: Int = -1,
    val inputText: String = "",
    val inputRef: String = "",
    val inputResumeText: String = "",
    val inputAttachment: Attachment? = null,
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

const val DEMO_MARK = "模拟数据 · 仅界面演示，不联网、不录真实音频、不调用模型"

enum class ChatNoticeAction {
    DISMISS,
    OPEN_HUB,
}

enum class ChatNoticeKind {
    NOT_CONFIGURED,
    RECONFIGURE_REQUIRED,
    CREDENTIAL_UNAVAILABLE,
    AUTHENTICATION_FAILED,
    RATE_LIMITED,
    REDIRECT_BLOCKED,
    HTTP_ERROR,
    TIMEOUT,
    NETWORK,
    PROTOCOL_ERROR,
    PROVIDER_ERROR,
    INCOMPLETE,
    EMPTY_RESPONSE,
}

data class ChatNotice(
    val kind: ChatNoticeKind,
    val message: String,
    val action: ChatNoticeAction = ChatNoticeAction.DISMISS,
)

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
 * Pure UI state for the native four-screen port and chat reducers. Network, file access, recording
 * and persistence side effects live outside this state holder; non-chat demo values stay local.
 */
data class NekoUiState(
    val screenIndex: Int = NekoScreen.HOME_INDEX,
    val darkMode: Boolean = false,
    val view: OverlayView = OverlayView.NONE,
    val role: CatPersona = CatPersona.WHITE,
    val draft: String = "",
    val messages: List<ChatMessage> = emptyList(),
    val activeRun: ActiveRun? = null,
    val chatNotice: ChatNotice? = null,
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

    fun quoteLetter(): NekoUiState = copy(
        ref = "散步的晚上",
        attachment = null,
        view = OverlayView.CHAT,
    )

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
        return copy(ref = NekoDemo.stories[index], attachment = null, view = OverlayView.CHAT)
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
            ref = NekoFileImport.fileReference(safeName),
            view = OverlayView.CHAT,
        )
    }

    fun clearRef(): NekoUiState = copy(ref = "", attachment = null)

    fun dismissChatNotice(): NekoUiState = copy(chatNotice = null)

    fun openModelConfig(): NekoUiState = dismissChatNotice().goPage(NekoScreen.HUB.ordinal)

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

    fun beginChatSend(textRaw: String): NekoUiState {
        if (activeRun != null) return this
        val text = textRaw.trim()
        if (text.isEmpty()) return this
        val subject = ref.ifEmpty { resumeText }
        val visibleAttachment = NekoFileImport.attachmentForReference(ref, attachment)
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
            phase = RunPhase.WAITING,
            title = "正在思考",
            userId = userId,
            inputText = text,
            inputRef = ref,
            inputResumeText = resumeText,
            inputAttachment = visibleAttachment,
        )
        return copy(
            messages = messages + userMessage,
            activeRun = run,
            chatNotice = null,
            expanded = true,
            draft = "",
            ref = "",
            attachment = null,
            resumeText = subject,
            nextId = nextId + 2,
        )
    }

    fun chatDelta(runId: Int, delta: String): NekoUiState {
        val run = activeRun ?: return this
        if (run.id != runId || delta.isEmpty()) return this
        val current = run.streamed.joinToString("")
        return copy(
            activeRun = run.copy(
                phase = RunPhase.STREAMING,
                streamed = listOf(current + delta),
            ),
        )
    }

    fun finishChatRun(runId: Int, event: ChatEvent): NekoUiState {
        val run = activeRun ?: return this
        if (run.id != runId) return this
        return when (event) {
            is ChatEvent.Delta -> chatDelta(runId, event.text)
            is ChatEvent.Completed -> {
                val text = event.text.ifBlank { run.streamed.joinToString("") }
                if (text.isBlank()) {
                    failChatRun(run, ChatNotice(ChatNoticeKind.EMPTY_RESPONSE, "模型没有返回内容，请稍后重试。"))
                } else {
                    copy(
                        messages = messages + ChatMessage(
                            id = run.id,
                            role = run.role,
                            paragraphs = listOf(ReplyBlock(text)),
                        ),
                        activeRun = null,
                        chatNotice = null,
                    )
                }
            }
            is ChatEvent.Incomplete -> {
                val partial = event.partialText.ifBlank { run.streamed.joinToString("") }
                if (partial.isBlank()) {
                    failChatRun(run, ChatNotice(ChatNoticeKind.INCOMPLETE, "回复没有完整结束，请重试。"))
                } else {
                    val restored = restoreChatInput(run)
                    restored.copy(
                        messages = restored.messages + ChatMessage(
                            id = run.id,
                            role = run.role,
                            paragraphs = listOf(ReplyBlock(partial)),
                            mutedStatus = "回复没有完整结束",
                        ),
                        activeRun = null,
                        chatNotice = ChatNotice(
                            ChatNoticeKind.INCOMPLETE,
                            "回复没有完整结束，已保留可见内容，可修改后重试。",
                        ),
                    )
                }
            }
            is ChatEvent.Failed -> {
                val partial = event.partialText.ifBlank { run.streamed.joinToString("") }
                val notice = noticeFor(event.error)
                if (partial.isBlank()) {
                    failChatRun(run, notice)
                } else {
                    val restored = restoreChatInput(run)
                    restored.copy(
                        messages = restored.messages + ChatMessage(
                            id = run.id,
                            role = run.role,
                            paragraphs = listOf(ReplyBlock(partial)),
                            mutedStatus = "未完成",
                        ),
                        activeRun = null,
                        chatNotice = notice,
                    )
                }
            }
            is ChatEvent.Cancelled -> {
                val partial = event.partialText.ifBlank { run.streamed.joinToString("") }
                if (partial.isBlank()) {
                    val restored = restoreChatInput(run)
                    restored.copy(
                        messages = restored.messages.filterNot { it.id == run.userId },
                        activeRun = null,
                        chatNotice = null,
                    )
                } else {
                    copy(
                        messages = messages + ChatMessage(
                            id = run.id,
                            role = run.role,
                            paragraphs = listOf(ReplyBlock(partial)),
                            mutedStatus = "已停止",
                        ),
                        activeRun = null,
                        chatNotice = null,
                    )
                }
            }
        }
    }

    fun stopChatRun(): NekoUiState {
        val run = activeRun ?: return this
        return finishChatRun(
            run.id,
            ChatEvent.Cancelled(run.streamed.joinToString("")),
        )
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

    fun recoverInterruptedChat(): NekoUiState {
        val run = activeRun ?: return this
        val partial = run.streamed.joinToString("")
        val restored = restoreChatInput(run)
        val notice = ChatNotice(
            ChatNoticeKind.NETWORK,
            "上次回复因连接中断未完成，已保留输入和可见内容。",
        )
        return if (partial.isBlank()) {
            restored.copy(
                messages = restored.messages.filterNot { it.id == run.userId },
                activeRun = null,
                chatNotice = notice,
            )
        } else {
            restored.copy(
                messages = restored.messages + ChatMessage(
                    id = run.id,
                    role = run.role,
                    paragraphs = listOf(ReplyBlock(partial)),
                    mutedStatus = "连接中断",
                ),
                activeRun = null,
                chatNotice = notice,
            )
        }
    }

    private fun failChatRun(run: ActiveRun, notice: ChatNotice): NekoUiState {
        val restored = restoreChatInput(run)
        return restored.copy(
            messages = restored.messages.filterNot { it.id == run.userId },
            activeRun = null,
            chatNotice = notice,
        )
    }

    private fun restoreChatInput(run: ActiveRun): NekoUiState {
        if (draft.isNotEmpty() || ref.isNotEmpty() || attachment != null) return this
        return copy(
            draft = run.inputText,
            ref = run.inputRef,
            attachment = NekoFileImport.attachmentForReference(run.inputRef, run.inputAttachment),
            resumeText = run.inputResumeText,
        )
    }

    private fun noticeFor(error: ChatError): ChatNotice = when (error) {
        ChatError.NotConfigured -> ChatNotice(
            ChatNoticeKind.NOT_CONFIGURED,
            "尚未配置模型服务。请前往 日常 → 模型服务 配置后重试。",
            ChatNoticeAction.OPEN_HUB,
        )
        is ChatError.ReconfigureRequired -> ChatNotice(
            ChatNoticeKind.RECONFIGURE_REQUIRED,
            "模型配置无法读取，请前往 日常 → 模型服务 重新配置。",
            ChatNoticeAction.OPEN_HUB,
        )
        ChatError.CredentialUnavailable -> ChatNotice(
            ChatNoticeKind.CREDENTIAL_UNAVAILABLE,
            "模型凭据不可用于当前服务，请前往 日常 → 模型服务 重新配置。",
            ChatNoticeAction.OPEN_HUB,
        )
        ChatError.AuthenticationFailed -> ChatNotice(
            ChatNoticeKind.AUTHENTICATION_FAILED,
            "模型服务认证失败，请前往 日常 → 模型服务 更换密钥。",
            ChatNoticeAction.OPEN_HUB,
        )
        is ChatError.RateLimited -> {
            val retry = error.retryAfterSeconds?.let { "请 $it 秒后重试。" } ?: "请稍后重试。"
            ChatNotice(ChatNoticeKind.RATE_LIMITED, "请求过于频繁，$retry")
        }
        is ChatError.RedirectBlocked -> ChatNotice(
            ChatNoticeKind.REDIRECT_BLOCKED,
            "模型服务返回了重定向（${error.statusCode}），已停止发送。请检查服务地址。",
            ChatNoticeAction.OPEN_HUB,
        )
        is ChatError.HttpError -> ChatNotice(
            ChatNoticeKind.HTTP_ERROR,
            "模型服务返回错误（${error.statusCode}），请稍后重试。",
        )
        ChatError.Timeout -> ChatNotice(ChatNoticeKind.TIMEOUT, "模型回复超时，请稍后重试。")
        ChatError.Network -> ChatNotice(ChatNoticeKind.NETWORK, "网络连接失败，请检查网络后重试。")
        ChatError.ProtocolError -> ChatNotice(ChatNoticeKind.PROTOCOL_ERROR, "模型回复格式异常，已停止。")
        ChatError.ProviderError -> ChatNotice(ChatNoticeKind.PROVIDER_ERROR, "模型服务返回错误，请稍后重试。")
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
        root.put(
            "chatNotice",
            chatNotice?.let {
                JSONObject()
                    .put("kind", it.kind.name)
                    .put("message", NekoSaveLimits.cap(it.message, 200))
                    .put("action", it.action.name)
            } ?: JSONObject.NULL,
        )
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
            NekoFileImport.attachmentForReference(ref, attachment)?.let {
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
            val ref = root.optString("ref", "")
            val savedAttachment = root.optJSONObject("attachment")?.let {
                Attachment(
                    NekoFileImport.boundedFileName(it.getString("name")),
                    NekoFileImport.boundedCitation(it.getString("text")),
                )
            }
            val attachment = NekoFileImport.attachmentForReference(ref, savedAttachment)
            val activeRun = root.optJSONObject("activeRun")?.let { runFromJson(it) }
            val chatNotice = root.optJSONObject("chatNotice")?.let {
                ChatNotice(
                    kind = enumOrDefault(it.optString("kind"), ChatNoticeKind.NETWORK),
                    message = NekoSaveLimits.cap(it.optString("message", ""), 200),
                    action = enumOrDefault(it.optString("action"), ChatNoticeAction.DISMISS),
                )
            }
            return NekoUiState(
                screenIndex = root.optInt("screen", NekoScreen.HOME_INDEX).coerceIn(0, NekoScreen.entries.lastIndex),
                darkMode = root.optBoolean("dark", false),
                view = enumOrDefault(root.optString("view"), OverlayView.NONE),
                role = enumOrDefault(root.optString("role"), CatPersona.WHITE),
                draft = root.optString("draft", ""),
                messages = messages,
                activeRun = activeRun,
                chatNotice = chatNotice,
                expanded = root.optBoolean("expanded", false),
                ref = ref,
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
            ).recoverInterruptedChat()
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
            obj.put("userId", run.userId)
            obj.put("inputText", NekoSaveLimits.cap(run.inputText, NekoSaveLimits.MAX_DRAFT_CHARS))
            obj.put("inputRef", NekoSaveLimits.cap(run.inputRef, NekoSaveLimits.MAX_QUOTE_CHARS))
            obj.put("inputResumeText", NekoSaveLimits.cap(run.inputResumeText, NekoSaveLimits.MAX_QUOTE_CHARS))
            obj.put(
                "inputAttachment",
                NekoFileImport.attachmentForReference(run.inputRef, run.inputAttachment)?.let {
                    JSONObject()
                        .put("name", NekoFileImport.boundedFileName(it.name))
                        .put("text", NekoFileImport.boundedCitation(it.text))
                } ?: JSONObject.NULL,
            )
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
            val inputRef = obj.optString("inputRef", "")
            val savedInputAttachment = obj.optJSONObject("inputAttachment")?.let {
                Attachment(
                    NekoFileImport.boundedFileName(it.getString("name")),
                    NekoFileImport.boundedCitation(it.getString("text")),
                )
            }
            val inputAttachment = NekoFileImport.attachmentForReference(inputRef, savedInputAttachment)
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
                userId = obj.optInt("userId", -1),
                inputText = obj.optString("inputText", ""),
                inputRef = inputRef,
                inputResumeText = obj.optString("inputResumeText", ""),
                inputAttachment = inputAttachment,
            )
        }

        private inline fun <reified T : Enum<T>> enumOrDefault(name: String, fallback: T): T =
            enumValues<T>().firstOrNull { it.name == name } ?: fallback
    }
}
