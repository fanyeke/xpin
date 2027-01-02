package com.xpin.ui

import com.xpin.chat.ChatCat
import com.xpin.chat.ChatError
import com.xpin.chat.ChatEvent
import com.xpin.chat.ChatEventListener
import com.xpin.chat.ChatStreamHandle
import com.xpin.chat.ChatStreamingClient
import com.xpin.chat.ChatTurn
import com.xpin.chat.ChatMessage as WireChatMessage
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executor

/**
 * Bridges the Compose chat state to the production T04 config reader and T05 streaming client.
 *
 * Each send starts on [ioExecutor] so the encrypted configuration is read off the main thread.
 * Events are marshalled back through [mainExecutor] and guarded by a generation token so a stopped,
 * replaced or disposed turn can never deliver late text into the shared timeline.
 */
class NekoChatController(
  private val client: ChatStreamingClient,
  private val readState: () -> NekoUiState,
  private val updateState: (NekoUiState) -> Unit,
  private val mainExecutor: Executor,
  private val ioExecutor: Executor,
  private val nowText: () -> String? = { defaultTimeText() },
) {
  private data class StartPlan(
    val generation: Long,
    val runId: Int,
    val history: List<WireChatMessage>,
    val turn: ChatTurn,
  )

  private val lock = Any()
  private var generation = 0L
  private var currentRunId: Int? = null
  private var currentHandle: ChatStreamHandle? = null

  /**
   * Commits the current draft and starts one real streaming turn. [textOverride] is only a
   * shortcut input when the composer is empty; it never overwrites an existing user draft.
   */
  fun send(textOverride: String? = null): Boolean {
    val plan = synchronized(lock) {
      var state = readState()
      if (state.pending) return false
      if (textOverride != null) {
        if (state.draft.isNotBlank()) return false
        state = state.updateDraft(textOverride)
        updateState(state)
      }
      val text = state.draft.trim()
      if (text.isEmpty()) return false
      val sendState = state.beginChatSend(text)
      val run = sendState.activeRun ?: return false
      updateState(sendState)
      val nextGeneration = ++generation
      currentRunId = run.id
      currentHandle = null
      StartPlan(
        generation = nextGeneration,
        runId = run.id,
        history = historyFor(sendState.messages),
        turn = ChatTurn(
          cat = sendState.role.toChatCat(),
          currentTime = nowText()?.trim()?.takeIf { it.isNotEmpty() },
          memories = emptyList(),
          references = referencesFor(run),
        ),
      )
    }

    val listener = ChatEventListener { event ->
      mainExecutor.execute { deliver(plan.generation, plan.runId, event) }
    }
    try {
      ioExecutor.execute {
        val stillCurrent = synchronized(lock) {
          generation == plan.generation && currentRunId == plan.runId
        }
        if (!stillCurrent) return@execute
        val handle = try {
          client.start(plan.history, plan.turn, listener)
        } catch (e: Exception) {
          listener.onEvent(ChatEvent.Failed(ChatError.ProtocolError))
          return@execute
        }
        val cancelNow = synchronized(lock) {
          if (generation == plan.generation && currentRunId == plan.runId) {
            currentHandle = handle
            false
          } else {
            true
          }
        }
        if (cancelNow) cancelHandle(handle)
      }
    } catch (e: Exception) {
      mainExecutor.execute {
        deliver(plan.generation, plan.runId, ChatEvent.Failed(ChatError.Network))
      }
    }
    return true
  }

  /** Stops the active turn immediately and keeps any text already shown. */
  fun stop() {
    val handle: ChatStreamHandle?
    synchronized(lock) {
      val state = readState()
      if (state.activeRun == null) return
      generation += 1
      currentRunId = null
      handle = currentHandle
      currentHandle = null
      updateState(state.stopChatRun())
    }
    if (handle != null) cancelHandle(handle)
  }

  /** Invalidates the active turn without mutating UI state, used when the host is disposed. */
  fun cancel() {
    val handle: ChatStreamHandle?
    synchronized(lock) {
      generation += 1
      currentRunId = null
      handle = currentHandle
      currentHandle = null
    }
    if (handle != null) cancelHandle(handle)
  }

  private fun deliver(generation: Long, runId: Int, event: ChatEvent) {
    val shouldApply = synchronized(lock) {
      if (this.generation != generation || currentRunId != runId) {
        false
      } else {
        if (event.isTerminal) {
          this.generation += 1
          currentRunId = null
          currentHandle = null
        }
        true
      }
    }
    if (!shouldApply) return
    val state = readState()
    if (state.activeRun?.id != runId) return
    val next = if (event is ChatEvent.Delta) {
      state.chatDelta(runId, event.text)
    } else {
      state.finishChatRun(runId, event)
    }
    updateState(next)
  }

  private fun cancelHandle(handle: ChatStreamHandle) {
    // Cancel synchronously so disposal can shut down the io executor immediately afterwards
    // without relying on a queued task surviving shutdownNow. OkHttp Call.cancel is thread-safe.
    runCatching { handle.cancel() }
  }

  private fun historyFor(messages: List<ChatMessage>): List<WireChatMessage> {
    val history = ArrayList<WireChatMessage>()
    for (message in messages) {
      if (message.timestamp != null) continue
      if (message.isUser) {
        val text = message.text.trim()
        if (text.isNotEmpty()) history += WireChatMessage.user(text)
      } else {
        val text = message.paragraphs.joinToString("\n") { it.text }.trim()
        if (text.isNotEmpty()) history += WireChatMessage.assistant(message.role.toChatCat(), text)
      }
    }
    return history
  }

  private fun referencesFor(run: ActiveRun): List<String> {
    val ref = NekoSaveLimits.cap(run.inputRef.trim(), NekoSaveLimits.MAX_QUOTE_CHARS)
    if (ref.isEmpty()) return emptyList()
    // The visible reference is the only authorization source. A stale file excerpt can only be
    // sent while the visible reference still names that same file.
    val attachment = NekoFileImport.attachmentForReference(ref, run.inputAttachment)
      ?: return listOf(ref)
    val name = NekoFileImport.boundedFileName(attachment.name)
    val text = NekoFileImport.boundedCitation(attachment.text)
    return listOf(NekoSaveLimits.cap("${NekoFileImport.fileReference(name)}：$text", 240))
  }

  private companion object {
    fun CatPersona.toChatCat(): ChatCat = when (this) {
      CatPersona.WHITE -> ChatCat.WHITE
      CatPersona.BLACK -> ChatCat.BLACK
    }

    fun defaultTimeText(): String =
      SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.CHINA).format(Date())
  }
}
