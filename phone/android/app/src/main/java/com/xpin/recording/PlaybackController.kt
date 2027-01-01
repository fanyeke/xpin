package com.xpin.recording

import java.io.File

/** States reported to the evidence player UI. */
enum class PlaybackState(val wire: String) {
  IDLE("idle"),
  PLAYING("playing"),
  PAUSED("paused"),
  STOPPED("stopped"),
  ERROR("error"),
}

/** One evidence window request; [requestId] is the identity used to reject stale events. */
data class PlaybackRequest(
  val requestId: Long,
  val segmentId: String,
  val offsetMs: Long,
  val durationMs: Long,
)

/** Snapshot of one playback request, with window-relative [positionMs] and [durationMs]. */
data class PlaybackSnapshot(
  val state: PlaybackState,
  val requestId: Long? = null,
  val segmentId: String = "",
  val positionMs: Long = 0L,
  val durationMs: Long = 0L,
  val message: String = "",
)

/** Platform playback seam; production wraps `MediaPlayer`, JVM tests use a fake. */
interface PlaybackEngine {
  fun load(
    file: File,
    onPrepared: () -> Unit,
    onCompletion: () -> Unit,
    onError: (String?) -> Unit,
    keepSource: Boolean = false,
  )

  fun play()

  fun pause()

  fun seekTo(positionMs: Long)

  fun positionMs(): Long

  fun durationMs(): Long

  fun release()
}

/**
 * Pure playback state machine. It owns request identity and cancellation ordering, pause/resume,
 * window-relative seek and position snapshots. Events from a superseded request are ignored, so
 * switching sources quickly can never let an older download or completion take over the engine.
 */
class PlaybackController(
  private val engine: PlaybackEngine,
  private val listener: (PlaybackSnapshot) -> Unit = {},
) {
  private var nextRequestId = 0L
  private var active: PlaybackRequest? = null
  private var state: PlaybackState = PlaybackState.IDLE
  private var loaded = false
  private var durationMs = 0L
  private var positionMs = 0L
  private var message = ""

  /** Starts a new logical request, cancelling whatever played or loaded before it. */
  fun beginRequest(segmentId: String, offsetMs: Long, windowDurationMs: Long): PlaybackRequest {
    engine.release()
    loaded = false
    durationMs = 0L
    positionMs = 0L
    message = ""
    state = PlaybackState.IDLE
    val request = PlaybackRequest(++nextRequestId, segmentId, offsetMs, windowDurationMs)
    active = request
    return request
  }

  fun isCurrent(requestId: Long): Boolean = active?.requestId == requestId

  /**
   * Loads [file] for [request]; a stale request is ignored and its file removed unless
   * [keepSource] is set (local recordings survive playback and cancellation).
   */
  fun startLoaded(request: PlaybackRequest, file: File, keepSource: Boolean = false): Boolean {
    if (!isCurrent(request.requestId)) {
      if (!keepSource) file.delete()
      return false
    }
    loaded = false
    durationMs = 0L
    positionMs = 0L
    message = ""
    val id = request.requestId
    return try {
      engine.load(
        file,
        onPrepared = { if (isCurrent(id)) handlePrepared(id) },
        onCompletion = { if (isCurrent(id)) handleCompletion(id) },
        onError = { text -> if (isCurrent(id)) handleError(text) },
        keepSource = keepSource,
      )
      state != PlaybackState.ERROR
    } catch (e: Exception) {
      handleError(e.message)
      false
    }
  }

  /** Invalidates a request whose download failed or was cancelled, without emitting a state. */
  fun abortRequest(requestId: Long): Boolean {
    if (!isCurrent(requestId)) return false
    engine.release()
    active = null
    loaded = false
    state = PlaybackState.IDLE
    positionMs = 0L
    durationMs = 0L
    message = ""
    return true
  }

  fun pause(): Boolean {
    if (state != PlaybackState.PLAYING || !loaded) return false
    return try {
      engine.pause()
      positionMs = readPosition()
      state = PlaybackState.PAUSED
      publish()
      true
    } catch (e: Exception) {
      false
    }
  }

  fun resume(): Boolean {
    if (state != PlaybackState.PAUSED || !loaded) return false
    return try {
      engine.play()
      message = ""
      state = PlaybackState.PLAYING
      publish()
      true
    } catch (e: Exception) {
      handleError(e.message)
      false
    }
  }

  /** Seeks within the loaded evidence window, keeping playing/paused state unchanged. */
  fun seek(ms: Long): Boolean {
    if ((state != PlaybackState.PLAYING && state != PlaybackState.PAUSED) || !loaded) return false
    val target = ms.coerceIn(0L, maxOf(0L, durationMs))
    return try {
      engine.seekTo(target)
      positionMs = target
      publish()
      true
    } catch (e: Exception) {
      false
    }
  }

  /**
   * Stops and invalidates the current request. Emits `stopped` only when there was something to
   * stop (loading, playing or paused); repeating stop or stopping after completion/error is quiet.
   */
  fun stop(): Boolean {
    val current = active
    val shouldEmit = current != null &&
      (state == PlaybackState.IDLE || state == PlaybackState.PLAYING || state == PlaybackState.PAUSED)
    if (state == PlaybackState.PLAYING || state == PlaybackState.PAUSED) {
      positionMs = readPosition()
    }
    engine.release()
    loaded = false
    active = null
    message = ""
    if (!shouldEmit) return false
    state = PlaybackState.STOPPED
    listener(
      PlaybackSnapshot(
        state = PlaybackState.STOPPED,
        requestId = current.requestId,
        segmentId = current.segmentId,
        positionMs = positionMs,
        durationMs = durationMs,
      ),
    )
    return true
  }

  /** Progress poll for the module's ticker; emits only while playing and only on a new position. */
  fun tick(): PlaybackSnapshot? {
    if (state != PlaybackState.PLAYING || !loaded) return null
    val next = readPosition()
    if (next == positionMs) return null
    positionMs = next
    return publish()
  }

  fun snapshot(): PlaybackSnapshot {
    val current = active
    return PlaybackSnapshot(
      state = state,
      requestId = current?.requestId,
      segmentId = current?.segmentId.orEmpty(),
      positionMs = positionMs,
      durationMs = durationMs,
      message = message,
    )
  }

  private fun handlePrepared(id: Long) {
    if (!isCurrent(id)) return
    loaded = true
    durationMs = maxOf(0L, engine.durationMs())
    positionMs = 0L
    message = ""
    try {
      engine.play()
    } catch (e: Exception) {
      handleError(e.message)
      return
    }
    state = PlaybackState.PLAYING
    publish()
  }

  private fun handleCompletion(id: Long) {
    if (!isCurrent(id) || !loaded) return
    loaded = false
    positionMs = durationMs
    engine.release()
    state = PlaybackState.STOPPED
    message = ""
    publish()
  }

  private fun handleError(detail: String?) {
    loaded = false
    engine.release()
    state = PlaybackState.ERROR
    message = ERROR_MESSAGE
    publish()
  }

  private fun readPosition(): Long {
    val raw = try {
      engine.positionMs()
    } catch (e: Exception) {
      positionMs
    }
    return if (durationMs > 0L) raw.coerceIn(0L, durationMs) else maxOf(0L, raw)
  }

  private fun publish(): PlaybackSnapshot {
    val snapshot = snapshot()
    listener(snapshot)
    return snapshot
  }

  companion object {
    const val ERROR_MESSAGE = "这段音频播不出来"
  }
}
