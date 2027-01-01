package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

private class FakePlaybackEngine : PlaybackEngine {
  var loads = 0
  var plays = 0
  var pauses = 0
  var releases = 0
  val seeks = mutableListOf<Long>()
  val keepSources = mutableListOf<Boolean>()
  var position = 0L
  var duration = 15_000L
  var loadFailure: String? = null
  var prepare: (() -> Unit)? = null
  var complete: (() -> Unit)? = null
  var fail: ((String?) -> Unit)? = null

  override fun load(
    file: File,
    onPrepared: () -> Unit,
    onCompletion: () -> Unit,
    onError: (String?) -> Unit,
    keepSource: Boolean,
  ) {
    loads += 1
    keepSources += keepSource
    prepare = onPrepared
    complete = onCompletion
    fail = onError
    if (loadFailure != null) onError(loadFailure)
  }

  override fun play() {
    plays += 1
  }

  override fun pause() {
    pauses += 1
  }

  override fun seekTo(positionMs: Long) {
    seeks += positionMs
    position = positionMs
  }

  override fun positionMs(): Long = position

  override fun durationMs(): Long = duration

  override fun release() {
    releases += 1
  }
}

class PlaybackControllerTest {
  @get:Rule
  val temp = TemporaryFolder()

  private val engine = FakePlaybackEngine()
  private val events = mutableListOf<PlaybackSnapshot>()
  private val controller = PlaybackController(engine) { events += it }

  private fun file(name: String) = File(temp.root, name).apply { writeBytes(byteArrayOf(1, 2, 3)) }

  private fun prepared(request: PlaybackRequest, name: String = "slice.wav") {
    val file = file(name)
    assertTrue(controller.startLoaded(request, file))
    engine.prepare?.invoke()
  }

  @Test
  fun `start reports playing with request identity and window duration`() {
    val request = controller.beginRequest("seg-1", offsetMs = 2_000, windowDurationMs = 15_000)
    prepared(request)

    val last = events.last()
    assertEquals(PlaybackState.PLAYING, last.state)
    assertEquals(1L, last.requestId)
    assertEquals("seg-1", last.segmentId)
    assertEquals(0L, last.positionMs)
    assertEquals(15_000L, last.durationMs)
    assertEquals(1, engine.plays)
  }

