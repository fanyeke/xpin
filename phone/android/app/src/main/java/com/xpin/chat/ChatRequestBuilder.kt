package com.xpin.chat

import com.xpin.modelconfig.HttpsEndpoint
import com.xpin.modelconfig.ModelConfig
import org.json.JSONArray
import org.json.JSONObject

/** Builds compatible Chat Completions requests without tool calls or framework dependencies. */
object ChatRequestBuilder {
  fun completionsUrl(endpoint: HttpsEndpoint): String =
    endpoint.url.trimEnd('/') + "/chat/completions"

  fun buildBody(
    config: ModelConfig,
    history: List<ChatMessage>,
    turn: ChatTurn,
  ): String {
    val messages = JSONArray()
    messages.put(
      JSONObject()
        .put("role", "system")
        .put("content", ChatPrompt.SHARED_PERSONA_PREFIX),
    )
    for (message in history) {
      messages.put(
        JSONObject()
          .put("role", message.role.wireName)
          .put("content", wireContent(message)),
      )
    }
    messages.put(
      JSONObject()
        .put("role", "system")
        .put("content", turnPrompt(turn)),
    )
    return JSONObject()
      .put("model", config.model.id)
      .put("stream", true)
      .put("messages", messages)
      .toString()
  }

  private fun wireContent(message: ChatMessage): String =
    if (message.role == ChatRole.ASSISTANT && message.cat != null) {
      "【${message.cat.displayName}】${message.content}"
    } else {
      message.content
    }

  private fun turnPrompt(turn: ChatTurn): String {
    val lines = ArrayList<String>()
    lines += "当前角色：${turn.cat.displayName}（${turn.cat.focus}）。本轮由${turn.cat.displayName}主导回复。"
    turn.currentTime?.trim()?.takeIf { it.isNotEmpty() }?.let { lines += "当前时间：$it" }
    val memories = turn.memories.map { it.trim() }.filter { it.isNotEmpty() }
    if (memories.isNotEmpty()) {
      lines += "相关记忆：\n" + memories.joinToString("\n") { "- $it" }
    }
    val references = turn.references.map { it.trim() }.filter { it.isNotEmpty() }
    if (references.isNotEmpty()) {
      lines += "本轮引用：\n" + references.joinToString("\n") { "- $it" }
    }
    return lines.joinToString("\n")
  }
}
