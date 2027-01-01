package com.xpin.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatHistoryTest {
  @Test
  fun `history is append only and snapshots do not expose mutable state`() {
    val history = ChatHistory()
    history.appendUser("周末去看展")
    history.appendAssistant(ChatCat.WHITE, "好呀")

    val first = history.snapshot()
    assertEquals(2, first.size)
    history.appendUser("刚才说周末去哪")
    assertEquals(2, first.size)
    assertEquals(3, history.snapshot().size)
    assertEquals(listOf("周末去看展", "好呀", "刚才说周末去哪"), history.snapshot().map { it.content })
  }

  @Test
  fun `assistant history requires a cat and user history does not carry one`() {
    val assistant = ChatMessage.assistant(ChatCat.BLACK, "记下了")
    assertEquals(ChatCat.BLACK, assistant.cat)
    assertEquals(ChatRole.ASSISTANT, assistant.role)

    val user = ChatMessage.user("你好")
    assertEquals(null, user.cat)
    assertEquals(ChatRole.USER, user.role)
  }

  @Test
  fun `shared persona prefix mentions both cats and stays free of per-turn state`() {
    val prefix = ChatPrompt.SHARED_PERSONA_PREFIX
    assertTrue(prefix.contains("黑猫"))
    assertTrue(prefix.contains("白猫"))
    assertFalse(prefix.contains("当前角色"))
  }
}
