package com.xpin.chat

import java.io.ByteArrayOutputStream

/**
 * Incremental Server-Sent Events parser for Chat Completions streams.
 *
 * Incoming chunks are raw bytes and lines are split on the newline byte before UTF-8 decoding, so a
 * multi-byte character split across network reads is reassembled correctly. A trailing unterminated
 * line at EOF is dropped as truncated; complete data fields waiting for their blank line are
 * dispatched by [finish].
 */
class ChatSseParser {
  private val lineBytes = ByteArrayOutputStream()
  private val dataLines = StringBuilder()
  private var hasData = false
  private var firstLine = true

  fun feed(chunk: ByteArray): List<String> {
    val events = ArrayList<String>()
    for (byte in chunk) {
      if (byte == NEWLINE) {
        val line = String(lineBytes.toByteArray(), Charsets.UTF_8)
        lineBytes.reset()
        processLine(line, events)
      } else {
        lineBytes.write(byte.toInt())
      }
    }
    return events
  }

  fun finish(): List<String> {
    val events = ArrayList<String>()
    lineBytes.reset()
    dispatch(events)
    return events
  }

  private fun processLine(rawLine: String, events: MutableList<String>) {
    var line = rawLine.removeSuffix("\r")
    if (firstLine) {
      firstLine = false
      if (line.startsWith("\uFEFF")) line = line.removePrefix("\uFEFF")
    }
    if (line.isEmpty()) {
      dispatch(events)
      return
    }
    if (line.startsWith(":")) return

    val colon = line.indexOf(':')
    val field = if (colon < 0) line else line.substring(0, colon)
    var value = if (colon < 0) "" else line.substring(colon + 1)
    if (value.startsWith(" ")) value = value.substring(1)

    if (field == "data") {
      if (hasData) dataLines.append('\n')
      dataLines.append(value)
      hasData = true
    }
  }

  private fun dispatch(events: MutableList<String>) {
    if (!hasData) return
    events.add(dataLines.toString())
    dataLines.setLength(0)
    hasData = false
  }

  private companion object {
    const val NEWLINE: Byte = '\n'.code.toByte()
  }
}
