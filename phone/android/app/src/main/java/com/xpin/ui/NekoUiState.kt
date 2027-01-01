package com.xpin.ui

import org.json.JSONArray
import org.json.JSONObject

enum class NekoScreen(val label: String) {
    HUB("功能台"),
    HOME("双猫主页"),
    CALENDAR("日历与待办"),
    RECORDER("录音与信箱");

    companion object {
        const val HOME_INDEX = 1
        fun at(index: Int): NekoScreen = entries.getOrElse(index.coerceIn(0, entries.lastIndex)) { HOME }
    }
}

enum class CatPersona(val label: String, val role: String) {
    WHITE("白猫", "倾听"),
    BLACK("黑猫", "整理"),
}

enum class DemoRecorderState(val label: String) {
    IDLE("未开始（演示）"),
    RECORDING("模拟录音中（演示）"),
    PAUSED("模拟暂停（演示）"),
}

enum class LettersDemoState(val label: String) {
    LETTER("来信"),
    EMPTY("空信箱"),
    ERROR("转写错误"),
}

data class ChatMessage(
    val id: Int,
    val speaker: String,
    val text: String,
    val quote: String? = null,
)

data class TaskItem(
    val id: Int,
    val title: String,
    val done: Boolean = false,
)

data class LetterQuote(
    val title: String,
    val excerpt: String,
)

/** A static, clearly labelled sample shown only to illustrate the shared timeline. */
data class DemoLine(
    val speaker: String,
    val text: String,
)

val DEMO_CHAT_LINES = listOf(
    DemoLine("白猫", "周末去看展，听起来不错。要记下来吗？"),
    DemoLine("黑猫", "记下了：周末看展。等你说什么时候去。（静态示例）"),
)

const val DEMO_MODEL_NOTICE =
    "演示原型：未连接模型，消息仅保留在本次本机会话，不发送到网络。"

const val DEMO_RECORDING_NOTICE =
    "演示原型：只切换界面状态，不请求麦克风权限、不启动录音服务、不采集音频。"

/**
 * Pure state for the four-screen native prototype. Everything here is local and simulated:
 * it never touches recording services, network clients, model clients or persistent app data.
 */
