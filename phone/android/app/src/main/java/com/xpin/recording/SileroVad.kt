package com.xpin.recording

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.Closeable
import java.nio.FloatBuffer
import java.nio.LongBuffer

/**
 * Silero VAD v5 through ONNX Runtime: one 32 ms window of 16 kHz mono PCM16 in, "is someone
 * talking" out. The model is fed 576 samples per step — the 64 samples of context from the
 * previous window followed by the new 512 — and keeps a 2×128 state tensor, so windows must be
 * fed in order and [reset] must be called when the stream restarts (the VAD gate does that).
 *
 * Model: `assets/silero_vad.onnx` from snakers4/silero-vad, MIT licensed.
 */
class SileroVad(
  modelBytes: ByteArray,
  private val threshold: Float = DEFAULT_THRESHOLD,
  private val sampleRateHz: Long = 16_000L,
) : SpeechDetector, Closeable {

  private val env: OrtEnvironment = OrtEnvironment.getEnvironment()
  private val session: OrtSession = env.createSession(modelBytes, OrtSession.SessionOptions())
  private var state: FloatArray = FloatArray(STATE_SIZE)
  private var context: ShortArray = ShortArray(CONTEXT_SAMPLES)

  override fun reset() {
    state = FloatArray(STATE_SIZE)
    context = ShortArray(CONTEXT_SAMPLES)
  }

  override fun isSpeech(pcm: ShortArray, count: Int): Boolean {
    require(count == WINDOW_SAMPLES) { "silero expects $WINDOW_SAMPLES samples, got $count" }
    return probability(pcm) >= threshold
  }

  /** Speech probability of one window, 0..1. Voices near the phone score above 0.5. */
  fun probability(pcm: ShortArray): Float {
    require(pcm.size >= WINDOW_SAMPLES) { "silero expects $WINDOW_SAMPLES samples" }
    // 64 context samples carried over from the previous window, then this window.
    val input = FloatArray(MODEL_SAMPLES)
    for (i in 0 until CONTEXT_SAMPLES) input[i] = context[i] / 32_768f
    for (i in 0 until WINDOW_SAMPLES) input[CONTEXT_SAMPLES + i] = pcm[i] / 32_768f
    val tensors = listOf(
      OnnxTensor.createTensor(
        env,
        FloatBuffer.wrap(input),
        longArrayOf(1, MODEL_SAMPLES.toLong()),
      ),
      OnnxTensor.createTensor(
        env,
        FloatBuffer.wrap(state),
        longArrayOf(2, 1, STATE_PER_BATCH.toLong()),
      ),
      OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(sampleRateHz)), longArrayOf()),
    )
    return try {
      val feeds = HashMap<String, OnnxTensor>()
      feeds[INPUT] = tensors[0]
      feeds[STATE] = tensors[1]
      feeds[SAMPLE_RATE] = tensors[2]
      session.run(feeds).use { result ->
        val score = result.get(OUTPUT).get().let { tensor ->
          (tensor as OnnxTensor).floatBuffer.get(0)
        }
        val nextState = result.get(STATE_OUT).orElse(null) as? OnnxTensor
        if (nextState != null) {
          val buffer = nextState.floatBuffer
          buffer.get(state, 0, minOf(buffer.remaining(), state.size))
        }
        context = pcm.copyOfRange(WINDOW_SAMPLES - CONTEXT_SAMPLES, WINDOW_SAMPLES)
        score
      }
    } finally {
      tensors.forEach { it.close() }
    }
  }

  override fun close() {
    session.close()
  }

  companion object {
    const val WINDOW_SAMPLES = 512

    const val DEFAULT_THRESHOLD = 0.5f

    private const val CONTEXT_SAMPLES = 64
    private const val MODEL_SAMPLES = WINDOW_SAMPLES + CONTEXT_SAMPLES
    private const val STATE_PER_BATCH = 128
    private const val STATE_SIZE = 2 * STATE_PER_BATCH
    private const val INPUT = "input"
    private const val STATE = "state"
    private const val SAMPLE_RATE = "sr"
    private const val OUTPUT = "output"
    private const val STATE_OUT = "stateN"
  }
}