  @Test
  fun `tick reports playback progress only while playing`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)
    prepared(request)
    engine.position = 500L
    assertEquals(500L, controller.tick()?.positionMs)
    assertNull("same position is not re-emitted", controller.tick())
    assertEquals(500L, events.last().positionMs)
  }

  @Test
  fun `pause keeps position, resume continues playing, and nothing else auto-resumes`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)
    prepared(request)
    engine.position = 3_000L

    assertTrue(controller.pause())
    assertEquals(PlaybackState.PAUSED, events.last().state)
    assertEquals(3_000L, events.last().positionMs)
    assertEquals(1, engine.pauses)
    assertFalse("double pause is a no-op", controller.pause())
    assertNull("paused playback emits no progress ticks", controller.tick())

    assertTrue(controller.resume())
    assertEquals(PlaybackState.PLAYING, events.last().state)
    assertEquals(2, engine.plays)

    engine.complete?.invoke()
    assertEquals(PlaybackState.STOPPED, events.last().state)
    assertEquals(15_000L, events.last().positionMs)
    assertFalse("a completed request never resumes", controller.resume())
    assertFalse(controller.pause())
  }

  @Test
  fun `seek moves within the window and preserves playing or paused state`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)
    prepared(request)

    assertTrue(controller.seek(4_000))
    assertEquals(listOf(4_000L), engine.seeks)
    assertEquals(PlaybackState.PLAYING, events.last().state)
    assertEquals(4_000L, events.last().positionMs)

    controller.pause()
    assertTrue(controller.seek(-100))
    assertEquals(0L, engine.seeks.last())
    assertEquals(PlaybackState.PAUSED, events.last().state)
    assertEquals(0L, events.last().positionMs)

    assertTrue(controller.seek(99_999))
    assertEquals(15_000L, engine.seeks.last())
    assertEquals(PlaybackState.PAUSED, events.last().state)
    assertFalse(controller.tick()?.state == PlaybackState.PLAYING)
  }

  @Test
  fun `seek and pause before the slice is prepared do nothing`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)
    assertTrue(controller.startLoaded(request, file("prep.wav")))
    assertFalse(controller.seek(1_000))
    assertFalse(controller.pause())
    assertFalse(controller.resume())
    assertTrue(engine.seeks.isEmpty())
    assertTrue(events.isEmpty())
  }

  @Test
  fun `switching sources ignores and removes the stale request`() {
    val first = controller.beginRequest("seg-1", 0, 15_000)
    prepared(first, "first.wav")
    val stalePrepare = engine.prepare
    val staleFile = file("stale.wav")

    val second = controller.beginRequest("seg-2", 0, 8_000)
    assertEquals(2L, second.requestId)
    assertTrue("stale load must be ignored", !controller.startLoaded(first, staleFile))
    assertFalse("evidence slices still disappear", staleFile.exists())
    assertEquals(listOf(false), engine.keepSources)
    assertFalse(controller.isCurrent(first.requestId))

    stalePrepare?.invoke()
    assertTrue("stale prepare event is ignored", events.none { it.segmentId == "seg-2" && it.state == PlaybackState.PLAYING })

    engine.duration = 8_000L
    prepared(second, "second.wav")
    val last = events.last()
    assertEquals(PlaybackState.PLAYING, last.state)
    assertEquals("seg-2", last.segmentId)
    assertEquals(2L, last.requestId)
    assertEquals(8_000L, last.durationMs)
    assertEquals("stale load never reached the engine", 2, engine.loads)
  }

  @Test
  fun `an old completion cannot stop a newer request`() {
    val first = controller.beginRequest("seg-1", 0, 15_000)
    prepared(first, "first.wav")
    val staleComplete = engine.complete

    val second = controller.beginRequest("seg-2", 0, 8_000)
    prepared(second, "second.wav")
    staleComplete?.invoke()

    assertEquals(PlaybackState.PLAYING, events.last().state)
    assertEquals("seg-2", events.last().segmentId)
  }

  @Test
  fun `stop emits stopped once, invalidates the request and cannot resume`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)
    prepared(request)
    engine.position = 2_000L

    assertTrue(controller.stop())
    assertEquals(PlaybackState.STOPPED, events.last().state)
    assertEquals(2_000L, events.last().positionMs)
    assertEquals(request.requestId, events.last().requestId)
    assertFalse(controller.isCurrent(request.requestId))
    val count = events.size
    assertFalse(controller.stop())
    assertEquals("second stop is quiet", count, events.size)
    assertFalse(controller.resume())
    assertFalse(controller.pause())
    assertFalse(controller.seek(100))
    assertFalse(controller.startLoaded(request, file("late.wav")))
  }

  @Test
  fun `aborting a failed download invalidates it without emitting audio state`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)

    assertTrue(controller.abortRequest(request.requestId))
    assertTrue(events.isEmpty())
    assertFalse(controller.isCurrent(request.requestId))
    assertFalse(controller.abortRequest(request.requestId))
    assertFalse(controller.startLoaded(request, file("never.wav")))
  }

  @Test
  fun `a load error reports error and cannot be resumed or sought`() {
    engine.loadFailure = "bad file"
    val request = controller.beginRequest("seg-1", 0, 15_000)

    assertFalse(controller.startLoaded(request, file("broken.wav")))

    val last = events.last()
    assertEquals(PlaybackState.ERROR, last.state)
    assertEquals(PlaybackController.ERROR_MESSAGE, last.message)
    assertFalse(controller.resume())
    assertFalse(controller.seek(1_000))
    assertFalse(controller.pause())
    assertFalse(controller.stop())
  }

  @Test
  fun `playback error during play reports error and never resumes`() {
    val request = controller.beginRequest("seg-1", 0, 15_000)
    prepared(request)
    assertTrue(controller.pause())

    engine.fail?.invoke("decoder died")

    assertEquals(PlaybackState.ERROR, events.last().state)
    assertEquals(PlaybackController.ERROR_MESSAGE, events.last().message)
    assertFalse(controller.resume())
  }

  @Test
  fun `local playback keeps the source file through load, stop and errors`() {
    val local = file("local.wav")
    engine.duration = 10_000L

    val request = controller.beginRequest("local-1", 0, 0)
    assertTrue(controller.startLoaded(request, local, keepSource = true))
    assertEquals(listOf(true), engine.keepSources)
    engine.prepare?.invoke()

    val playing = events.last()
    assertEquals(PlaybackState.PLAYING, playing.state)
    assertEquals("local-1", playing.segmentId)
    assertEquals(10_000L, playing.durationMs)
    assertTrue("the source recording survives playback", local.exists())

    assertTrue(controller.stop())
    assertEquals(PlaybackState.STOPPED, events.last().state)
    assertTrue(local.exists())
  }

  @Test
  fun `a stale local request does not delete the user's recording`() {
    val local = file("keep.wav")

    val stale = controller.beginRequest("local-1", 0, 0)
    val current = controller.beginRequest("local-2", 0, 0)
    assertFalse(controller.startLoaded(stale, local, keepSource = true))

    assertTrue(local.exists())
    assertTrue(controller.startLoaded(current, local, keepSource = true))
    engine.prepare?.invoke()
    engine.fail?.invoke("bad wav")

    assertEquals(PlaybackState.ERROR, events.last().state)
    assertTrue(local.exists())
  }
}

