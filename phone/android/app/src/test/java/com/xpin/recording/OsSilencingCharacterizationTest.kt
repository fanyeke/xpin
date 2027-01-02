package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T02 characterization for REC-02: a quiet room and an OS-silenced microphone can both arrive as
 * positive PCM reads. The production capture path has no platform recording-config callback and no
 * client-silenced check, so these tests pin what the current code does with such frames. Comments
 * marked GAP describe behavior that does not yet meet the PRD/HLD; they are not approval of it.
 */
private class ScriptedPcmSource(
  private val frames: List<ByteArray>,
  private val then: Int = 0,
) : AudioSource {
  var started = false
    private set
  var stopped = false
    private set
  var released = false
    private set
  private var index = 0

  override fun start() {
    started = true
  }

  override fun read(buffer: ByteArray): Int {
    val frame = frames.getOrNull(index)
    index += 1
    if (frame == null) return then
    frame.copyInto(buffer, 0, 0, minOf(frame.size, buffer.size))
    return minOf(frame.size, buffer.size)
  }

  override fun stop() {
    stopped = true
  }

  override fun release() {
    released = true
  }
}

private class SilenceSink : SegmentSink {
  val started = mutableListOf<SegmentInfo>()
  val closed = mutableListOf<SegmentInfo>()
  val gaps = mutableListOf<GapRecord>()
  var audioBytes = 0L

  override fun onSegmentStarted(info: SegmentInfo) {
    started += info
  }

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
    audioBytes += length
  }

  override fun onSegmentClosed(info: SegmentInfo) {
    closed += info
  }

  override fun onGap(gap: GapRecord) {
    gaps += gap
  }
}

private data class CaptureSummary(
  val outcome: CaptureOutcome,
  val state: RecorderState,
  val started: Int,
  val closed: Int,
  val gaps: List<GapRecord>,
  val audioBytes: Long,
)

class OsSilencingCharacterizationTest {
  private val t0 = 1_700_000_000_000L

  /** A 1024-byte VAD window (32 ms) of a square wave the energy gate counts as speech. */
  private fun voiceFrame(): ByteArray {
    val frame = ByteArray(1_024)
    for (i in 0 until 1_024 / 2) {
      val sample = if (i % 2 == 0) 8_000 else -8_000
      frame[2 * i] = (sample and 0xFF).toByte()
      frame[2 * i + 1] = ((sample shr 8) and 0xFF).toByte()
    }
    return frame
  }

  /** Quiet room noise around -90 dBFS, still a positive read and below the speech gate. */
  private fun hushFrame(bytes: Int = 3_200): ByteArray =
    ByteArray(bytes) { i -> (if (i % 2 == 0) 0x01 else 0x00).toByte() }

  private fun silenceFrame(bytes: Int = 3_200): ByteArray = ByteArray(bytes)

  private fun capture(
    engine: RecorderEngine,
    frames: List<ByteArray>,
    clock: TestClock? = null,
  ): CaptureOutcome {
    val source = ScriptedPcmSource(frames)
    var remaining = frames.size
    val outcome = CapturePump(
      sourceFactory = { source },
      shouldContinue = { remaining > 0 },
      onFrame = { bytes, length ->
        remaining -= 1
        engine.onAudioFrame(bytes, length)
        clock?.advance(length * 1_000L / 32_000L)
      },
      chunkBytes = frames.first().size,
    ).run()
    assertTrue("the fake microphone must be stopped", source.stopped)
    assertTrue("the fake microphone must be released", source.released)
    return outcome
  }

  private fun runContinuous(frames: List<ByteArray>): CaptureSummary {
    val sink = SilenceSink()
    val engine = RecorderEngine(
      RecorderConfig(),
      TestClock(t0),
      SegmentIdGenerator("dev-1", 1),
      sink,
    )
    engine.start()
    val outcome = capture(engine, frames)
    return CaptureSummary(
      outcome = outcome,
      state = engine.state,
      started = sink.started.size,
      closed = sink.closed.size,
      gaps = sink.gaps.toList(),
      audioBytes = sink.audioBytes,
    )
  }

