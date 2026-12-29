package com.xpin.recording

import android.content.Context
import android.util.Log

/** Builds the speech detector the recorder runs: Silero from assets, energy gate as fallback. */
object SpeechDetectors {
  private const val TAG = "XpinRecorder"
  const val MODEL_ASSET = "silero_vad.onnx"

  fun create(context: Context): SpeechDetector = try {
    val bytes = context.assets.open(MODEL_ASSET).use { it.readBytes() }
    SileroVad(bytes)
  } catch (e: Exception) {
    Log.w(TAG, "silero vad model unavailable, falling back to the energy gate", e)
    EnergySpeechDetector()
  }
}
