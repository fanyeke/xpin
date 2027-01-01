package com.xpin.recording

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A 32 ms detector window of PCM16 mono 16 kHz: 512 samples = 1024 bytes. */
private const val FRAME_BYTES = 1_024
private const val BYTES_PER_MS = 32

private fun silenceFrame(): ByteArray = ByteArray(FRAME_BYTES)

/** Quiet but non-zero: every sample is -1 (~-90 dBFS), so a byte comparison can tell it apart. */
private fun hushFrame(): ByteArray =
  ByteArray(FRAME_BYTES) { i -> (if (i % 2 == 0) 0x01 else 0x00).toByte() }

/** Quiet silence marked with [index] in the sample amplitude (max -64 dBFS, still far below speech). */
private fun markedSilenceFrame(index: Int): ByteArray {
  val amplitude = (index + 1).toShort()
  val frame = ByteArray(FRAME_BYTES)
  for (i in 0 until FRAME_BYTES / 2) {
    val sample = if (i % 2 == 0) amplitude else (-amplitude).toShort()
    frame[2 * i] = (sample.toInt() and 0xFF).toByte()
    frame[2 * i + 1] = ((sample.toInt() shr 8) and 0xFF).toByte()
  }
  return frame
}

/** Square wave at amplitude 8000 (~-12 dBFS RMS); the energy detector counts it as speech. */
private fun voiceFrame(): ByteArray {
  val frame = ByteArray(FRAME_BYTES)
  for (i in 0 until FRAME_BYTES / 2) {
    val sample = if (i % 2 == 0) 8000 else -8000
    frame[2 * i] = (sample and 0xFF).toByte()
    frame[2 * i + 1] = ((sample shr 8) and 0xFF).toByte()
  }
  return frame
}

private class Recorder {
  val outputs = mutableListOf<VadOutput>()

  fun feedAll(gate: VadGate, frame: ByteArray, times: Int) {
    repeat(times) { gate.onPcm(frame, 0, frame.size) { outputs += it } }
  }
}

class EnergySpeechDetectorTest {
  private val detector = EnergySpeechDetector()

  @Test
  fun `digital silence is not speech`() {
    val pcm = ShortArray(512)
    assertFalse(detector.isSpeech(pcm, pcm.size))
  }

  @Test
  fun `a loud square wave counts as speech`() {
    val pcm = ShortArray(512) { if (it % 2 == 0) 8000.toShort() else (-8000).toShort() }
    assertTrue(detector.isSpeech(pcm, pcm.size))
  }

  @Test
  fun `a whisper-level background is below the gate`() {
    val pcm = ShortArray(512) { if (it % 2 == 0) 60.toShort() else (-60).toShort() }
    assertFalse(detector.isSpeech(pcm, pcm.size))
  }
}

class VadGateTest {
  private val config = VadConfig()

  /** 12 frames of silence = 384 ms, enough to fill the 300 ms pre-roll ring. */
  private val gate = VadGate(config, EnergySpeechDetector()).also { gate ->
    repeat(12) { gate.onPcm(silenceFrame(), 0, FRAME_BYTES) {} }
  }
  private val out = Recorder()

  private fun preRollBytes(): Int = config.preRollMs * BYTES_PER_MS

  @Test
  fun `detected speech opens a segment whose first bytes are the 300ms pre-roll`() {
    val fed = mutableListOf<Byte>()
    repeat(20) { index ->
      val frame = markedSilenceFrame(index)
      fed += frame.toList()
      gate.onPcm(frame, 0, frame.size) { out.outputs += it }
    }
    assertTrue("silence alone must not open a segment: ${out.outputs}", out.outputs.isEmpty())

    val voice = voiceFrame()
    gate.onPcm(voice, 0, voice.size) { out.outputs += it }

    assertEquals(2, out.outputs.size)
    val open = out.outputs[0] as VadOutput.Open
    assertArrayEquals(
      fed.subList(fed.size - preRollBytes(), fed.size).toByteArray(),
      open.preRoll,
    )
    assertArrayEquals(voice, (out.outputs[1] as VadOutput.Append).pcm)
  }

