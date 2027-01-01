package com.xpin.recording

/** Output of [VadGate] for one pushed PCM chunk. */
sealed interface VadOutput {
  /** Speech started: write [preRoll] (up to `preRollMs`) as the head of a new segment. */
  data class Open(val preRoll: ByteArray) : VadOutput

  /** Audio that belongs to the open segment. */
  data class Append(val pcm: ByteArray) : VadOutput

  /** The segment ended; [discard] means it was shorter than `minSegmentMs`. */
  data class Close(val discard: Boolean) : VadOutput
}

/**
 * Pure VAD gating state machine. It turns a continuous PCM16 stream into segments: while nobody
 * talks the audio stays in a ring buffer; speech opens a segment whose head is that pre-roll;
 * silence longer than `silenceCloseMs` ends the segment and drops the trailing silence.
 *
 * While a segment is open, short pauses stay buffered and are flushed into the segment when speech
 * resumes; a pause that reaches `silenceCloseMs` ends the segment instead, so a segment never ends
 * with trimmed silence. Segments shorter than `minSegmentMs` are reported as [VadOutput.Close] with
 * `discard = true`.
 */
class VadGate(
  val config: VadConfig,
  private val detector: SpeechDetector,
  enabled: Boolean = config.enabled,
  private val onSpeakingChanged: (Boolean) -> Unit = {},
) {
  /** True while the detector currently hears speech (held for [VadConfig.speechReleaseMs]). */
  @Volatile
  var speaking: Boolean = false
    private set
  private var quietMs: Int = 0
  var enabled: Boolean = enabled
    set(value) {
      if (field == value) return
      field = value
      reset()
    }

  private val ring = ByteArray(config.preRollBytes)
  private var ringSize = 0
  private var ringHead = 0

  private val window = ByteArray(config.frameBytes)
  private var windowFill = 0
  private val samples = ShortArray(config.frameBytes / 2)

  private val pendingSilence = ByteArray(config.silenceCloseBytes)
  private var pendingSilenceBytes = 0

  private var segmentOpen = false
  private var segmentBytes = 0L

  private val minSegmentBytes: Long = config.minSegmentMs * config.bytesPerMs

  /** Drops buffered audio and any open segment; the caller closes its own file. */
  fun reset() {
    detector.reset()
    ringSize = 0
    ringHead = 0
    windowFill = 0
    pendingSilenceBytes = 0
    segmentOpen = false
    segmentBytes = 0L
    quietMs = 0
    setSpeaking(false)
  }

  private fun updateSpeaking(speech: Boolean) {
    if (speech) {
      quietMs = 0
      setSpeaking(true)
      return
    }
    if (!speaking) return
    quietMs += config.frameMs
    if (quietMs >= config.speechReleaseMs) setSpeaking(false)
  }

  private fun setSpeaking(value: Boolean) {
    if (speaking == value) return
    speaking = value
    onSpeakingChanged(value)
  }

  fun onPcm(bytes: ByteArray, offset: Int, length: Int, emit: (VadOutput) -> Unit) {
    if (length <= 0) return
    // The preference controls storage only. Voice indication also runs in continuous mode.
    if (!enabled) emit(VadOutput.Append(bytes.copyOfRange(offset, offset + length)))
    var position = offset
    var remaining = length
    while (remaining > 0) {
      val take = minOf(remaining, config.frameBytes - windowFill)
      System.arraycopy(bytes, position, window, windowFill, take)
      windowFill += take
      position += take
      remaining -= take
      if (windowFill == config.frameBytes) {
        windowFill = 0
        processWindow(emit)
      }
    }
  }

  private fun processWindow(emit: (VadOutput) -> Unit) {
    val speech = isSpeechWindow()
    updateSpeaking(speech)
    if (!enabled) return
    if (!segmentOpen) {
      if (!speech) {
        pushRing(window)
        return
      }
      val preRoll = snapshotRing()
      emit(VadOutput.Open(preRoll))
      ringSize = 0
      ringHead = 0
      segmentOpen = true
      // The pre-roll is written as the head of the segment, so it counts toward its duration.
      segmentBytes = preRoll.size.toLong()
      emit(VadOutput.Append(window.copyOf()))
      segmentBytes += window.size
      return
    }
    if (speech) {
      if (pendingSilenceBytes > 0) {
        emit(VadOutput.Append(pendingSilence.copyOfRange(0, pendingSilenceBytes)))
        segmentBytes += pendingSilenceBytes
        pendingSilenceBytes = 0
      }
      emit(VadOutput.Append(window.copyOf()))
      segmentBytes += window.size
      return
    }
    if (pendingSilenceBytes + window.size >= config.silenceCloseBytes) {
      emit(VadOutput.Close(discard = segmentBytes < minSegmentBytes))
      segmentOpen = false
      segmentBytes = 0L
      pendingSilenceBytes = 0
      ringSize = 0
      ringHead = 0
      return
    }
    System.arraycopy(window, 0, pendingSilence, pendingSilenceBytes, window.size)
    pendingSilenceBytes += window.size
  }

  private fun isSpeechWindow(): Boolean {
    val count = samples.size
    for (i in 0 until count) {
      val low = window[2 * i].toInt()
      val high = window[2 * i + 1].toInt()
      samples[i] = ((high shl 8) or (low and 0xFF)).toShort()
    }
    return detector.isSpeech(samples, count)
  }

  private fun pushRing(chunk: ByteArray) {
    val capacity = ring.size
    if (capacity == 0) return
    val usable = if (chunk.size >= capacity) {
      chunk.copyInto(ring, 0, chunk.size - capacity, chunk.size)
      ringHead = 0
      ringSize = capacity
      return
    } else {
      chunk
    }
    for (byte in usable) {
      ring[ringHead] = byte
      ringHead = (ringHead + 1) % capacity
      if (ringSize < capacity) ringSize += 1
    }
  }

  private fun snapshotRing(): ByteArray {
    val capacity = ring.size
    if (ringSize == 0 || capacity == 0) return ByteArray(0)
    val result = ByteArray(ringSize)
    val start = (ringHead - ringSize + capacity) % capacity
    for (i in 0 until ringSize) {
      result[i] = ring[(start + i) % capacity]
    }
    return result
  }
}
