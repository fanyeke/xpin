package com.xpin.recording

import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream

enum class AudioSliceOutcome {
  OK,

  /** 401: the token is stale, the inbox has to ask for a re-pair. */
  UNAUTHORIZED,

  /** 404: the computer does not have that segment's audio. */
  MISSING,

  /** 410: retention deleted the original audio on purpose; the text stays readable. */
  PURGED,

  /** Network error, 5xx or any other refusal. */
  FAILED,

  /** No computer address configured. */
  NOT_CONFIGURED,
}

/**
 * Downloads the evidence slice of `GET /v1/audio/{segmentId}` into a local file, sending the byte
 * `Range` of the evidence window plus the pairing token. The computer answers a `Range` request
 * with the bare PCM of that window (`206`), so the slice gets the 44 byte RIFF header of the
 * segment format before it is handed to the MediaPlayer; a computer that ignores the range and
 * sends the whole WAV keeps its own header.
 */
class AudioSliceClient(
  private val serverUrlProvider: () -> String,
  private val tokenProvider: () -> String,
  private val httpClient: OkHttpClient = OkHttpClient(),
) {
  fun fetch(
    segmentId: String,
    offsetMs: Long,
    durationMs: Long,
    dest: File,
    onCall: (Call) -> Unit = {},
  ): AudioSliceOutcome {
    val base = ServerUrl.normalize(serverUrlProvider())
    if (base.isEmpty()) return AudioSliceOutcome.NOT_CONFIGURED
    val baseUrl = base.toHttpUrlOrNull() ?: return AudioSliceOutcome.NOT_CONFIGURED
    val url = baseUrl.newBuilder()
      .addPathSegment("v1")
      .addPathSegment("audio")
      .addPathSegment(segmentId)
      .build()

    val request = Request.Builder()
      .url(url)
      .header("Authorization", "Bearer ${tokenProvider()}")
      .header("Range", AudioRange.header(offsetMs, durationMs))
      .header("Accept", "audio/wav")
      .get()
      .build()

    val call = httpClient.newCall(request)
    return try {
      onCall(call)
      call.execute().use { response ->
        when {
          response.isSuccessful -> writeSlice(response, dest)
          response.code == 401 -> AudioSliceOutcome.UNAUTHORIZED
          response.code == 404 -> AudioSliceOutcome.MISSING
          response.code == 410 -> AudioSliceOutcome.PURGED
          else -> AudioSliceOutcome.FAILED
        }
      }
    } catch (e: IOException) {
      dest.delete()
      AudioSliceOutcome.FAILED
    }
  }

  /** Writes the response body to [dest] as a playable WAV; an empty body leaves no file. */
  private fun writeSlice(response: Response, dest: File): AudioSliceOutcome {
    val body = response.body ?: return AudioSliceOutcome.FAILED
    dest.parentFile?.mkdirs()
    var copied = 0L
    body.byteStream().use { raw ->
      val input = BufferedInputStream(raw)
      val head = ByteArray(RIFF_MAGIC.length)
      val headLength = readUpTo(input, head)
      val alreadyWav = headLength == RIFF_MAGIC.length && String(head, Charsets.US_ASCII) == RIFF_MAGIC
      if (alreadyWav) {
        FileOutputStream(dest).use { out ->
          out.write(head, 0, headLength)
          copied += headLength
          copied += input.copyTo(out)
        }
      } else {
        WavWriter(dest).use { writer ->
          if (headLength > 0) {
            writer.write(head, 0, headLength)
            copied += headLength
          }
          val buffer = ByteArray(COPY_BUFFER_BYTES)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            if (read > 0) {
              writer.write(buffer, 0, read)
              copied += read
            }
          }
        }
      }
    }
    if (copied == 0L) {
      dest.delete()
      return AudioSliceOutcome.FAILED
    }
    return AudioSliceOutcome.OK
  }

  /** Reads up to `target.size` bytes; a shorter count means the body ended early. */
  private fun readUpTo(input: InputStream, target: ByteArray): Int {
    var filled = 0
    while (filled < target.size) {
      val read = input.read(target, filled, target.size - filled)
      if (read < 0) break
      filled += read
    }
    return filled
  }

  private companion object {
    const val RIFF_MAGIC = "RIFF"
    const val COPY_BUFFER_BYTES = 16 * 1024
  }
}
