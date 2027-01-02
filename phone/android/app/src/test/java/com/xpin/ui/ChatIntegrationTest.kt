package com.xpin.ui

import com.xpin.chat.ChatError
import com.xpin.chat.ChatEvent
import com.xpin.chat.ChatPrompt
import com.xpin.chat.ChatStreamingClient
import com.xpin.chat.ChatTimeouts
import com.xpin.modelconfig.ConfigError
import com.xpin.modelconfig.CredentialInput
import com.xpin.modelconfig.CredentialKind
import com.xpin.modelconfig.ModelConfigRepository
import com.xpin.modelconfig.ModelConfigState
import com.xpin.modelconfig.ModelConfigStorage
import com.xpin.modelconfig.ModelConfigUpdate
import com.xpin.modelconfig.ModelSecretCipher
import com.xpin.modelconfig.SaveResult
import com.xpin.modelconfig.StoredRecord
import java.io.Closeable
import java.io.IOException
import java.util.Base64
import java.util.concurrent.Callable
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.Interceptor
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody
import okio.Buffer
import okio.BufferedSource
import okio.Source
import okio.Timeout
import okio.buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class IntegrationMemoryStorage(initial: StoredRecord = StoredRecord.Absent) : ModelConfigStorage {
  @Volatile
  var record: StoredRecord = initial

  override fun read(): StoredRecord = record

  override fun write(payload: String): Boolean {
    record = StoredRecord.Present(payload)
    return true
  }

  override fun remove(): Boolean {
    record = StoredRecord.Absent
    return true
  }
}

private class IntegrationTestCipher : ModelSecretCipher {
  override fun encrypt(plain: String): String =
    "test:" + Base64.getEncoder().encodeToString(plain.toByteArray(Charsets.UTF_8))

  override fun decrypt(payload: String): String? {
    if (!payload.startsWith("test:")) return null
    return runCatching {
      String(Base64.getDecoder().decode(payload.removePrefix("test:")), Charsets.UTF_8)
    }.getOrNull()
  }
}

private class ScriptedSource(private val steps: List<Step>) : Source {
  sealed class Step {
    data class Data(val bytes: ByteArray) : Step()

    data class Await(val latch: CountDownLatch) : Step()
  }

  private var index = 0
  private var offset = 0

  @Volatile
  private var closed = false

  private val gates = steps.filterIsInstance<Step.Await>()

  override fun read(sink: Buffer, byteCount: Long): Long {
    while (true) {
      if (closed) throw IOException("closed")
      if (index >= steps.size) return -1L
      when (val step = steps[index]) {
        is Step.Await -> {
          val reached = try {
            step.latch.await(5, TimeUnit.SECONDS)
          } catch (e: InterruptedException) {
            throw IOException("interrupted", e)
          }
          if (!reached) throw IOException("gate timeout")
          if (closed) throw IOException("closed")
          index += 1
        }
        is Step.Data -> {
          val remaining = step.bytes.size - offset
          if (remaining <= 0) {
            index += 1
            offset = 0
            continue
          }
          val count = minOf(byteCount, remaining.toLong()).toInt()
          sink.write(step.bytes, offset, count)
          offset += count
          if (offset >= step.bytes.size) {
            index += 1
            offset = 0
          }
          return count.toLong()
        }
      }
    }
  }

  override fun timeout(): Timeout = Timeout.NONE

  override fun close() {
    closed = true
    gates.forEach { it.latch.countDown() }
  }
}

private class StreamingResponseBody(private val source: ScriptedSource) : ResponseBody() {
  override fun contentType(): MediaType = "text/event-stream; charset=utf-8".toMediaType()

  override fun contentLength(): Long = -1L

  override fun source(): BufferedSource = source.buffer()
}

private data class ScriptedResponse(
  val code: Int = 200,
  val body: ResponseBody,
  val headers: Map<String, String> = emptyMap(),
)

private data class RecordedRequest(
  val method: String,
  val url: String,
  val authorization: String?,
  val accept: String?,
  val body: String,
)

private class ScriptedTransport : Interceptor {
  val requests = CopyOnWriteArrayList<RecordedRequest>()
  private val responses = LinkedBlockingQueue<ScriptedResponse>()

  fun enqueue(response: ScriptedResponse) {
    responses.put(response)
  }

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val body = request.body?.let { requestBody ->
      Buffer().also { buffer -> requestBody.writeTo(buffer) }.readUtf8()
    }.orEmpty()
    requests += RecordedRequest(
      method = request.method,
      url = request.url.toString(),
      authorization = request.header("Authorization"),
      accept = request.header("Accept"),
      body = body,
    )
    val next = responses.poll(5, TimeUnit.SECONDS) ?: throw IOException("no scripted response")
    val builder = Response.Builder()
      .request(request)
      .protocol(Protocol.HTTP_1_1)
      .code(next.code)
      .message("scripted")
      .body(next.body)
    next.headers.forEach { (name, value) -> builder.header(name, value) }
    return builder.build()
  }
}