data class NekoUiState(
    val screenIndex: Int = NekoScreen.HOME_INDEX,
    val chatOpen: Boolean = false,
    val selectedPersona: CatPersona = CatPersona.WHITE,
    val draft: String = "",
    val messages: List<ChatMessage> = emptyList(),
    val quotedLetter: LetterQuote? = null,
    val tasks: List<TaskItem> = demoTasks(),
    val newTaskDraft: String = "",
    val recorderState: DemoRecorderState = DemoRecorderState.IDLE,
    val lettersView: LettersDemoState = LettersDemoState.LETTER,
    val letterPlaying: Boolean = false,
    val letterPositionSec: Float = 0f,
    val letterDurationSec: Float = 92f,
    val notice: String? = null,
) {
    val currentScreen: NekoScreen get() = NekoScreen.at(screenIndex)
    val canHandleBack: Boolean get() = chatOpen || screenIndex != NekoScreen.HOME_INDEX
    val hasConversation: Boolean get() = messages.isNotEmpty() || draft.isNotBlank() || quotedLetter != null

    fun selectPersonaAndOpenChat(persona: CatPersona): NekoUiState =
        copy(selectedPersona = persona, chatOpen = true)

    fun openChatFromInput(): NekoUiState = copy(chatOpen = true)

    fun closeChatToHome(): NekoUiState = copy(chatOpen = false, screenIndex = NekoScreen.HOME_INDEX)

    fun goHome(): NekoUiState = copy(screenIndex = NekoScreen.HOME_INDEX)

    fun switchScreen(index: Int): NekoUiState =
        if (chatOpen) this else copy(screenIndex = index.coerceIn(0, NekoScreen.entries.lastIndex))

    fun swipeTo(index: Int): NekoUiState = switchScreen(index)

    fun updateDraft(text: String): NekoUiState = copy(draft = text)

    fun switchPersona(persona: CatPersona): NekoUiState = copy(selectedPersona = persona)

    fun quoteLetter(letter: LetterQuote): NekoUiState =
        copy(quotedLetter = letter, chatOpen = true)

    fun clearQuote(): NekoUiState = copy(quotedLetter = null)

    fun sendMessage(): NekoUiState {
        val text = draft.trim()
        if (!chatOpen || text.isEmpty()) return this
        val nextId = (messages.maxOfOrNull { it.id } ?: 0) + 1
        val quote = quotedLetter?.let { "《${it.title}》 ${it.excerpt}" }
        return copy(
            messages = messages + ChatMessage(nextId, "你", text, quote),
            draft = "",
            quotedLetter = null,
            notice = DEMO_MODEL_NOTICE,
        )
    }

    fun toggleTask(id: Int): NekoUiState =
        copy(tasks = tasks.map { if (it.id == id) it.copy(done = !it.done) else it })

    fun updateNewTaskDraft(text: String): NekoUiState = copy(newTaskDraft = text)

    fun addTask(): NekoUiState {
        val title = newTaskDraft.trim()
        if (title.isEmpty()) return this
        val nextId = (tasks.maxOfOrNull { it.id } ?: 0) + 1
        return copy(tasks = tasks + TaskItem(nextId, title), newTaskDraft = "")
    }

    fun clearTasks(): NekoUiState = copy(tasks = emptyList())

    fun restoreDemoTasks(): NekoUiState = copy(tasks = demoTasks())

    fun setRecorderState(state: DemoRecorderState): NekoUiState = copy(recorderState = state)

    fun setLettersView(view: LettersDemoState): NekoUiState =
        copy(lettersView = view, letterPlaying = if (view == LettersDemoState.LETTER) letterPlaying else false)

    fun toggleLetterPlayback(): NekoUiState =
        if (lettersView == LettersDemoState.LETTER) copy(letterPlaying = !letterPlaying) else this

    fun seekLetter(positionSec: Float): NekoUiState =
        copy(letterPositionSec = positionSec.coerceIn(0f, letterDurationSec))

    fun showNotice(text: String): NekoUiState = copy(notice = text)

    fun clearNotice(): NekoUiState = copy(notice = null)

    fun encodeToJson(): String {
        val root = JSONObject()
        root.put("screen", screenIndex)
        root.put("chatOpen", chatOpen)
        root.put("persona", selectedPersona.name)
        root.put("draft", draft)
        root.put("newTaskDraft", newTaskDraft)
        root.put("recorder", recorderState.name)
        root.put("letters", lettersView.name)
        root.put("playing", letterPlaying)
        root.put("position", letterPositionSec.toDouble())
        root.put("duration", letterDurationSec.toDouble())
        root.put("notice", notice ?: JSONObject.NULL)
        root.put(
            "quote",
            quotedLetter?.let {
                JSONObject().put("title", it.title).put("excerpt", it.excerpt)
            } ?: JSONObject.NULL,
        )
        val messageArr = JSONArray()
        messages.forEach { message ->
            messageArr.put(
                JSONObject()
                    .put("id", message.id)
                    .put("speaker", message.speaker)
                    .put("text", message.text)
                    .put("quote", message.quote ?: JSONObject.NULL),
            )
        }
        root.put("messages", messageArr)
        val taskArr = JSONArray()
        tasks.forEach { task ->
            taskArr.put(
                JSONObject()
                    .put("id", task.id)
                    .put("title", task.title)
                    .put("done", task.done),
            )
        }
        root.put("tasks", taskArr)
        return root.toString()
    }

    companion object {
        fun demoTasks(): List<TaskItem> = listOf(
            TaskItem(1, "给妈妈回电话"),
            TaskItem(2, "买猫粮"),
            TaskItem(3, "交电费", done = true),
        )

        fun decodeFromJson(value: String): NekoUiState {
            val root = JSONObject(value)
            val messages = mutableListOf<ChatMessage>()
            root.optJSONArray("messages")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val item = arr.getJSONObject(i)
                    messages += ChatMessage(
                        id = item.getInt("id"),
                        speaker = item.getString("speaker"),
                        text = item.getString("text"),
                        quote = if (item.isNull("quote")) null else item.getString("quote"),
                    )
                }
            }
            val tasks = mutableListOf<TaskItem>()
            root.optJSONArray("tasks")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val item = arr.getJSONObject(i)
                    tasks += TaskItem(
                        id = item.getInt("id"),
                        title = item.getString("title"),
                        done = item.getBoolean("done"),
                    )
                }
            }
            val quoteObject = root.optJSONObject("quote")
            val quote = quoteObject?.let {
                LetterQuote(it.getString("title"), it.getString("excerpt"))
            }
            val persona = enumValueOrDefault(root.optString("persona"), CatPersona.WHITE)
            val recorder = enumValueOrDefault(root.optString("recorder"), DemoRecorderState.IDLE)
            val letters = enumValueOrDefault(root.optString("letters"), LettersDemoState.LETTER)
            return NekoUiState(
                screenIndex = root.optInt("screen", NekoScreen.HOME_INDEX)
                    .coerceIn(0, NekoScreen.entries.lastIndex),
                chatOpen = root.optBoolean("chatOpen", false),
                selectedPersona = persona,
                draft = root.optString("draft", ""),
                messages = messages,
                quotedLetter = quote,
                tasks = tasks,
                newTaskDraft = root.optString("newTaskDraft", ""),
                recorderState = recorder,
                lettersView = letters,
                letterPlaying = root.optBoolean("playing", false),
                letterPositionSec = root.optDouble("position", 0.0).toFloat(),
                letterDurationSec = root.optDouble("duration", 92.0).toFloat(),
                notice = if (root.isNull("notice")) null else root.optString("notice"),
            )
        }

        private inline fun <reified T : Enum<T>> enumValueOrDefault(name: String, fallback: T): T =
            enumValues<T>().firstOrNull { it.name == name } ?: fallback
    }
}