  @Test
  fun `GAP REC-02 positive zero frames from an OS-silenced mic are indistinguishable from a quiet room`() {
    // RecorderService wires CapturePump directly to AudioRecordSource: a positive read is handed
    // to RecorderEngine.onAudioFrame without checking AudioRecordingConfiguration.isClientSilenced
    // or the microphone mute state.
    val quiet = runContinuous(List(10) { hushFrame() })
    val silenced = runContinuous(List(10) { silenceFrame() })

    assertEquals(CaptureOutcome.Stopped, quiet.outcome)
    assertEquals(CaptureOutcome.Stopped, silenced.outcome)
    assertEquals(RecorderState.RECORDING, quiet.state)
    assertEquals(quiet.state, silenced.state)
    assertEquals(1, quiet.started)
    assertEquals(quiet.started, silenced.started)
    assertEquals(0, quiet.closed)
    assertEquals(quiet.closed, silenced.closed)
    assertTrue(quiet.gaps.isEmpty())
    assertTrue(silenced.gaps.isEmpty())
    assertEquals(32_000L, quiet.audioBytes)
    assertEquals("with VAD off the silenced frames are written just like quiet-room PCM", quiet.audioBytes, silenced.audioBytes)
    assertFalse("the actual PCM differs, but nothing in the state or gap log records it", hushFrame().contentEquals(silenceFrame()))
  }

  @Test
  fun `GAP REC-02 with VAD on OS-silenced zero frames open no segment, gap or interruption`() {
    val vad = VadGate(VadConfig(), EnergySpeechDetector())
    val sink = SilenceSink()
    val clock = TestClock(t0)
    val engine = RecorderEngine(
      RecorderConfig(),
      clock,
      SegmentIdGenerator("dev-1", 1),
      sink,
      vad,
    )
    engine.start()
    // 3 seconds of positive zero reads: longer than the 2 second VAD silence-close window.
    val outcome = capture(engine, List(30) { silenceFrame(1_024) }, clock)

    assertEquals(CaptureOutcome.Stopped, outcome)
    assertEquals(RecorderState.RECORDING, engine.state)
    assertFalse(engine.speaking)
    assertTrue("silence alone must not open a VAD segment", sink.started.isEmpty())
    assertTrue("silence alone must not be logged as an interruption", sink.gaps.isEmpty())
    // The same stream through a quiet room takes exactly the same path; there is no UNKNOWN or
    // OS-silenced state or gap reason to tell the user the difference (REC-02 gap).
  }

  @Test
  fun `GAP REC-02 silence after speech is only a SILENT gap even when the OS silenced the microphone`() {
    val vad = VadGate(VadConfig(), EnergySpeechDetector())
    val sink = SilenceSink()
    val clock = TestClock(t0)
    val engine = RecorderEngine(
      RecorderConfig(),
      clock,
      SegmentIdGenerator("dev-1", 1),
      sink,
      vad,
    )
    engine.start()
    // 36 voice frames = 1152 ms (above the 1000 ms minimum), then >2 s of zero frames.
    val frames = List(36) { voiceFrame() } + List(65) { silenceFrame(1_024) }
    val outcome = capture(engine, frames, clock)

    assertEquals(CaptureOutcome.Stopped, outcome)
    assertEquals(1, sink.closed.size)
    assertEquals(RecorderState.RECORDING, engine.state)
    // Closing a gated segment leaves a SILENT gap open; stop flushes the recorded gap.
    assertTrue(sink.gaps.isEmpty())
    engine.stop()
    assertEquals(1, sink.gaps.size)
    assertEquals(GapReason.SILENT, sink.gaps[0].reason)
    assertTrue(sink.gaps.none { it.reason == GapReason.CALL || it.reason == GapReason.FOCUS_LOSS || it.reason == GapReason.PAUSE })
    // Keeping the recorder listening and calling silence SILENT (not a call/focus event) is correct
    // per HLD 5.1. The gap is that OS silencing also ends up here with no UNKNOWN marker.
  }

  @Test
  fun `REC-02 the state model distinguishes system silenced and unknown from quiet`() {
    val gapWires = GapReason.entries.map { it.wire }
    val interruptionWires = InterruptionBefore.entries.map { it.wire }

    assertTrue("a system-silenced gap reason is defined", gapWires.contains("system-silenced"))
    assertTrue("an unknown gap reason is defined", gapWires.contains("unknown"))
    assertTrue("a system-silenced interruption reason is defined", interruptionWires.contains("system-silenced"))
    assertTrue("an unknown interruption reason is defined", interruptionWires.contains("unknown"))
    assertEquals(
      "系统限制采集",
      RecorderNotice.stateLabel(RecorderStatus(RecorderState.PAUSED, InterruptionBefore.SYSTEM_SILENCED)),
    )
    assertEquals(
      "状态未知",
      RecorderNotice.stateLabel(RecorderStatus(RecorderState.PAUSED, InterruptionBefore.UNKNOWN)),
    )
    assertEquals(
      "恢复失败，可重试",
      RecorderNotice.stateLabel(
        RecorderStatus(RecorderState.PAUSED, InterruptionBefore.FOCUS_LOSS, recoveryFailed = true),
      ),
    )
  }
}