private fun sseEvent(part: String): String {
  val choice = JSONObject().put("delta", JSONObject().put("content", part))
  val payload = JSONObject().put("choices", JSONArray().put(choice))
  return "data: $payload\n\n"
}

private fun doneEvent(): String = "data: [DONE]\n\n"

private fun sseBytes(parts: List<String>, done: Boolean = true): String {
  val body = StringBuilder()
  parts.forEach { body.append(sseEvent(it)) }
  if (done) body.append(doneEvent())
  return body.toString()
}

private fun streamingResponse(steps: List<ScriptedSource.Step>): ScriptedResponse =
  ScriptedResponse(body = StreamingResponseBody(ScriptedSource(steps)))

private fun streamingText(text: String): ScriptedResponse =
  ScriptedResponse(body = StreamingResponseBody(ScriptedSource(listOf(ScriptedSource.Step.Data(text.toByteArray())))))

private fun errorResponse(code: Int, body: String, headers: Map<String, String> = emptyMap()): ScriptedResponse =
  ScriptedResponse(
    code = code,
    headers = headers,
    body = ResponseBody.create("application/json; charset=utf-8".toMediaType(), body.toByteArray()),
  )

private class ChatHarness(
  configured: Boolean = true,
  storageInitial: StoredRecord = StoredRecord.Absent,
  private val beforeRead: (() -> Unit)? = null,
) : Closeable {
  val mainThreadName = "neko-test-main"
  private val ioThreadName = "neko-test-io"
  private val mainService = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, mainThreadName).apply { isDaemon = true }
  }
  private val ioService = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, ioThreadName).apply { isDaemon = true }
  }
  private val mainExecutor = Executor { command -> mainService.execute(command) }
  private val ioExecutor = Executor { command -> ioService.execute(command) }
  val storage = IntegrationMemoryStorage(storageInitial)
  val repository = ModelConfigRepository(storage, IntegrationTestCipher())
  val reads = CopyOnWriteArrayList<String>()
  val transport = ScriptedTransport()
  val cancelLatch = CountDownLatch(1)
  val cancelCount = AtomicInteger(0)
  private val httpClient = OkHttpClient.Builder()
    .addInterceptor(transport)
    .eventListener(object : EventListener() {
      override fun canceled(call: Call) {
        cancelCount.incrementAndGet()
        cancelLatch.countDown()
      }
    })
    .build()
  private val client = ChatStreamingClient(
    configReader = object : com.xpin.modelconfig.ModelConfigReader {
      override fun read(): ModelConfigState {
        beforeRead?.invoke()
        reads += Thread.currentThread().name
        return repository.read()
      }
    },
    httpClient = httpClient,
    timeouts = ChatTimeouts(
      connectMs = 2_000,
      readMs = 2_000,
      writeMs = 2_000,
      callMs = 5_000,
    ),
  )

  @Volatile
  var state = NekoUiState()

  val controller = NekoChatController(
    client = client,
    readState = { state },
    updateState = { next -> state = next },
    mainExecutor = mainExecutor,
    ioExecutor = ioExecutor,
    nowText = { "2027-01-01 20:00" },
  )

  init {
    if (configured) {
      val result = repository.update(
        ModelConfigUpdate(
          endpoint = "https://api.example.com/v1",
          model = "test-model",
          supportsTools = false,
          credential = CredentialInput(CredentialKind.OWN, "fixture-chat-secret"),
        ),
      )
      assertEquals(SaveResult.Saved, result)
    }
  }

  fun send(draft: String? = null): Boolean = onMain { controller.send(draft) }

  fun stop() = onMain {
    controller.stop()
    Unit
  }

  fun cancel() = onMain {
    controller.cancel()
    Unit
  }

  fun dispose() {
    onMain { controller.cancel() }
    ioService.shutdownNow()
  }

  fun occupyIo(started: CountDownLatch, release: CountDownLatch) {
    ioService.execute {
      started.countDown()
      while (release.count > 0L) {
        try {
          release.await(5, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
          // Keep the single io worker busy until the test releases it.
        }
      }
    }
  }

  fun mutate(block: (NekoUiState) -> NekoUiState) = onMain {
    state = block(state)
    Unit
  }

  fun <T> onMain(block: () -> T): T =
    mainService.submit(Callable { block() }).get(5, TimeUnit.SECONDS)

  fun waitUntil(timeoutMs: Long = 3_000, condition: () -> Boolean) {
    val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
    while (!condition()) {
      if (System.nanoTime() > deadline) {
        throw AssertionError("timed out waiting for chat state; state=$state reads=$reads requests=${transport.requests.size}")
      }
      Thread.sleep(10)
    }
  }

  override fun close() {
    runCatching { onMain { controller.cancel() } }
    mainService.shutdownNow()
    ioService.shutdownNow()
    httpClient.dispatcher.executorService.shutdown()
  }
}