  @Test
  fun `pre-roll is exactly 300ms even when more silence was buffered`() {
    gate.onPcm(silenceFrame(), 0, FRAME_BYTES) {}
    repeat(30) { gate.onPcm(silenceFrame(), 0, FRAME_BYTES) {} }
    gate.onPcm(voiceFrame(), 0, FRAME_BYTES) { out.outputs += it }

    val open = out.outputs.first() as VadOutput.Open
    assertEquals(300 * BYTES_PER_MS, open.preRoll.size)
  }

  @Test
  fun `two seconds of silence close the segment`() {
    out.feedAll(gate, voiceFrame(), 30)
    val beforeClose = out.outputs.size

    // 62 frames = 1984 ms < 2000 ms: still open.
    out.feedAll(gate, silenceFrame(), 62)
    assertTrue(out.outputs.drop(beforeClose).none { it is VadOutput.Close })

    gate.onPcm(silenceFrame(), 0, FRAME_BYTES) { out.outputs += it } // 63 frames = 2016 ms
    val closes = out.outputs.filterIsInstance<VadOutput.Close>()
    assertEquals("expected exactly one Close after 2 s of silence", 1, closes.size)
    assertFalse(closes[0].discard)
  }

  @Test
  fun `a segment shorter than one second is discarded`() {
    // 5 voice frames = 160 ms + 300 ms pre-roll = 460 ms.
    out.feedAll(gate, voiceFrame(), 5)
    out.feedAll(gate, silenceFrame(), 63)
    val close = out.outputs.filterIsInstance<VadOutput.Close>().single()
    assertTrue(close.discard)
  }

  @Test
  fun `a segment over one second is kept`() {
    // 30 voice frames = 960 ms + 300 ms pre-roll = 1260 ms.
    out.feedAll(gate, voiceFrame(), 30)
    out.feedAll(gate, silenceFrame(), 63)
    val close = out.outputs.filterIsInstance<VadOutput.Close>().single()
    assertFalse(close.discard)
  }

  @Test
  fun `short pauses inside speech are flushed into the segment`() {
    out.feedAll(gate, voiceFrame(), 3)
    val hush = hushFrame()
    out.feedAll(gate, hush, 3)
    val beforeResume = out.outputs.size
    gate.onPcm(voiceFrame(), 0, FRAME_BYTES) { out.outputs += it }

    val appended = out.outputs.drop(beforeResume).filterIsInstance<VadOutput.Append>()
    assertArrayEquals(ByteArray(FRAME_BYTES * 3) { i -> hush[i % FRAME_BYTES] }, appended.first().pcm)
    assertEquals(2, appended.size)
  }

  @Test
  fun `trailing silence is trimmed out of the segment`() {
    out.feedAll(gate, voiceFrame(), 30)
    val bytesAfterVoice = out.outputs.filterIsInstance<VadOutput.Append>().sumOf { it.pcm.size }
    out.feedAll(gate, silenceFrame(), 70)
    val close = out.outputs.filterIsInstance<VadOutput.Close>().single()
    assertFalse(close.discard)
    val bytesAtClose = out.outputs.filterIsInstance<VadOutput.Append>().sumOf { it.pcm.size }
    assertEquals("silence must not be appended while waiting to close", bytesAfterVoice, bytesAtClose)
  }

  @Test
  fun `a disabled gate passes every frame straight through`() {
    val off = VadGate(config.copy(enabled = false), EnergySpeechDetector())
    val frames = listOf(voiceFrame(), silenceFrame(), silenceFrame())
    frames.forEach { off.onPcm(it, 0, it.size) { evt -> out.outputs += evt } }

    assertEquals(frames.size, out.outputs.size)
    frames.zip(out.outputs).forEach { (fed, evt) ->
      assertArrayEquals(fed, (evt as VadOutput.Append).pcm)
    }
    assertTrue(out.outputs.none { it is VadOutput.Close || it is VadOutput.Open })
  }

