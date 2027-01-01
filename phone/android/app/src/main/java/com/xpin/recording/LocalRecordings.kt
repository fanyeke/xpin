package com.xpin.recording

import java.io.File
import java.io.IOException

/** One completed local recording shown by the recordings screen. */
data class LocalRecording(
  val segmentId: String,
  val startedAtMs: Long,
  val durationMs: Long,
  val sizeBytes: Long,
  val pending: Boolean,
)

/** What one local deletion pass touched; active recordings are left untouched. */
data class LocalDeleteResult(
  val deleted: List<String>,
  val skippedActive: List<String>,
)

/**
 * Lists, plays and deletes the completed WAV files in `filesDir/segments`. Pure Kotlin so the
 * listing rules, deletion safety and queue recount are covered by JVM tests.
 *
 * Listing reads the pending `.meta` sidecar and the durable queue row when present; a delivered
 * file without either falls back to the WAV header math (16 kHz mono PCM16) and the file mtime.
 * Active recordings only exist as `<segmentId>.wav.tmp`, so they are never listed, played or
 * deleted.
 */
class LocalRecordings(
  private val store: SegmentStore,
  private val queue: SegmentQueue? = null,
) {
  fun list(): List<LocalRecording> {
    val files = store.directory.listFiles { file ->
      file.isFile && file.name.endsWith(WAV_SUFFIX) && !file.name.endsWith(TEMP_SUFFIX)
    } ?: return emptyList()
    return files
      .mapNotNull { wav ->
        val segmentId = wav.name.removeSuffix(WAV_SUFFIX)
        if (!isValidSegmentId(segmentId)) return@mapNotNull null
        val sizeBytes = wav.length()
        if (sizeBytes <= 0L) return@mapNotNull null
        val meta = store.pendingSegment(segmentId)
        val row = queue?.get(segmentId)
        val pending = store.metaFile(segmentId).isFile ||
          (row != null && row.status != QueueStatus.DONE && row.status != QueueStatus.DROPPED)
        val startedAtMs = (meta?.info?.startedAtMs ?: row?.startedAtMs ?: wav.lastModified())
          .coerceAtLeast(0L)
        val metadataDuration = meta?.info?.durationMs ?: row?.durationMs
        val durationMs = (metadataDuration?.takeIf { it > 0L } ?: durationMsFromWav(sizeBytes))
          .coerceAtLeast(0L)
        LocalRecording(
          segmentId = segmentId,
          startedAtMs = startedAtMs,
          durationMs = durationMs,
          sizeBytes = sizeBytes,
          pending = pending,
        )
      }
      .sortedWith(
        compareByDescending<LocalRecording> { it.startedAtMs }.thenByDescending { it.segmentId },
      )
  }

  /** Resolves the canonical WAV for [segmentId], or null when it is missing or not playable. */
  fun playbackFile(segmentId: String): File? {
    if (!isValidSegmentId(segmentId)) return null
    val wav = try {
      inSegmentsDir(store.wavFile(segmentId))
    } catch (e: IllegalArgumentException) {
      return null
    }
    if (!wav.isFile || wav.length() <= 0L) return null
    return wav
  }

  /**
   * Deletes the WAV, its pending sidecars and its queue row. A segment that still has an open
   * `.wav.tmp` is an active recording and is skipped untouched. Missing files are idempotent;
   * a file that exists but cannot be removed throws [IOException] instead of reporting success.
   */
  fun delete(segmentIds: List<String>): LocalDeleteResult {
    for (segmentId in segmentIds) {
      require(isValidSegmentId(segmentId)) { "invalid segmentId: $segmentId" }
    }
    val deleted = mutableListOf<String>()
    val skippedActive = mutableListOf<String>()
    try {
      for (segmentId in segmentIds.distinct()) {
        if (store.tempFile(segmentId).exists()) {
          skippedActive += segmentId
          continue
        }
        deleteFileOrThrow(inSegmentsDir(store.wavFile(segmentId)))
        deleteFileOrThrow(inSegmentsDir(store.metaFile(segmentId)))
        deleteFileOrThrow(inSegmentsDir(store.metaTempFile(segmentId)))
        deleted += segmentId
      }
    } finally {
      if (deleted.isNotEmpty()) queue?.deleteAll(deleted)
    }
    return LocalDeleteResult(deleted = deleted, skippedActive = skippedActive)
  }

  private fun inSegmentsDir(file: File): File {
    val root = store.directory.canonicalFile
    val target = file.canonicalFile
    if (target.parentFile != root) throw IllegalArgumentException("path escapes segments dir")
    return target
  }

  private fun deleteFileOrThrow(file: File) {
    if (file.exists() && !file.delete()) {
      throw IOException("cannot delete ${file.name}")
    }
  }

  companion object {
    private const val WAV_SUFFIX = ".wav"
    private const val TEMP_SUFFIX = ".wav.tmp"
    private const val WAV_HEADER_BYTES = 44L
    private const val BYTES_PER_SECOND = 16_000L * 1 * 2
    private val SEGMENT_ID = Regex("[A-Za-z0-9._-]{1,240}")

    fun isValidSegmentId(segmentId: String): Boolean =
      segmentId != "." && segmentId != ".." && SEGMENT_ID.matches(segmentId)

    /** Duration of a completed 16 kHz mono PCM16 WAV with its 44-byte header. */
    fun durationMsFromWav(sizeBytes: Long): Long {
      val audioBytes = (sizeBytes - WAV_HEADER_BYTES).coerceAtLeast(0L)
      return audioBytes * 1000L / BYTES_PER_SECOND
    }

    /** Rebuilds the status counts after rows were deleted, keeping the live recording fields. */
    fun statusAfterQueueChange(
      current: RecorderStatus,
      queue: SegmentQueue,
      nowMs: Long,
    ): RecorderStatus = current.copy(
      pendingUploads = queue.pendingCount(),
      uploadedCount = queue.doneCount(),
      yesterdayPendingUploads = queue.pendingCountOnDay(TimeFormats.previousDayKey(nowMs)),
    )
  }
}