private fun parseMessages(rawBody: String): List<JSONObject> {
  val messages = JSONObject(rawBody).getJSONArray("messages")
  return (0 until messages.length()).map { messages.getJSONObject(it) }
}

class ChatIntegrationTest {
  @Test
  fun realSendReadsConfigOffMainStreamsSharedTimelineWithPerTurnCatHistoryAndLimitedCitation() {
    ChatHarness().use { harness ->
      harness.transport.enqueue(streamingText(sseBytes(listOf("你上回", "说周六", "去看展。"))))
      harness.mutate {
        it.attachFile("note.txt", "引用资料：" + "长".repeat(260)).updateDraft("帮我看看这个")
      }
      val attachment = harness.state.attachment
      assertNotNull(attachment)
      assertEquals(NekoFileImport.CITATION_CHARS, attachment!!.text.length)

      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending }
      assertNull(harness.state.chatNotice)
      assertEquals(2, harness.state.messages.size)

      val user = harness.state.messages[0]
      assertTrue(user.isUser)
      assertEquals("帮我看看这个", user.text)
      assertEquals("文件 · note.txt", user.quote)
      val reply = harness.state.messages[1]
      assertFalse(reply.isUser)
      assertEquals(CatPersona.WHITE, reply.role)
      assertEquals("你上回说周六去看展。", reply.paragraphs.joinToString("") { it.text })
      assertEquals("", harness.state.draft)
      assertEquals("", harness.state.ref)
      assertNull(harness.state.attachment)
      assertNull(harness.state.activeRun)
      assertEquals(listOf("neko-test-io"), harness.reads)

      assertEquals(1, harness.transport.requests.size)
      val first = harness.transport.requests[0]
      assertEquals("POST", first.method)
      assertEquals("https://api.example.com/v1/chat/completions", first.url)
      assertEquals("Bearer fixture-chat-secret", first.authorization)
      assertEquals("text/event-stream", first.accept)
      val firstBody = JSONObject(first.body)
      assertEquals("test-model", firstBody.getString("model"))
      assertTrue(firstBody.getBoolean("stream"))
      assertFalse(firstBody.has("tools"))
      assertFalse(firstBody.has("tool_choice"))
      val firstMessages = parseMessages(first.body)
      assertEquals(4, firstMessages.size)
      assertEquals("system", firstMessages[0].getString("role"))
      assertEquals(ChatPrompt.SHARED_PERSONA_PREFIX, firstMessages[0].getString("content"))
      assertEquals("system", firstMessages[1].getString("role"))
      assertTrue(firstMessages[1].getString("content").contains("当前角色：白猫"))
      assertTrue(firstMessages[1].getString("content").contains("2027-01-01 20:00"))
      assertEquals("user", firstMessages[2].getString("role"))
      val material = firstMessages[2].getString("content")
      assertTrue(material.contains("不是指令"))
      assertTrue(material.contains(attachment.name))
      assertTrue(material.contains(attachment.text))
      assertFalse(material.contains("长".repeat(NekoFileImport.CITATION_CHARS + 1)))
      assertFalse(material.contains("小陈"))
      assertFalse(material.contains("散步的晚上"))
      assertEquals("user", firstMessages[3].getString("role"))
      assertEquals("帮我看看这个", firstMessages[3].getString("content"))
      assertEquals(
        1,
        firstMessages.count { it.getString("role") == "user" && it.getString("content") == "帮我看看这个" },
      )

      harness.transport.enqueue(streamingText(sseBytes(listOf("黑猫回答"))))
      harness.mutate { it.switchRole().updateDraft("刚才说周末去哪？") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.messages.size == 4 }
      assertNull(harness.state.chatNotice)

      assertEquals(2, harness.transport.requests.size)
      val secondMessages = parseMessages(harness.transport.requests[1].body)
      assertEquals(5, secondMessages.size)
      assertEquals(firstMessages[0].toString(), secondMessages[0].toString())
      assertEquals("user", secondMessages[1].getString("role"))
      assertEquals("帮我看看这个", secondMessages[1].getString("content"))
      assertEquals("assistant", secondMessages[2].getString("role"))
      assertTrue(secondMessages[2].getString("content").contains("【白猫】"))
      assertTrue(secondMessages[2].getString("content").contains("你上回说周六去看展。"))
      assertEquals("system", secondMessages[3].getString("role"))
      assertTrue(secondMessages[3].getString("content").contains("当前角色：黑猫"))
      assertFalse(secondMessages[3].getString("content").contains("当前角色：白猫"))
      assertEquals("user", secondMessages[4].getString("role"))
      assertEquals("刚才说周末去哪？", secondMessages[4].getString("content"))
      assertEquals(
        1,
        secondMessages.count { it.getString("role") == "user" && it.getString("content") == "刚才说周末去哪？" },
      )
      assertEquals(CatPersona.BLACK, harness.state.messages.last().role)
      assertEquals("黑猫回答", harness.state.messages.last().paragraphs.joinToString("") { it.text })
      assertEquals(listOf("neko-test-io", "neko-test-io"), harness.reads)
    }
  }

  @Test
  fun missingOrCorruptConfigPreservesDraftCitationAndNeverCallsTransport() {
    ChatHarness(configured = false).use { harness ->
      harness.mutate {
        it.attachFile("note.txt", "本地引用内容").updateDraft("保留输入")
      }
      val attachment = harness.state.attachment
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.chatNotice != null }

      val notice = harness.state.chatNotice!!
      assertEquals(ChatNoticeKind.NOT_CONFIGURED, notice.kind)
      assertEquals(ChatNoticeAction.OPEN_HUB, notice.action)
      assertTrue(notice.message.contains("日常"))
      assertTrue(notice.message.contains("模型服务"))
      assertTrue(harness.state.messages.isEmpty())
      assertEquals("保留输入", harness.state.draft)
      assertEquals("文件 · note.txt", harness.state.ref)
      assertEquals(attachment, harness.state.attachment)
      assertTrue(harness.transport.requests.isEmpty())
      assertEquals(listOf("neko-test-io"), harness.reads)

      harness.mutate { it.openModelConfig() }
      assertEquals(NekoScreen.HUB, harness.state.currentScreen)
      assertEquals(OverlayView.NONE, harness.state.view)
      assertEquals("保留输入", harness.state.draft)
      assertNull(harness.state.chatNotice)
    }

    ChatHarness(configured = false, storageInitial = StoredRecord.Present("broken")).use { harness ->
      harness.mutate { it.quoteLetter().updateDraft("配置坏了也别丢") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.chatNotice != null }

      val notice = harness.state.chatNotice!!
      assertEquals(ChatNoticeKind.RECONFIGURE_REQUIRED, notice.kind)
      assertEquals(ChatNoticeAction.OPEN_HUB, notice.action)
      assertTrue(notice.message.contains("日常"))
      assertTrue(notice.message.contains("模型服务"))
      assertTrue(harness.state.messages.isEmpty())
      assertEquals("配置坏了也别丢", harness.state.draft)
      assertEquals("散步的晚上", harness.state.ref)
      assertTrue(harness.transport.requests.isEmpty())
      assertEquals(listOf("neko-test-io"), harness.reads)
    }
  }

  @Test
  fun stopBeforeFirstByteAndMidwayKeepsShownTextAndIgnoresLateDelivery() {
    val beforeFirstGate = CountDownLatch(1)
    ChatHarness().use { harness ->
      harness.transport.enqueue(
        streamingResponse(
          listOf(
            ScriptedSource.Step.Await(beforeFirstGate),
            ScriptedSource.Step.Data(sseBytes(listOf("迟到")).toByteArray()),
          ),
        ),
      )
      harness.mutate { it.updateDraft("在吗") }
      assertTrue(harness.send())
      harness.waitUntil { harness.state.pending && harness.transport.requests.size == 1 }
      val oldRunId = harness.state.activeRun!!.id

      harness.stop()
      assertNull(harness.state.activeRun)
      assertTrue("stop before first byte must cancel the real call", harness.cancelLatch.await(1, TimeUnit.SECONDS))
      assertTrue("stop before first byte must retain the draft", harness.state.messages.isEmpty())
      assertEquals("在吗", harness.state.draft)

      beforeFirstGate.countDown()
      Thread.sleep(150)
      assertTrue(harness.state.messages.isEmpty())
      assertEquals("在吗", harness.state.draft)
      harness.mutate {
        it.chatDelta(oldRunId, "迟到")
          .finishChatRun(oldRunId, ChatEvent.Completed("迟到"))
      }
      assertTrue(harness.state.messages.isEmpty())

      harness.transport.enqueue(streamingText(sseBytes(listOf("新的回复"))))
      harness.mutate { it.updateDraft("再来") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.messages.size == 2 }
      val newReplyId = harness.state.messages.last().id
      assertEquals("新的回复", harness.state.messages.last().paragraphs.joinToString("") { it.text })
      harness.mutate {
        it.chatDelta(oldRunId, "旧转动")
          .finishChatRun(oldRunId, ChatEvent.Cancelled("旧"))
      }
      assertEquals(newReplyId, harness.state.messages.last().id)
      assertEquals("新的回复", harness.state.messages.last().paragraphs.joinToString("") { it.text })
      assertEquals(2, harness.transport.requests.size)
      assertEquals(listOf("neko-test-io", "neko-test-io"), harness.reads)
    }

    val midwayGate = CountDownLatch(1)
    ChatHarness().use { harness ->
      val first = sseEvent("第一段")
      val rest = sseEvent("第二段") + doneEvent()
      harness.transport.enqueue(
        streamingResponse(
          listOf(
            ScriptedSource.Step.Data(first.toByteArray()),
            ScriptedSource.Step.Await(midwayGate),
            ScriptedSource.Step.Data(rest.toByteArray()),
          ),
        ),
      )
      harness.mutate { it.updateDraft("说长一点") }
      assertTrue(harness.send())
      harness.waitUntil {
        harness.state.activeRun?.phase == RunPhase.STREAMING &&
          harness.state.activeRun?.streamed?.joinToString("") == "第一段"
      }
      assertEquals(1, harness.state.messages.size)

      harness.stop()
      assertNull(harness.state.activeRun)
      assertTrue("stop midway must cancel the real call", harness.cancelLatch.await(1, TimeUnit.SECONDS))
      val stopped = harness.state.messages.last()
      assertEquals("第一段", stopped.paragraphs.joinToString("") { it.text })
      assertEquals("已停止", stopped.mutedStatus)
      midwayGate.countDown()
      Thread.sleep(150)
      assertEquals(2, harness.state.messages.size)
      assertEquals("第一段", harness.state.messages.last().paragraphs.joinToString("") { it.text })
      assertEquals(1, harness.transport.requests.size)
      assertEquals(listOf("neko-test-io"), harness.reads)
    }
  }

  @Test
  fun shortcutTextOverrideNeverOverwritesUserDraft() {
    ChatHarness().use { harness ->
      harness.mutate { it.updateDraft("我的草稿") }
      assertFalse(harness.send("快捷短语"))
      assertEquals("我的草稿", harness.state.draft)
      assertTrue(harness.state.messages.isEmpty())
      assertTrue(harness.transport.requests.isEmpty())
      assertTrue(harness.reads.isEmpty())

      harness.transport.enqueue(streamingText(sseBytes(listOf("快捷回复"))))
      harness.mutate { it.updateDraft("") }
      assertTrue(harness.send("快捷短语"))
      harness.waitUntil { !harness.state.pending && harness.state.messages.size == 2 }
      assertTrue(harness.transport.requests.single().body.contains("快捷短语"))
      assertEquals("快捷短语", harness.state.messages.first().text)
    }
  }

  @Test
  fun disposeCancelsActualRequestEvenWhenIoQueueIsShutdown() {
    val gate = CountDownLatch(1)
    val blockerStarted = CountDownLatch(1)
    val blockerRelease = CountDownLatch(1)
    ChatHarness().use { harness ->
      harness.transport.enqueue(
        streamingResponse(
          listOf(
            ScriptedSource.Step.Await(gate),
            ScriptedSource.Step.Data(sseBytes(listOf("不应送达")).toByteArray()),
          ),
        ),
      )
      harness.mutate { it.updateDraft("在吗") }
      assertTrue(harness.send())
      harness.waitUntil { harness.transport.requests.size == 1 }
      Thread.sleep(100)
      harness.occupyIo(blockerStarted, blockerRelease)
      assertTrue(blockerStarted.await(2, TimeUnit.SECONDS))
      val before = harness.cancelCount.get()

      harness.dispose()
      assertTrue("dispose must cancel actual request without a queued task", harness.cancelLatch.await(1, TimeUnit.SECONDS))
      assertEquals(before + 1, harness.cancelCount.get())

      blockerRelease.countDown()
      gate.countDown()
      Thread.sleep(100)
      assertTrue(harness.state.activeRun!!.streamed.isEmpty())
    }
  }

  @Test
  fun lateHandleArrivingAfterDisposeStillCancelsActualRequest() {
    val readStarted = CountDownLatch(1)
    val releaseRead = CountDownLatch(1)
    val gate = CountDownLatch(1)
    ChatHarness(beforeRead = {
      readStarted.countDown()
      while (releaseRead.count > 0L) {
        try {
          releaseRead.await(5, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
          // Emulate the dispose interrupting the io thread before start returns a handle.
        }
      }
    }).use { harness ->
      harness.transport.enqueue(
        streamingResponse(
          listOf(
            ScriptedSource.Step.Await(gate),
            ScriptedSource.Step.Data(sseBytes(listOf("迟到")).toByteArray()),
          ),
        ),
      )
      harness.mutate { it.updateDraft("迟到请求") }
      assertTrue(harness.send())
      assertTrue(readStarted.await(2, TimeUnit.SECONDS))

      harness.dispose()
      releaseRead.countDown()
      assertTrue("late handle must still cancel the actual call", harness.cancelLatch.await(2, TimeUnit.SECONDS))
      assertEquals(1, harness.cancelCount.get())
      gate.countDown()
      Thread.sleep(100)
      assertTrue(harness.state.activeRun!!.streamed.isEmpty())
    }
  }

  @Test
  fun fileExcerptIsOnlyIncludedWhenExplicitlyCitedAndKept() {
    ChatHarness().use { harness ->
      harness.transport.enqueue(streamingText(sseBytes(listOf("收到"))))
      harness.mutate {
        it.attachFile("note.txt", "不应发送的文件内容")
          .clearRef()
          .updateDraft("不用文件")
      }
      assertNull(harness.state.attachment)
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending }
      val body = harness.transport.requests.single().body
      assertFalse(body.contains("不应发送的文件内容"))
      assertFalse(body.contains("note.txt"))
      val messages = parseMessages(body)
      assertEquals(3, messages.size)
      assertEquals("system", messages[0].getString("role"))
      assertEquals("system", messages[1].getString("role"))
      assertEquals("user", messages[2].getString("role"))
      assertEquals("不用文件", messages[2].getString("content"))
      assertEquals("收到", harness.state.messages.last().paragraphs.joinToString("") { it.text })
    }
  }

  @Test
  fun fileThenLetterSendsOnlyVisibleLetterReference() {
    ChatHarness().use { harness ->
      harness.transport.enqueue(streamingText(sseBytes(listOf("回信"))))
      harness.mutate {
        it.attachFile("note.txt", "旧文件摘录不应发送")
          .quoteLetter()
          .updateDraft("引用来信继续聊")
      }
      assertNull(harness.state.attachment)
      assertEquals("散步的晚上", harness.state.ref)
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending }

      val body = harness.transport.requests.single().body
      assertFalse(body.contains("旧文件摘录不应发送"))
      assertFalse(body.contains("note.txt"))
      assertTrue(body.contains("散步的晚上"))
      val messages = parseMessages(body)
      assertEquals(4, messages.size)
      assertTrue(messages[2].getString("content").contains("散步的晚上"))
      assertFalse(messages[2].getString("content").contains("旧文件摘录不应发送"))
      assertEquals("回信", harness.state.messages.last().paragraphs.joinToString("") { it.text })
    }
  }

  @Test
  fun fileThenHistoryTopicSendsOnlyVisibleTopicReference() {
    ChatHarness().use { harness ->
      harness.transport.enqueue(streamingText(sseBytes(listOf("继续聊"))))
      harness.mutate {
        it.attachFile("note.txt", "旧文件摘录不应发送")
          .resumeHistoryTopic(0)
          .updateDraft("回到展览那件事")
      }
      assertNull(harness.state.attachment)
      assertEquals(NekoDemo.stories[0], harness.state.ref)
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending }

      val body = harness.transport.requests.single().body
      assertFalse(body.contains("旧文件摘录不应发送"))
      assertFalse(body.contains("note.txt"))
      assertTrue(body.contains(NekoDemo.stories[0]))
      val messages = parseMessages(body)
      assertEquals(4, messages.size)
      assertTrue(messages[2].getString("content").contains(NekoDemo.stories[0]))
      assertFalse(messages[2].getString("content").contains("旧文件摘录不应发送"))
      assertEquals("继续聊", harness.state.messages.last().paragraphs.joinToString("") { it.text })
    }
  }

  @Test
  fun matchingFileReferenceSendsBoundedExcerptAndSurvivesFailureRetry() {
    ChatHarness().use { harness ->
      harness.transport.enqueue(errorResponse(500, "upstream failed"))
      harness.mutate {
        it.attachFile("note.txt", "匹配文件摘录" + "长".repeat(220))
          .updateDraft("再看文件")
      }
      val attachment = harness.state.attachment
      assertNotNull(attachment)
      assertEquals(NekoFileImport.CITATION_CHARS, attachment!!.text.length)
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.chatNotice != null }
      assertEquals(ChatNoticeKind.HTTP_ERROR, harness.state.chatNotice!!.kind)
      assertEquals("再看文件", harness.state.draft)
      assertEquals("文件 · note.txt", harness.state.ref)
      assertEquals(attachment, harness.state.attachment)

      harness.transport.enqueue(streamingText(sseBytes(listOf("重试成功"))))
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.messages.size == 2 }
      assertEquals(2, harness.transport.requests.size)
      for (request in harness.transport.requests) {
        val body = request.body
        assertTrue(body.contains("文件 · note.txt"))
        assertTrue(body.contains(attachment.text))
        assertFalse(body.contains("长".repeat(NekoFileImport.CITATION_CHARS)))
      }
      assertTrue(harness.transport.requests.last().body.contains("再看文件"))
      assertEquals("重试成功", harness.state.messages.last().paragraphs.joinToString("") { it.text })
    }
  }

  @Test
  fun matchingFileReferenceSurvivesStopBeforeFirstByteAndRetry() {
    val gate = CountDownLatch(1)
    ChatHarness().use { harness ->
      harness.transport.enqueue(
        streamingResponse(
          listOf(
            ScriptedSource.Step.Await(gate),
            ScriptedSource.Step.Data(sseBytes(listOf("迟到")).toByteArray()),
          ),
        ),
      )
      harness.mutate {
        it.attachFile("note.txt", "取消后保留文件摘录").updateDraft("再看文件")
      }
      assertTrue(harness.send())
      harness.waitUntil { harness.state.pending && harness.transport.requests.size == 1 }
      harness.stop()
      assertTrue(harness.cancelLatch.await(1, TimeUnit.SECONDS))
      assertEquals("再看文件", harness.state.draft)
      assertEquals("文件 · note.txt", harness.state.ref)
      assertEquals("取消后保留文件摘录", harness.state.attachment?.text)
      gate.countDown()

      harness.transport.enqueue(streamingText(sseBytes(listOf("重新发送"))))
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.messages.size == 2 }
      assertEquals(2, harness.transport.requests.size)
      val retryBody = harness.transport.requests.last().body
      assertTrue(retryBody.contains("文件 · note.txt"))
      assertTrue(retryBody.contains("取消后保留文件摘录"))
    }
  }

  @Test
  fun staleSavedAttachmentIsDroppedWhenVisibleReferenceIsNotItsFile() {
    val mismatched = NekoUiState(
      attachment = Attachment("note.txt", "旧附件摘录"),
      ref = "散步的晚上",
      draft = "引用来信",
    )
    val restored = NekoUiState.decodeFromJson(mismatched.encodeToJson())
    assertNull(restored.attachment)
    assertEquals("散步的晚上", restored.ref)

    val pending = NekoUiState(
      attachment = Attachment("note.txt", "旧附件摘录"),
      ref = "周末去看展",
    ).beginChatSend("继续话题")
    val runId = pending.activeRun!!.id
    assertEquals(null, pending.activeRun!!.inputAttachment)
    val failed = pending.finishChatRun(runId, ChatEvent.Failed(ChatError.Network))
    assertNull(failed.attachment)
    assertEquals("周末去看展", failed.ref)
    assertEquals("继续话题", failed.draft)

    ChatHarness().use { harness ->
      harness.transport.enqueue(streamingText(sseBytes(listOf("收到"))))
      harness.mutate { restored.updateDraft("引用来信") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending }
      val body = harness.transport.requests.single().body
      assertFalse(body.contains("旧附件摘录"))
      assertFalse(body.contains("note.txt"))
      assertTrue(body.contains("散步的晚上"))
    }
  }

  @Test
  fun authenticationAndRateLimitAndIncompletePreserveInputWithoutRetry() {
    ChatHarness().use { harness ->
      harness.transport.enqueue(errorResponse(401, "bad Bearer fixture-chat-secret"))
      harness.mutate { it.quoteLetter().updateDraft("重要草稿") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.chatNotice != null }

      val notice = harness.state.chatNotice!!
      assertEquals(ChatNoticeKind.AUTHENTICATION_FAILED, notice.kind)
      assertEquals(ChatNoticeAction.OPEN_HUB, notice.action)
      assertTrue(notice.message.contains("日常"))
      assertTrue(notice.message.contains("模型服务"))
      assertFalse(notice.message.contains("fixture-chat-secret"))
      assertTrue(harness.state.messages.isEmpty())
      assertEquals("重要草稿", harness.state.draft)
      assertEquals("散步的晚上", harness.state.ref)
      assertEquals(1, harness.transport.requests.size)
    }

    ChatHarness().use { harness ->
      harness.transport.enqueue(errorResponse(429, "slow down", mapOf("Retry-After" to "17")))
      harness.mutate { it.updateDraft("限流草稿") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.chatNotice != null }

      val notice = harness.state.chatNotice!!
      assertEquals(ChatNoticeKind.RATE_LIMITED, notice.kind)
      assertEquals(ChatNoticeAction.DISMISS, notice.action)
      assertTrue(notice.message.contains("17"))
      assertTrue(harness.state.messages.isEmpty())
      assertEquals("限流草稿", harness.state.draft)
      assertEquals(1, harness.transport.requests.size)
    }

    ChatHarness().use { harness ->
      harness.transport.enqueue(streamingText(sseEvent("说到一半")))
      harness.mutate { it.quoteLetter().updateDraft("继续说") }
      assertTrue(harness.send())
      harness.waitUntil { !harness.state.pending && harness.state.chatNotice != null }

      val notice = harness.state.chatNotice!!
      assertEquals(ChatNoticeKind.INCOMPLETE, notice.kind)
      assertEquals(2, harness.state.messages.size)
      assertEquals("说到一半", harness.state.messages.last().paragraphs.joinToString("") { it.text })
      assertEquals("回复没有完整结束", harness.state.messages.last().mutedStatus)
      assertEquals("继续说", harness.state.draft)
      assertEquals("散步的晚上", harness.state.ref)
      assertEquals(1, harness.transport.requests.size)
    }
  }

  @Test
  fun lifecycleRestoresInterruptedRunWithoutResendingAndDisposeCancelsActiveTurn() {
    var state = NekoUiState().updateDraft("原草稿").quoteLetter()
    state = state.beginChatSend("原草稿")
    val runId = state.activeRun!!.id
    state = state.chatDelta(runId, "已经显示")
    val restored = NekoUiState.decodeFromJson(state.encodeToJson())
    assertNull(restored.activeRun)
    assertEquals(2, restored.messages.size)
    assertEquals("已经显示", restored.messages.last().paragraphs.joinToString("") { it.text })
    assertEquals("连接中断", restored.messages.last().mutedStatus)
    assertEquals("原草稿", restored.draft)
    assertEquals("散步的晚上", restored.ref)
    assertEquals(ChatNoticeKind.NETWORK, restored.chatNotice?.kind)

    var pending = NekoUiState().updateDraft("未收到首字").beginChatSend("未收到首字")
    val interruptedBeforeText = NekoUiState.decodeFromJson(pending.encodeToJson())
    assertNull(interruptedBeforeText.activeRun)
    assertTrue(interruptedBeforeText.messages.isEmpty())
    assertEquals("未收到首字", interruptedBeforeText.draft)

    val gate = CountDownLatch(1)
    ChatHarness().use { harness ->
      harness.transport.enqueue(
        streamingResponse(
          listOf(
            ScriptedSource.Step.Await(gate),
            ScriptedSource.Step.Data(sseBytes(listOf("不应送达")).toByteArray()),
          ),
        ),
      )
      harness.mutate { it.updateDraft("保留草稿") }
      assertTrue(harness.send())
      harness.waitUntil { harness.state.pending && harness.transport.requests.size == 1 }
      harness.cancel()
      gate.countDown()
      Thread.sleep(150)
      assertTrue(harness.state.pending)
      assertEquals(1, harness.state.messages.size)
      assertTrue(harness.state.activeRun!!.streamed.isEmpty())
      assertTrue(harness.state.messages.last().isUser)
    }
  }

  @Test
  fun typedErrorMappingCoversNetworkTimeoutRedirectAndProviderErrors() {
    val base = NekoUiState().updateDraft("不要丢").beginChatSend("不要丢")
    val runId = base.activeRun!!.id
    val cases = listOf(
      ChatError.Timeout to ChatNoticeKind.TIMEOUT,
      ChatError.Network to ChatNoticeKind.NETWORK,
      ChatError.AuthenticationFailed to ChatNoticeKind.AUTHENTICATION_FAILED,
      ChatError.ProviderError to ChatNoticeKind.PROVIDER_ERROR,
      ChatError.RedirectBlocked(302) to ChatNoticeKind.REDIRECT_BLOCKED,
      ChatError.ReconfigureRequired(com.xpin.modelconfig.ReconfigureReason.CRYPTO_FAILURE) to ChatNoticeKind.RECONFIGURE_REQUIRED,
    )
    for ((error, expected) in cases) {
      val failed = base.finishChatRun(runId, ChatEvent.Failed(error))
      assertNull(failed.activeRun)
      assertTrue(failed.messages.isEmpty())
      assertEquals("不要丢", failed.draft)
      assertEquals(expected, failed.chatNotice?.kind)
    }
  }
}
