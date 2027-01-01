package com.xpin.recording

/**
 * The recorder service's [SegmentSink]: turns engine segment events into WAV files, recorded-time
 * stats and queue rows. Pure Kotlin so the decisions it owns — which segment counts as speech, what
 * reaches the queue and with which `X-Xpin-Trigger` — are covered by JVM tests instead of a device.
 */
class SegmentRecorder(
  private val store: SegmentStore,
  private val stats: RecorderStats,
  private val queue: SegmentQueue,
  private val config: RecorderConfig,
  private val deviceId: () -> String,
  private val nowMs: () -> Long,
  private val onSegmentQueued: (SegmentInfo) -> Unit,
  private val onStateChanged: () -> Unit,
  private val onGapRecorded: (GapRecord) -> Unit,
  private val log: (String, Throwable?) -> Unit = { _, _ -> },
) : SegmentSink {
  private var currentWriter: WavWriter? = null
  private var openFailed: Boolean = false
  private var writeFailed: Boolean = false

  /** Confirmed local save timestamp and the latest save/queue failure shown on the home screen. */
  val signal = RecordingSignal(nowMs)

  override fun onSegmentStarted(info: SegmentInfo) {
    openFailed = false
    writeFailed = false
    currentWriter = try {
      WavWriter(
        store.tempFile(info.segmentId),
        config.sampleRateHz,
        config.channels,
        config.bitsPerSample,
      )
    } catch (e: Exception) {
      log("cannot open segment ${info.segmentId}", e)
      openFailed = true
      null
    }
  }

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
    try {
      currentWriter?.write(bytes, offset, length)
    } catch (e: Exception) {
      log("write audio failed", e)
      writeFailed = true
    }
  }

  override fun onSegmentClosed(info: SegmentInfo) {
    val writer = currentWriter
    currentWriter = null
    val failedStart = openFailed
    val failedWrite = writeFailed
    openFailed = false
    writeFailed = false
    var closedOk = false
    var closedBytes = 0L
    if (writer != null) {
      try {
        closedBytes = writer.bytesWritten
        writer.close()
        closedOk = true
      } catch (e: Exception) {
        log("close wav failed for ${info.segmentId}", e)
      }
    }
    // A microphone/VAD segment with no audio at all is dropped quietly. A writer that could not be
    // opened, a failed write or a failed close is a real save failure and must never look saved.
    val failedSave = failedStart || writer == null || !closedOk || failedWrite
    val hasAudio = closedOk && closedBytes > 0L
    if (failedSave || !hasAudio) {
      store.tempFile(info.segmentId).delete()
      if (failedSave) signal.onSaveFailed()
      onStateChanged()
      return
    }
    var localSaved = false
    try {
      store.finalizeSegment(info, deviceId())
      localSaved = true
    } catch (e: Exception) {
      log("finalize segment ${info.segmentId} failed", e)
      store.tempFile(info.segmentId).delete()
      store.wavFile(info.segmentId).delete()
      store.metaFile(info.segmentId).delete()
    }
    if (!localSaved) {
      signal.onSaveFailed()
      onStateChanged()
      return
    }
    signal.onLocalSaved()
    try {
      // "今日累计" counts wall-clock recording time and is persisted from the engine's active
      // intervals by StatusSnapshot; a segment's durationMs stays the WAV length for upload/queue.
      // The self-check reads this to tell "nothing to write" from "speech but nothing written".
      // Only a segment that was kept counts: a discarded burst must not reset the twenty minute
      // clock, otherwise a quiet room with stray noise never reports 断流 (issue #11 K9).
      stats.markSpeechAt(nowMs())
    } catch (e: Exception) {
      log("recording stats for ${info.segmentId} failed", e)
    }
    val queued = try {
      queue.enqueue(queueEntry(info))
    } catch (e: Exception) {
      log("enqueue segment ${info.segmentId} failed", e)
      false
    }
    if (queued) {
      onSegmentQueued(info)
    } else {
      // Locally saved is confirmed, but the upload queue did not take the row: keep savedAtMs and
      // report the queue failure instead of dispatching a success.
      signal.onQueueFailed()
    }
    onStateChanged()
  }

  /** A burst shorter than the VAD minimum: drop the file instead of queueing it. */
  override fun onSegmentDiscarded(info: SegmentInfo) {
    val writer = currentWriter
    currentWriter = null
    openFailed = false
    writeFailed = false
    try {
      writer?.close()
    } catch (e: Exception) {
      log("closing a discarded segment failed", e)
    }
    store.tempFile(info.segmentId).delete()
    log("discarded ${info.durationMs} ms segment ${info.segmentId}", null)
    onStateChanged()
  }

  override fun onGap(gap: GapRecord) {
    onGapRecorded(gap)
    onStateChanged()
  }

  /** Closes the writer of a segment still open when the service is destroyed. */
  fun closeOpenWriter() {
    try {
      currentWriter?.close()
    } catch (e: Exception) {
      log("closing open writer on destroy failed", e)
    }
    currentWriter = null
  }

  private fun queueEntry(info: SegmentInfo) = QueueEntry(
    segmentId = info.segmentId,
    deviceId = deviceId(),
    wavPath = store.wavFile(info.segmentId).absolutePath,
    startedAtMs = info.startedAtMs,
    durationMs = info.durationMs,
    prevGapMs = info.prevGapMs,
    interruptionBefore = info.interruptionBefore.wire,
    trigger = SegmentTrigger.of(info.gated),
    status = QueueStatus.PENDING,
    attempts = 0,
    nextAttemptAtMs = 0L,
    lastError = null,
    uploadedAtMs = null,
  )
}