  @Test
  fun `enabled can be toggled at runtime and resets the gate`() {
    out.feedAll(gate, voiceFrame(), 10)
    gate.enabled = false
    gate.onPcm(silenceFrame(), 0, FRAME_BYTES) { out.outputs += it }
    gate.enabled = true
    val beforeReopen = out.outputs.size
    out.feedAll(gate, voiceFrame(), 3)

    assertTrue(out.outputs.drop(beforeReopen).first() is VadOutput.Open)
    out.feedAll(gate, silenceFrame(), 63)
    val close = out.outputs.filterIsInstance<VadOutput.Close>().single()
    // 3 voice frames = 96 ms + 300 ms pre-roll: the pre-toggle audio did not carry over.
    assertTrue(close.discard)
  }

  @Test
  fun `frames that are not a multiple of the detector window are assembled`() {
    // 100 ms AudioRecord chunks: 3200 bytes = 3 windows + 128 bytes of remainder.
    val chunk = ByteArray(3_200)
    out.feedAll(gate, chunk, 10)
    gate.onPcm(voiceFrame(), 0, FRAME_BYTES) { out.outputs += it }
    val open = out.outputs.first() as VadOutput.Open
    assertEquals(300 * BYTES_PER_MS, open.preRoll.size)
  }
}

class VadSpeakingTest {
  private val transitions = mutableListOf<Boolean>()
  private val gate = VadGate(
    VadConfig(),
    EnergySpeechDetector(),
    onSpeakingChanged = { transitions += it },
  )

  private fun feed(frame: ByteArray, times: Int = 1) {
    repeat(times) { gate.onPcm(frame, 0, frame.size) {} }
  }

  @Test
  fun `quiet audio never reports speaking`() {
    feed(silenceFrame(), 60)
    assertFalse(gate.speaking)
    assertTrue(transitions.isEmpty())
  }

  @Test
  fun `voice turns speaking on and holds it through short pauses`() {
    feed(voiceFrame())
    assertTrue(gate.speaking)

    // 9 silent windows = 288 ms < 300 ms release hold: still considered speaking.
    feed(silenceFrame(), 9)
    assertTrue(gate.speaking)

    // 10 windows = 320 ms reaches the release hold.
    feed(silenceFrame(), 1)
    assertFalse(gate.speaking)
    assertEquals(listOf(true, false), transitions)
  }

  @Test
  fun `voice after the release hold turns speaking back on`() {
    feed(voiceFrame())
    feed(silenceFrame(), 10)
    assertFalse(gate.speaking)

    feed(voiceFrame())
    assertTrue(gate.speaking)
    assertEquals(listOf(true, false, true), transitions)
  }

  @Test
  fun `reset drops speaking and notifies once`() {
    feed(voiceFrame())
    transitions.clear()

    gate.reset()

    assertFalse(gate.speaking)
    assertEquals(listOf(false), transitions)
    gate.reset()
    assertEquals("no duplicate false notification", 1, transitions.size)
  }

  @Test
  fun `continuous storage reports voice without gating or dropping silence`() {
    val off = VadGate(VadConfig(enabled = false), EnergySpeechDetector())
    val emitted = mutableListOf<VadOutput>()
    off.onPcm(voiceFrame(), 0, FRAME_BYTES, emitted::add)
    assertTrue(off.speaking)
    repeat(12) { off.onPcm(silenceFrame(), 0, FRAME_BYTES, emitted::add) }
    assertFalse(off.speaking)
    assertEquals(13, emitted.size)
    assertTrue(emitted.all { it is VadOutput.Append })
  }
}
