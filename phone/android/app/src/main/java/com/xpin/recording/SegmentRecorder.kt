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

  override fun onSegmentStarted(info: SegmentInfo) {
    // A segment opens on VAD speech (or on the first frame with VAD off): the self-check reads
    // this to tell "nothing to write" from "speech but nothing written".
    stats.markSpeechAt(nowMs())
    currentWriter = try {
      WavWriter(
        store.tempFile(info.segmentId),
        config.sampleRateHz,
        config.channels,
        config.bitsPerSample,
      )
    } catch (e: Exception) {
      log("cannot open segment ${info.segmentId}", e)
      null
    }
  }

  override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
    try {
      currentWriter?.write(bytes, offset, length)
    } catch (e: Exception) {
      log("write audio failed", e)
    }
  }

  override fun onSegmentClosed(info: SegmentInfo) {
    val writer = currentWriter
    currentWriter = null
    var closedOk = false
    if (writer != null) {
      try {
        writer.close()
        closedOk = true
      } catch (e: Exception) {
        log("close wav failed for ${info.segmentId}", e)
      }
    }
    val hasAudio = writer != null && writer.bytesWritten > 0L
    if (closedOk && hasAudio) {
      try {
        store.finalizeSegment(info, deviceId())
        stats.addRecordedMs(nowMs(), info.durationMs)
        queue.enqueue(queueEntry(info))
      } catch (e: Exception) {
        log("finalize segment ${info.segmentId} failed", e)
      }
      onSegmentQueued(info)
    } else {
      store.tempFile(info.segmentId).delete()
    }
    onStateChanged()
  }

  /** A burst shorter than the VAD minimum: drop the file instead of queueing it. */
  override fun onSegmentDiscarded(info: SegmentInfo) {
    val writer = currentWriter
    currentWriter = null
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
