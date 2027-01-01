package com.xpin.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Calendar

class StatusSnapshotTest {
  @get:Rule
  val temp = TemporaryFolder()

  private val clock = TestClock(1_700_000_000_000L)
  private lateinit var store: MapStore
  private lateinit var db: JdbcSqlDatabase
  private lateinit var queue: SegmentQueue

  private fun open() {
    store = MapStore()
    db = JdbcSqlDatabase.open(File(temp.root, "queue.db"))
    queue = SegmentQueue(db)
  }

  private fun enqueue(id: String, status: QueueStatus, startedAtMs: Long = clock.nowMs()) {
    queue.enqueue(
      QueueEntry(
        segmentId = id,
        deviceId = "dev-1",
        wavPath = File(temp.root, "$id.wav").absolutePath,
        startedAtMs = startedAtMs,
        durationMs = 10_000L,
        prevGapMs = 0L,
        interruptionBefore = InterruptionBefore.NONE.wire,
        trigger = SegmentTrigger.VAD,
        status = status,
        attempts = 0,
        nextAttemptAtMs = 0L,
        lastError = null,
        uploadedAtMs = if (status == QueueStatus.DONE) clock.nowMs() else null,
      ),
    )
  }

  private fun status(
    unauthorized: Boolean = false,
    engine: RecorderEngine? = null,
    signal: RecordingSignal? = null,
  ) = StatusSnapshot.build(
    engine = engine,
    stats = RecorderStats(store),
    queue = queue,
    settings = RecorderSettings(store),
    gapLog = GapLog(store),
    unauthorized = unauthorized,
    nowMs = clock.nowMs(),
    signal = signal,
  )

  @Test
  fun `uploaded segments are the rows the queue marked done`() {
    open()
    enqueue("dev-1-1", QueueStatus.DONE)
    enqueue("dev-1-2", QueueStatus.DONE)
    enqueue("dev-1-3", QueueStatus.PENDING)

    val snapshot = status()

    assertEquals(2, snapshot.uploadedCount)
    assertEquals(1, snapshot.pendingUploads)
    assertFalse(snapshot.needsPairing)
  }

  @Test
  fun `a rejected token still asks for pairing and an empty queue counts nothing`() {
    open()

    val snapshot = status(unauthorized = true)

    assertEquals(0, snapshot.uploadedCount)
    assertEquals(0, snapshot.pendingUploads)
    assertTrue(snapshot.needsPairing)
  }

  @Test
  fun `yesterday pending uploads count only waiting rows recorded on the previous local day`() {
    open()
    val calendar = Calendar.getInstance()
    calendar.timeInMillis = clock.nowMs()
    calendar.add(Calendar.DAY_OF_YEAR, -1)
    val yesterday = calendar.timeInMillis

    enqueue("today-pending", QueueStatus.PENDING)
    enqueue("today-done", QueueStatus.DONE)
    enqueue("yesterday-pending", QueueStatus.PENDING, yesterday)
    enqueue("yesterday-failed", QueueStatus.FAILED, yesterday)
    enqueue("yesterday-uploading", QueueStatus.UPLOADING, yesterday)
    enqueue("yesterday-done", QueueStatus.DONE, yesterday)
    enqueue("yesterday-dropped", QueueStatus.DROPPED, yesterday)

    val snapshot = status()

    assertEquals(3, snapshot.yesterdayPendingUploads)
    assertEquals(4, snapshot.pendingUploads)
  }

  @Test
  fun `saved timestamp and save error come only from the recording signal`() {
    open()
    val signal = RecordingSignal { clock.nowMs() }

    val initial = status(signal = signal)
    assertEquals(null, initial.savedAtMs)
    assertEquals(null, initial.saveError)
    assertFalse(initial.speaking)

    signal.onLocalSaved()
    val saved = status(signal = signal)
    assertEquals(clock.nowMs(), saved.savedAtMs)
    assertEquals(null, saved.saveError)

    clock.advance(2_000L)
    signal.onQueueFailed()
    val queueFailure = status(signal = signal)
    assertEquals(clock.nowMs() - 2_000L, queueFailure.savedAtMs)
    assertEquals(RecordingSignal.QUEUE_FAILED, queueFailure.saveError)

    clock.advance(2_000L)
    signal.onSaveFailed()
    val saveFailure = status(signal = signal)
    assertEquals(clock.nowMs() - 4_000L, saveFailure.savedAtMs)
    assertEquals(RecordingSignal.SAVE_FAILED, saveFailure.saveError)

    signal.onLocalSaved()
    val cleared = status(signal = signal)
    assertEquals(clock.nowMs(), cleared.savedAtMs)
    assertEquals(null, cleared.saveError)
  }

  @Test
  fun `speaking follows the real VAD and stops when the recording is paused or stopped`() {
    open()
    val vad = VadGate(VadConfig(), EnergySpeechDetector())
    val sink = object : SegmentSink {
      override fun onSegmentStarted(info: SegmentInfo) = Unit
      override fun onAudio(bytes: ByteArray, offset: Int, length: Int) = Unit
      override fun onSegmentClosed(info: SegmentInfo) = Unit
    }
    val engine = RecorderEngine(
      RecorderConfig(),
      TestClock(clock.nowMs()),
      SegmentIdGenerator("dev-1", 1),
      sink,
      vad,
    )
    val voice = ByteArray(1_024) { i ->
      val sample = if (i % 4 < 2) 8_000 else -8_000
      ((sample shr (8 * (i % 2))) and 0xFF).toByte()
    }
    val silence = ByteArray(1_024)

    assertFalse("idle is never speaking", status(engine = engine).speaking == true)
    engine.start()
    repeat(10) { engine.onAudioFrame(silence, silence.size) }
    assertFalse("silence is not speaking", status(engine = engine).speaking == true)

    engine.onAudioFrame(voice, voice.size)
    assertTrue("voice turns speaking on", status(engine = engine).speaking == true)

    repeat(10) { engine.onAudioFrame(silence, silence.size) }
    assertFalse("the release hold ends speaking", status(engine = engine).speaking == true)

    engine.onAudioFrame(voice, voice.size)
    assertTrue(status(engine = engine).speaking == true)
    engine.pause(InterruptionBefore.PAUSE)
    assertFalse("a manual pause is never speaking", status(engine = engine).speaking == true)

    engine.resume()
    engine.onAudioFrame(voice, voice.size)
    assertTrue(status(engine = engine).speaking == true)
    engine.stop()
    assertFalse("a stop is never speaking", status(engine = engine).speaking == true)
  }
}
