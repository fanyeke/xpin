package com.xpin.recording

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder

/**
 * [AudioSource] over the platform [AudioRecord]: 16 kHz mono PCM16 from the microphone, with the
 * v0.1.1 buffer sizing (twice the minimum buffer, never shorter than half a second of audio).
 */
class AudioRecordSource(
  private val sampleRateHz: Int,
  private val bytesPerSecond: Long,
  private val onSessionId: (Int?) -> Unit = {},
) : AudioSource {
  private var record: AudioRecord? = null

  override fun start() {
    val minBuffer = AudioRecord.getMinBufferSize(
      sampleRateHz,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    val bufferSize = maxOf(minBuffer * 2, bytesPerSecond.toInt() / 2)
    val created = AudioRecord(
      MediaRecorder.AudioSource.MIC,
      sampleRateHz,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      bufferSize,
    )
    if (created.state != AudioRecord.STATE_INITIALIZED) {
      val state = created.state
      created.release()
      throw IllegalStateException("AudioRecord not initialized: state=$state")
    }
    try {
      created.startRecording()
    } catch (e: Exception) {
      created.release()
      throw e
    }
    record = created
    onSessionId(created.audioSessionId)
  }

  override fun read(buffer: ByteArray): Int = record?.read(buffer, 0, buffer.size) ?: 0

  override fun stop() {
    try {
      record?.stop()
    } catch (e: IllegalStateException) {
      // Never started or already stopped.
    }
  }

  override fun release() {
    record?.release()
    record = null
    onSessionId(null)
  }
}
