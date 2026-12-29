package com.xpin.recording

import android.media.MediaPlayer
import android.util.Log
import java.io.File

enum class AudioPlaybackState(val wire: String) {
  PLAYING("playing"),
  STOPPED("stopped"),
  ERROR("error"),
}

/**
 * Plays the local slice [AudioSliceClient] downloaded. MediaPlayer never talks to the computer
 * itself, so the `Range` and `Authorization` headers are only ever computed in one place.
 */
class AudioPlayer(private val listener: (AudioPlaybackState) -> Unit) {
  private var player: MediaPlayer? = null

  fun play(file: File) {
    stopInternal(notify = false)
    val media = MediaPlayer()
    player = media
    try {
      media.setDataSource(file.absolutePath)
      media.setOnPreparedListener { prepared ->
        if (player === prepared) {
          prepared.start()
          listener(AudioPlaybackState.PLAYING)
        }
      }
      media.setOnCompletionListener { completed ->
        if (player === completed) stopInternal(notify = true)
      }
      media.setOnErrorListener { _, what, extra ->
        Log.w(TAG, "audio playback failed what=$what extra=$extra")
        if (player === media) stopInternal(notify = false)
        listener(AudioPlaybackState.ERROR)
        true
      }
      media.prepareAsync()
    } catch (e: Exception) {
      Log.w(TAG, "audio prepare failed", e)
      release(media)
      player = null
      listener(AudioPlaybackState.ERROR)
    }
  }

  fun stop() {
    stopInternal(notify = true)
  }

  private fun stopInternal(notify: Boolean) {
    val media = player ?: return
    player = null
    release(media)
    if (notify) listener(AudioPlaybackState.STOPPED)
  }

  private fun release(media: MediaPlayer) {
    try {
      media.reset()
      media.release()
    } catch (e: Exception) {
      Log.w(TAG, "audio release failed", e)
    }
  }

  private companion object {
    const val TAG = "XpinAudio"
  }
}
