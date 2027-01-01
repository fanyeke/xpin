package com.xpin.recording

import android.media.AudioAttributes
import android.media.MediaPlayer
import android.util.Log
import java.io.File

/**
 * Production [PlaybackEngine] over the platform `MediaPlayer`. MediaPlayer never talks to the
 * computer itself, so the `Range` and `Authorization` headers are only ever computed in
 * [AudioSliceClient]. All calls and callbacks stay on the main thread.
 */
class MediaPlayerEngine : PlaybackEngine {
  private var media: MediaPlayer? = null

  override fun load(
    file: File,
    onPrepared: () -> Unit,
    onCompletion: () -> Unit,
    onError: (String?) -> Unit,
    keepSource: Boolean,
  ) {
    release()
    val player = MediaPlayer()
    media = player
    try {
      player.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build(),
      )
      // MediaPlayer duplicates the open descriptor. Evidence slices are unlinked immediately,
      // including on load failure, so replay never leaves old computer audio on disk; local
      // recordings pass keepSource and stay on disk for repeat playback.
      file.inputStream().use { player.setDataSource(it.fd) }
      player.setOnPreparedListener { if (media === player) onPrepared() }
      player.setOnCompletionListener { if (media === player) onCompletion() }
      player.setOnErrorListener { _, what, extra ->
        Log.w(TAG, "audio playback failed what=$what extra=$extra")
        if (media === player) onError(null)
        true
      }
      player.prepareAsync()
    } catch (e: Exception) {
      Log.w(TAG, "audio prepare failed", e)
      release()
      onError(e.message)
    } finally {
      if (!keepSource) file.delete()
    }
  }

  override fun play() {
    media?.start()
  }

  override fun pause() {
    val player = media ?: return
    if (player.isPlaying) player.pause()
  }

  override fun seekTo(positionMs: Long) {
    media?.seekTo(positionMs.coerceAtLeast(0L).toInt())
  }

  override fun positionMs(): Long = try {
    media?.currentPosition?.toLong() ?: 0L
  } catch (e: IllegalStateException) {
    0L
  }

  override fun durationMs(): Long = try {
    media?.duration?.toLong() ?: 0L
  } catch (e: IllegalStateException) {
    0L
  }

  override fun release() {
    val player = media
    media = null
    if (player == null) return
    try {
      player.reset()
      player.release()
    } catch (e: Exception) {
      Log.w(TAG, "audio release failed", e)
    }
  }

  private companion object {
    const val TAG = "XpinAudio"
  }
}

/** Main-thread wrapper the React Native module drives for evidence playback. */
class AudioPlayer(listener: (PlaybackSnapshot) -> Unit) {
  private val controller = PlaybackController(MediaPlayerEngine(), listener)

  fun beginRequest(segmentId: String, offsetMs: Long, durationMs: Long): PlaybackRequest =
    controller.beginRequest(segmentId, offsetMs, durationMs)

  fun isCurrent(requestId: Long): Boolean = controller.isCurrent(requestId)

  fun startLoaded(request: PlaybackRequest, file: File, keepSource: Boolean = false): Boolean =
    controller.startLoaded(request, file, keepSource)

  fun abortRequest(requestId: Long): Boolean = controller.abortRequest(requestId)

  fun pause(): Boolean = controller.pause()

  fun resume(): Boolean = controller.resume()

  fun seek(ms: Long): Boolean = controller.seek(ms)

  fun stop(): Boolean = controller.stop()

  fun tick(): PlaybackSnapshot? = controller.tick()
}
