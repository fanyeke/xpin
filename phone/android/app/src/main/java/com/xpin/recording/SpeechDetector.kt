package com.xpin.recording

import kotlin.math.log10
import kotlin.math.sqrt

/**
 * One VAD decision on a fixed window of mono PCM16 samples. Implementations may keep per-stream
 * state (the Silero model does) but must clear it in [reset], so [VadGate] stays the only state
 * machine.
 */
interface SpeechDetector {
  fun isSpeech(pcm: ShortArray, count: Int): Boolean

  /** Drops any per-stream state; called when the gate restarts or is switched on or off. */
  fun reset() {}
}

/**
 * Level gate used when no neural VAD model is installed: a window counts as speech when its RMS
 * level clears [thresholdDbfs]. Quiet rooms sit near -60 dBFS, a voice near the phone is -20 to
 * -35 dBFS, so -45 dBFS separates them without a model file.
 */
class EnergySpeechDetector(private val thresholdDbfs: Double = -45.0) : SpeechDetector {
  override fun isSpeech(pcm: ShortArray, count: Int): Boolean {
    if (count <= 0) return false
    var sumSquares = 0.0
    for (i in 0 until count) {
      val sample = pcm[i].toDouble()
      sumSquares += sample * sample
    }
    val rms = sqrt(sumSquares / count)
    if (rms <= 0.0) return false
    val dbfs = 20.0 * log10(rms / FULL_SCALE)
    return dbfs >= thresholdDbfs
  }

  private companion object {
    const val FULL_SCALE = 32_768.0
  }
}
