package com.xpin.recording

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * Runs the real Silero model through ONNX Runtime on the JVM. The speech fixture is a 2 second
 * 16 kHz mono clip synthesised with macOS `say` (TTS, not a person), and the model itself is
 * `assets/silero_vad.onnx` (MIT), so the app ships the same bytes these tests exercise.
 */
class SileroVadTest {
  private lateinit var vad: SileroVad

  private fun modelBytes(): ByteArray {
    val candidates = listOf(
      File("src/main/assets/silero_vad.onnx"),
      File("app/src/main/assets/silero_vad.onnx"),
    )
    val file = candidates.firstOrNull { it.isFile }
      ?: error("assets/silero_vad.onnx missing; run phone/scripts/fetch-vad-model.sh")
    return file.readBytes()
  }

  @Before
  fun setUp() {
    vad = SileroVad(modelBytes())
  }

  @After
  fun tearDown() {
    vad.close()
  }

  private fun silence(): ShortArray = ShortArray(SileroVad.WINDOW_SAMPLES)

  /** PCM16 samples of the speech fixture, 44 byte canonical WAV header skipped. */
  private fun speechSamples(): ShortArray {
    val stream = javaClass.getResourceAsStream("/vad-speech-2s.wav")
      ?: error("test resource vad-speech-2s.wav missing")
    val bytes = stream.use { it.readBytes() }
    val pcm = bytes.copyOfRange(WAV_HEADER_BYTES, bytes.size)
    val samples = ShortArray(pcm.size / 2)
    for (i in samples.indices) {
      val low = pcm[2 * i].toInt()
      val high = pcm[2 * i + 1].toInt()
      samples[i] = ((high shl 8) or (low and 0xFF)).toShort()
    }
    return samples
  }

  @Test
  fun `digital silence stays below the speech threshold`() {
    var max = 0f
    repeat(30) {
      val p = vad.probability(silence())
      max = maxOf(max, p)
      assertFalse("silence scored $p", vad.isSpeech(silence(), SileroVad.WINDOW_SAMPLES))
    }
    assertTrue("silence max $max", max < 0.15f)
  }

  @Test
  fun `a recorded voice scores above the threshold`() {
    val samples = speechSamples()
    val windows = samples.size / SileroVad.WINDOW_SAMPLES
    var loud = 0
    var max = 0f
    for (w in 0 until windows) {
      val window = samples.copyOfRange(w * SileroVad.WINDOW_SAMPLES, (w + 1) * SileroVad.WINDOW_SAMPLES)
      val p = vad.probability(window)
      max = maxOf(max, p)
      if (p >= SileroVad.DEFAULT_THRESHOLD) loud += 1
    }
    assertTrue("speech max $max", max > 0.9f)
    assertTrue("only $loud of $windows windows counted as speech", loud * 3 > windows)
  }

  @Test
  fun `model state carries across windows and reset clears it`() {
    val samples = speechSamples()
    val first = samples.copyOfRange(0, SileroVad.WINDOW_SAMPLES)
    val ten = samples.copyOfRange(10 * SileroVad.WINDOW_SAMPLES, 11 * SileroVad.WINDOW_SAMPLES)

    vad.reset()
    val coldFirst = vad.probability(first)
    vad.probability(first)
    val warmTen = vad.probability(ten)

    vad.reset()
    assertEquals(coldFirst, vad.probability(first), 0.0001f)
    assertTrue("warm state must differ from the cold one", warmTen != coldFirst)
  }

  @Test
  fun `a silero gate opens a segment on speech and none on silence`() {
    val gate = VadGate(VadConfig(), SileroVad(modelBytes()))
    val outputs = mutableListOf<VadOutput>()

    repeat(60) { gate.onPcm(ByteArray(VadConfig().frameBytes), 0, VadConfig().frameBytes) { out -> outputs += out } }
    assertTrue("silence opened a segment: $outputs", outputs.isEmpty())

    val pcm = speechSamples()
    var offset = 0
    while (offset + SileroVad.WINDOW_SAMPLES <= pcm.size) {
      val window = pcm.copyOfRange(offset, offset + SileroVad.WINDOW_SAMPLES)
      val bytes = ByteArray(SileroVad.WINDOW_SAMPLES * 2)
      for (i in window.indices) {
        bytes[2 * i] = (window[i].toInt() and 0xFF).toByte()
        bytes[2 * i + 1] = ((window[i].toInt() shr 8) and 0xFF).toByte()
      }
      gate.onPcm(bytes, 0, bytes.size) { out -> outputs += out }
      offset += SileroVad.WINDOW_SAMPLES
    }

    assertTrue("speech did not open a segment: $outputs", outputs.any { it is VadOutput.Open })
  }

  private companion object {
    const val WAV_HEADER_BYTES = 44
  }
}
