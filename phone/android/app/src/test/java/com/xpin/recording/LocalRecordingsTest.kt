package com.xpin.recording

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class LocalRecordingsTest {
  @get:Rule
  val temp = TemporaryFolder()

  private lateinit var store: SegmentStore
  private lateinit var db: JdbcSqlDatabase
  private lateinit var queue: SegmentQueue

  @Before
  fun setUp() {
    store = SegmentStore(File(temp.root, "segments"))
    db = JdbcSqlDatabase.open(File(temp.root, "queue.db"))
    queue = SegmentQueue(db)
  }

  @After
  fun tearDown() {
    db.close()
  }

  private fun writeWav(file: File, durationMs: Long) {
    val bytes = (durationMs * 32L).toInt()
    WavWriter(file).use { writer -> writer.write(ByteArray(bytes) { 1 }, 0, bytes) }
  }

  private fun finalized(segmentId: String, startedAtMs: Long, durationMs: Long) {
    writeWav(store.tempFile(segmentId), durationMs)
    store.finalizeSegment(
      SegmentInfo(
        segmentId = segmentId,
        startedAtMs = startedAtMs,
        durationMs = durationMs,
        prevGapMs = null,
        interruptionBefore = InterruptionBefore.NONE,
      ),
      "dev-1",
    )
  }

  private fun entry(
    segmentId: String,
    status: QueueStatus,
    startedAtMs: Long = 1_000L,
    durationMs: Long = 20_000L,
  ) = QueueEntry(
    segmentId = segmentId,
    deviceId = "dev-1",
    wavPath = store.wavFile(segmentId).absolutePath,
    startedAtMs = startedAtMs,
    durationMs = durationMs,
    prevGapMs = null,
    interruptionBefore = InterruptionBefore.NONE.wire,
    trigger = SegmentTrigger.CONTINUOUS,
    status = status,
    attempts = 0,
    nextAttemptAtMs = 0L,
    lastError = null,
    uploadedAtMs = null,
  )

  @Test
  fun `list reports pending and uploaded recordings newest first with metadata`() {
    finalized("seg-a", startedAtMs = 2_000L, durationMs = 1_000L)
    queue.enqueue(entry("seg-a", QueueStatus.PENDING, startedAtMs = 2_000L, durationMs = 1_000L))

    writeWav(store.wavFile("seg-b"), 2_000L)
    queue.enqueue(entry("seg-b", QueueStatus.DONE, startedAtMs = 3_000L, durationMs = 2_000L))

    writeWav(store.wavFile("seg-c"), 500L)
    assertTrue(store.wavFile("seg-c").setLastModified(1_000L))

    // Active and empty temp files never show up as recordings.
    writeWav(store.tempFile("seg-active"), 1_000L)
    File(store.directory, "empty.wav.tmp").createNewFile()
    File(store.directory, "empty.wav").createNewFile()

    val records = LocalRecordings(store, queue).list()

    assertEquals(listOf("seg-b", "seg-a", "seg-c"), records.map { it.segmentId })
    val b = records[0]
    assertEquals(3_000L, b.startedAtMs)
    assertEquals(2_000L, b.durationMs)
    assertEquals(44L + 2_000L * 32L, b.sizeBytes)
    assertFalse(b.pending)

    val a = records[1]
    assertEquals(2_000L, a.startedAtMs)
    assertEquals(1_000L, a.durationMs)
    assertEquals(44L + 1_000L * 32L, a.sizeBytes)
    assertTrue(a.pending)

    val c = records[2]
    assertEquals(1_000L, c.startedAtMs)
    assertEquals(500L, c.durationMs)
    assertEquals(44L + 500L * 32L, c.sizeBytes)
    assertFalse(c.pending)
  }

  @Test
  fun `uploaded files without a sidecar derive duration from wav bytes and time from file mtime`() {
    writeWav(store.wavFile("dev-1-7"), 1_250L)
    assertTrue(store.wavFile("dev-1-7").setLastModified(1_700_000_000_000L))

    val record = LocalRecordings(store, null).list().single()

    assertEquals("dev-1-7", record.segmentId)
    assertEquals(1_700_000_000_000L, record.startedAtMs)
    assertEquals(1_250L, record.durationMs)
    assertEquals(44L + 1_250L * 32L, record.sizeBytes)
    assertFalse(record.pending)
  }

  @Test
  fun `queued rows without a sidecar still count as pending and a stale sidecar does too`() {
    writeWav(store.wavFile("seg-failed"), 100L)
    queue.enqueue(entry("seg-failed", QueueStatus.FAILED, startedAtMs = 5_000L, durationMs = 100L))

    writeWav(store.wavFile("seg-meta"), 100L)
    store.finalizeSegment(
      SegmentInfo("seg-meta", 6_000L, 100L, null, InterruptionBefore.NONE),
      "dev-1",
    )
    queue.enqueue(entry("seg-meta", QueueStatus.DONE, startedAtMs = 6_000L, durationMs = 100L))

    val records = LocalRecordings(store, queue).list().associateBy { it.segmentId }

    assertTrue(records.getValue("seg-failed").pending)
    assertEquals(5_000L, records.getValue("seg-failed").startedAtMs)
    assertTrue("a meta sidecar keeps the segment pending even after a done row", records.getValue("seg-meta").pending)
  }

  @Test
  fun `delete removes wav meta and queue row and is idempotent for missing segments`() {
    finalized("seg-1", startedAtMs = 1_000L, durationMs = 500L)
    queue.enqueue(entry("seg-1", QueueStatus.PENDING, startedAtMs = 1_000L, durationMs = 500L))
    File(store.directory, "seg-1.meta.tmp").writeText("leftover")

    writeWav(store.wavFile("seg-2"), 500L)
    queue.enqueue(entry("seg-2", QueueStatus.DONE, startedAtMs = 2_000L, durationMs = 500L))

    val result = LocalRecordings(store, queue).delete(listOf("seg-1", "seg-2", "seg-missing"))

    assertEquals(listOf("seg-1", "seg-2", "seg-missing"), result.deleted)
    assertTrue(result.skippedActive.isEmpty())
    assertFalse(store.wavFile("seg-1").exists())
    assertFalse(store.metaFile("seg-1").exists())
    assertFalse(File(store.directory, "seg-1.meta.tmp").exists())
    assertFalse(store.wavFile("seg-2").exists())
    assertNull(queue.get("seg-1"))
    assertNull(queue.get("seg-2"))
    assertEquals(0, queue.pendingCount())
    assertEquals(0, queue.doneCount())
    assertEquals(emptyList<LocalRecording>(), LocalRecordings(store, queue).list())

    val again = LocalRecordings(store, queue).delete(listOf("seg-1"))
    assertEquals(listOf("seg-1"), again.deleted)
  }

  @Test
  fun `delete ignores an active recording segment that still has a temp wav`() {
    writeWav(store.tempFile("active-1"), 100L)
    finalized("seg-2", startedAtMs = 2_000L, durationMs = 100L)

    val result = LocalRecordings(store, queue).delete(listOf("active-1", "seg-2"))

    assertEquals(listOf("active-1"), result.skippedActive)
    assertEquals(listOf("seg-2"), result.deleted)
    assertTrue("the open recording temp file is never touched", store.tempFile("active-1").exists())
    assertFalse(store.wavFile("seg-2").exists())
  }

  @Test
  fun `delete refuses segment ids that would escape the segments directory`() {
    val outside = File(temp.root, "outside.wav").apply { writeBytes(byteArrayOf(1, 2, 3)) }
    val local = LocalRecordings(store, queue)

    listOf("../outside", "a/b", "..", ".", "", "seg.1\n").forEach { bad ->
      assertThrows(IllegalArgumentException::class.java) { local.delete(listOf(bad)) }
    }
    assertTrue(outside.exists())

    assertThrows(IllegalArgumentException::class.java) {
      local.delete(listOf("seg-ok", "../outside"))
    }
    assertEquals("one bad id must not delete anything", emptyList<String>(), local.delete(listOf()).deleted)
  }

  @Test
  fun `delete failure rejects instead of reporting a false success`() {
    val bad = File(store.directory, "bad.wav").apply { mkdirs() }
    File(bad, "child").writeText("x")
    queue.enqueue(entry("bad", QueueStatus.PENDING, startedAtMs = 1_000L, durationMs = 100L))

    assertThrows(IOException::class.java) {
      LocalRecordings(store, queue).delete(listOf("bad"))
    }

    assertTrue(bad.exists())
    assertNotNull("the pending row stays when its audio could not be deleted", queue.get("bad"))
  }

  @Test
  fun `playback file is only resolved for existing complete wavs inside the segments dir`() {
    finalized("seg-play", startedAtMs = 1_000L, durationMs = 100L)
    writeWav(store.tempFile("seg-active"), 100L)
    File(store.directory, "seg-empty.wav").createNewFile()
    val local = LocalRecordings(store, queue)

    val playable = local.playbackFile("seg-play")
    assertNotNull(playable)
    assertEquals(store.wavFile("seg-play").canonicalPath, playable!!.canonicalPath)
    assertNull(local.playbackFile("seg-missing"))
    assertNull(local.playbackFile("seg-active"))
    assertNull(local.playbackFile("seg-empty"))
    assertNull(local.playbackFile("../outside"))
    assertNull(local.playbackFile("a/b"))
  }

  @Test
  fun `status refresh after deletion keeps recording fields and recounts the queue`() {
    val now = 1_700_000_000_000L
    val yesterday = now - 24L * 60L * 60L * 1_000L
    queue.enqueue(entry("today-pending", QueueStatus.PENDING, startedAtMs = now, durationMs = 100L))
    queue.enqueue(entry("yesterday-pending", QueueStatus.PENDING, startedAtMs = yesterday, durationMs = 100L))
    queue.enqueue(entry("done-1", QueueStatus.DONE, startedAtMs = now, durationMs = 100L))
    val current = RecorderStatus(
      state = RecorderState.RECORDING,
      todayRecordedMs = 12_345L,
      pendingUploads = 99,
      uploadedCount = 99,
      needsPairing = true,
      saveError = "旧错误",
    )

    queue.deleteAll(listOf("today-pending"))
    val refreshed = LocalRecordings.statusAfterQueueChange(current, queue, now)

    assertEquals(RecorderState.RECORDING, refreshed.state)
    assertEquals(12_345L, refreshed.todayRecordedMs)
    assertTrue(refreshed.needsPairing)
    assertEquals("旧错误", refreshed.saveError)
    assertEquals(1, refreshed.pendingUploads)
    assertEquals(1, refreshed.uploadedCount)
    assertEquals(1, refreshed.yesterdayPendingUploads)
  }
}
