package com.xpin.chat

import com.xpin.modelconfig.ModelConfigReader
import com.xpin.modelconfig.ModelConfigState
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

data class ChatTimeouts(
  val connectMs: Long = 10_000,
  val readMs: Long = 30_000,
  val writeMs: Long = 15_000,
  val callMs: Long = 120_000,
) {
  init {
    require(connectMs > 0 && readMs > 0 && writeMs > 0 && callMs > 0) {
      "all chat timeouts must be positive"
    }
  }
}

/**
 * Streams one compatible Chat Completions turn through the configured HTTPS endpoint.
 *
 * Redirects, SSL redirects and automatic connection retries are disabled. The credential comes
 * from [ModelConfig.credentialFor] for the configured service base URL and is only placed in the
 * Authorization header; no error event contains a header, exception message or response body.
 */
class ChatStreamingClient(
  private val configReader: ModelConfigReader,
  httpClient: OkHttpClient = OkHttpClient(),
  timeouts: ChatTimeouts = ChatTimeouts(),
  private val nowMs: () -> Long = System::currentTimeMillis,
) {
  private val client: OkHttpClient = httpClient.newBuilder()
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .connectTimeout(timeouts.connectMs, TimeUnit.MILLISECONDS)
    .readTimeout(timeouts.readMs, TimeUnit.MILLISECONDS)
    .writeTimeout(timeouts.writeMs, TimeUnit.MILLISECONDS)
    .callTimeout(timeouts.callMs, TimeUnit.MILLISECONDS)
    .build()

  fun start(
    history: ChatHistory,
    turn: ChatTurn,
    listener: ChatEventListener,
  ): ChatStreamHandle = start(history.snapshot(), turn, listener)

  fun start(
    history: List<ChatMessage>,
    turn: ChatTurn,
    listener: ChatEventListener,
  ): ChatStreamHandle {
    val config = when (val state = configReader.read()) {
      is ModelConfigState.NotConfigured -> {
        listener.onEvent(ChatEvent.Failed(ChatError.NotConfigured))
        return NoopHandle
      }
      is ModelConfigState.ReconfigureRequired -> {
        listener.onEvent(ChatEvent.Failed(ChatError.ReconfigureRequired(state.reason)))
        return NoopHandle
      }
      is ModelConfigState.Ready -> state.config
    }

    val url = ChatRequestBuilder.completionsUrl(config.endpoint)
    // The credential is bound to the full configured service base URL. Only the fixed
    // completions path is appended afterwards; no redirect or other origin can receive it.
    val credential = config.credentialFor(config.endpoint)
    if (credential == null) {
      listener.onEvent(ChatEvent.Failed(ChatError.CredentialUnavailable))
      return NoopHandle
    }

    val body = ChatRequestBuilder.buildBody(config, history, turn)
    val request = try {
      Request.Builder()
        .url(url)
        .header("Authorization", "Bearer $credential")
        .header("Accept", "text/event-stream")
        .post(body.toRequestBody(JSON_MEDIA_TYPE))
        .build()
    } catch (e: Exception) {
      listener.onEvent(ChatEvent.Failed(ChatError.ProtocolError))
      return NoopHandle
    }

    val call = client.newCall(request)
    val session = StreamSession(call, listener, nowMs)
    session.begin()
    return session
  }

  private class StreamSession(
    private val call: Call,
    private val listener: ChatEventListener,
    private val nowMs: () -> Long,
  ) : ChatStreamHandle {
    private val lock = Any()
    private val parser = ChatSseParser()
    private val text = StringBuilder()
    private val buffer = ByteArray(4_096)
    private var finishReason: String? = null
    private var terminated = false

    fun begin() {
      call.enqueue(
        object : Callback {
          override fun onFailure(call: Call, e: IOException) {
            deliverTerminal { ChatEvent.Failed(mapFailure(e), text.toString()) }
          }

          override fun onResponse(call: Call, response: Response) {
            handleResponse(response)
          }
        },
      )
    }

    override fun cancel() {
      var shouldCancel = false
      try {
        synchronized(lock) {
          if (terminated) return
          terminated = true
          shouldCancel = true
          listener.onEvent(ChatEvent.Cancelled(text.toString()))
        }
      } finally {
        if (shouldCancel) runCatching { call.cancel() }
      }
    }

    private fun handleResponse(response: Response) {
      if (!response.isSuccessful) {
        val error = mapHttpError(response)
        response.close()
        deliverTerminal { ChatEvent.Failed(error) }
        return
      }
      response.use { active ->
        val body = active.body
        if (body == null) {
          deliverTerminal { ChatEvent.Failed(ChatError.ProtocolError) }
          return
        }
        try {
          val input = body.byteStream()
          var done = false
          while (!done && !isTerminated()) {
            val count = input.read(buffer)
            if (count == -1) break
            if (count == 0) continue
            val payloads = parser.feed(buffer.copyOf(count))
            for (payload in payloads) {
              if (handlePayload(payload)) {
                done = true
                break
              }
            }
          }
          if (!done && !isTerminated()) {
            for (payload in parser.finish()) {
              if (handlePayload(payload)) {
                done = true
                break
              }
            }
          }
          if (!done && !isTerminated()) {
            deliverTerminal { ChatEvent.Incomplete(text.toString(), finishReason) }
          }
        } catch (e: IOException) {
          if (!isTerminated()) {
            deliverTerminal { ChatEvent.Failed(mapFailure(e), text.toString()) }
          }
        } catch (e: Exception) {
          if (!isTerminated()) {
            deliverTerminal { ChatEvent.Failed(ChatError.ProtocolError, text.toString()) }
          }
        }
      }
    }

    private fun handlePayload(payload: String): Boolean {
      if (payload.trim() == "[DONE]") {
        deliverTerminal { ChatEvent.Completed(text.toString(), finishReason) }
        return true
      }
      val json = try {
        JSONObject(payload)
      } catch (e: Exception) {
        deliverTerminal { ChatEvent.Failed(ChatError.ProtocolError, text.toString()) }
        return true
      }
      if (json.has("error") && !json.isNull("error")) {
        deliverTerminal { ChatEvent.Failed(ChatError.ProviderError, text.toString()) }
        return true
      }
      val choices = json.optJSONArray("choices") ?: return false
      if (choices.length() == 0) return false
      val choice = choices.optJSONObject(0) ?: return false
      val reason = choice.opt("finish_reason")
      if (reason is String && reason.isNotBlank()) finishReason = reason
      val delta = choice.optJSONObject("delta")
      val content = delta?.opt("content")
      if (content is String && content.isNotEmpty()) {
        synchronized(lock) {
          if (terminated) return false
          text.append(content)
          listener.onEvent(ChatEvent.Delta(content))
        }
      }
      return false
    }

    private fun isTerminated(): Boolean = synchronized(lock) { terminated }

    private fun deliverTerminal(build: () -> ChatEvent) {
      synchronized(lock) {
        if (terminated) return
        terminated = true
        listener.onEvent(build())
      }
    }

    private fun mapHttpError(response: Response): ChatError {
      val code = response.code
      return when {
        code in 300..399 -> ChatError.RedirectBlocked(code)
        code == 401 || code == 403 -> ChatError.AuthenticationFailed
        code == 429 -> ChatError.RateLimited(
          parseRetryAfter(response.header("Retry-After"), nowMs()),
        )
        else -> ChatError.HttpError(code)
      }
    }

    private fun parseRetryAfter(raw: String?, nowMs: Long): Long? {
      val value = raw?.trim().orEmpty()
      if (value.isEmpty()) return null
      val seconds = value.toLongOrNull()
      if (seconds != null) return seconds.takeIf { it >= 0 }

      val targetMs = parseHttpDate(value) ?: return null
      val remainingMs = targetMs - nowMs
      if (remainingMs <= 0L) return 0L
      val wholeSeconds = remainingMs / 1_000L
      return if (remainingMs % 1_000L == 0L) wholeSeconds else wholeSeconds + 1L
    }

    private fun parseHttpDate(value: String): Long? {
      for (pattern in HTTP_DATE_PATTERNS) {
        val format = SimpleDateFormat(pattern, Locale.US).apply {
          isLenient = false
          timeZone = TimeZone.getTimeZone("GMT")
        }
        val position = ParsePosition(0)
        val parsed = format.parse(value, position) ?: continue
        if (position.index == value.length) return parsed.time
      }
      return null
    }

    private fun mapFailure(error: IOException): ChatError = when (error) {
      is SocketTimeoutException -> ChatError.Timeout
      is InterruptedIOException -> ChatError.Timeout
      else -> ChatError.Network
    }
  }

  private object NoopHandle : ChatStreamHandle {
    override fun cancel() = Unit
  }

  private companion object {
    val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    val HTTP_DATE_PATTERNS = arrayOf(
      "EEE, dd MMM yyyy HH:mm:ss zzz",
      "EEEE, dd-MMM-yy HH:mm:ss zzz",
      "EEE MMM d HH:mm:ss yyyy",
      "EEE MMM dd HH:mm:ss yyyy",
    )
  }
}
