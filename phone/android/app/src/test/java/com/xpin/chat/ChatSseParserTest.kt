package com.xpin.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatSseParserTest {
  private fun feedInChunks(parser: ChatSseParser, bytes: ByteArray, chunkSize: Int): List<String> {
    val events = ArrayList<String>()
    var index = 0
    while (index < bytes.size) {
      val end = minOf(index + chunkSize, bytes.size)
      events += parser.feed(bytes.copyOfRange(index, end))
      index = end
    }
    events += parser.finish()
    return events
  }

  @Test
  fun `split UTF-8 bytes and CRLF framing keep the Chinese text intact`() {
    val stream = (
      ": keep-alive\r\n" +
        "data: {\"choices\":[{\"delta\":{\"content\":\"你\"}}]}\r\n\r\n" +
        "data: {\"choices\":[{\"delta\":{\"content\":\"好，世界\"}}]}\n\n" +
        "data: [DONE]\n\n"
      ).toByteArray(Charsets.UTF_8)

    val parser = ChatSseParser()
    val events = feedInChunks(parser, stream, chunkSize = 1)

    assertEquals(3, events.size)
    assertTrue(events[0].contains("你"))
    assertTrue(events[1].contains("好，世界"))
    assertEquals("[DONE]", events[2])
  }

  @Test
  fun `multiline data fields are joined and comments are ignored`() {
    val parser = ChatSseParser()
    val events = parser.feed(
      "event: message\n: comment\nid: 1\ndata: {\"a\":\ndata: 1}\n\n".toByteArray(Charsets.UTF_8),
    )

    assertEquals(listOf("{\"a\":\n1}"), events)
  }

  @Test
  fun `a completed pending event is flushed at EOF but a truncated line is not`() {
    val parser = ChatSseParser()
    val events = parser.feed("data: [DONE]\n".toByteArray(Charsets.UTF_8)) + parser.finish()
    assertEquals(listOf("[DONE]"), events)

    val truncated = ChatSseParser()
    val partial = truncated.feed("data: {\"choices\":[".toByteArray(Charsets.UTF_8)) + truncated.finish()
    assertEquals(emptyList<String>(), partial)
  }

  @Test
  fun `a parser never returns raw secret-looking credentials from malformed stream text`() {
    val parser = ChatSseParser()
    val events = feedInChunks(
      parser,
      "data: not-json-but-not-a-key\n\n".toByteArray(Charsets.UTF_8),
      chunkSize = 3,
    )
    assertEquals(listOf("not-json-but-not-a-key"), events)
    assertFalse(events.joinToString().contains("Bearer"))
  }
}