private class GuardSink : SegmentSink {
  val started = mutableListOf<SegmentInfo>()
  val closed = mutableListOf<SegmentInfo>()
  val gaps = mutableListOf<GapRecord>()

  override fun onSegmentStarted(info: SegmentInfo) {
    started += info
  }

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) = Unit

  override fun onSegmentClosed(info: SegmentInfo) {
    closed += info
  }

  override fun onGap(gap: GapRecord) {
    gaps += gap
  }
}

class PlaybackGuardTest {
  private val clock = TestClock(1_700_000_000_000L)
  private val sink = GuardSink()
  private val engine = RecorderEngine(
    RecorderConfig(),
    clock,
    SegmentIdGenerator("dev-1", 1),
    sink,
  )
  private val guard = PlaybackGuard { engine }

  @Test
  fun `playback pauses an actively recording session and resumes it after playback`() {
    engine.start()
    engine.onAudioFrame(ByteArray(3_200), 3_200)

    assertTrue(guard.onPlaybackStarted())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PLAYBACK, engine.pauseReason)
    assertEquals("wire value stays pause for computer compatibility", "pause", InterruptionBefore.PLAYBACK.wire)
    assertEquals("no microphone input is accepted while playback pauses", 0L, engine.currentSegmentDurationMs())

    clock.advance(3_000L)
    assertTrue(guard.onPlaybackEnded())
    assertEquals(RecorderState.RECORDING, engine.state)
    assertEquals(1, sink.closed.size)
    assertEquals(1, sink.started.size)
    // The next segment's interruption header uses the server-accepted value "pause".
    engine.onAudioFrame(ByteArray(3_200), 3_200)
    engine.stop()
    assertEquals("pause", sink.closed.last().interruptionBefore.wire)
  }

  @Test
  fun `playback never resumes a session paused manually`() {
    engine.start()
    engine.pause(InterruptionBefore.PAUSE)

    assertFalse(guard.onPlaybackStarted())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PAUSE, engine.pauseReason)

    assertFalse(guard.onPlaybackEnded())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PAUSE, engine.pauseReason)
    assertFalse("focus gain cannot resurrect a manual pause", engine.onFocusGained())
  }

  @Test
  fun `a manual pause during playback cancels the automatic resume`() {
    engine.start()
    assertTrue(guard.onPlaybackStarted())

    guard.onManualPause()
    assertFalse(guard.onPlaybackEnded())

    assertEquals(RecorderState.PAUSED, engine.state)
  }

  @Test
  fun `an explicit resume request during playback resumes when playback ends`() {
    engine.start()
    engine.pause(InterruptionBefore.PAUSE)
    assertFalse(guard.onPlaybackStarted())

    guard.onResumeRequested()
    assertTrue(guard.onPlaybackEnded())

    assertEquals(RecorderState.RECORDING, engine.state)
  }

  @Test
  fun `stopping during playback never resumes`() {
    engine.start()
    assertTrue(guard.onPlaybackStarted())
    engine.stop()

    assertFalse(guard.onPlaybackEnded())
    assertEquals(RecorderState.STOPPED, engine.state)
  }

  @Test
  fun `a call interruption is not resumed by playback end and focus gain still works`() {
    engine.start()
    assertTrue(engine.onFocusLost())
    assertEquals(InterruptionBefore.CALL, engine.pauseReason)

    assertFalse(guard.onPlaybackStarted())
    assertFalse(guard.onPlaybackEnded())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertTrue(engine.onFocusGained())
    assertEquals(RecorderState.RECORDING, engine.state)
  }

  @Test
  fun `a playback pause is never auto-resumed by focus gain`() {
    engine.start()
    assertTrue(guard.onPlaybackStarted())

    assertFalse(engine.onFocusGained())
    assertEquals(RecorderState.PAUSED, engine.state)
    assertEquals(InterruptionBefore.PLAYBACK, engine.pauseReason)
  }
}
