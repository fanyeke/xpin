package com.xpin.recording

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.Properties

/**
 * Owns `filesDir/segments`: `<segmentId>.wav` audio, `<segmentId>.meta` pending-upload marker and
 * `.wav.tmp` while a segment is still recording.
 *
 * A segment is pending while its `.meta` sidecar exists. Upload success removes the sidecar and
 * keeps the audio; a crash between closing the wav and writing the sidecar leaves a wav that is
 * visible on disk but not queued.
 */
class SegmentStore(val directory: File) {
  init {
    directory.mkdirs()
  }

  fun wavFile(segmentId: String): File = File(directory, "$segmentId.wav")

  fun tempFile(segmentId: String): File = File(directory, "$segmentId.wav.tmp")

  fun metaFile(segmentId: String): File = File(directory, "$segmentId.meta")

  fun metaTempFile(segmentId: String): File = File(directory, "$segmentId.meta.tmp")

  /** Reads the pending sidecar of one segment; null when absent or unreadable. */
  fun pendingSegment(segmentId: String): StoredSegment? {
    val file = metaFile(segmentId)
    if (!file.isFile) return null
    return readMeta(file)
  }

  fun finalizeSegment(meta: SegmentInfo, deviceId: String) {
    directory.mkdirs()
    val temp = tempFile(meta.segmentId)
    val wav = wavFile(meta.segmentId)
    if (temp.exists() && !temp.renameTo(wav)) {
      throw IOException("cannot rename ${temp.name} to ${wav.name}")
    }
    writeMeta(meta, deviceId)
  }

  fun pendingSegments(): List<StoredSegment> {
    val metas = directory.listFiles { file -> file.isFile && file.name.endsWith(META_SUFFIX) }
      ?: return emptyList()
    return metas
      .mapNotNull { metaFile -> readMeta(metaFile) }
      .sortedWith(compareBy({ it.info.startedAtMs }, { it.info.segmentId }))
  }

  fun pendingCount(): Int = pendingSegments().size

  fun uploadedCount(): Int {
    val wavs = directory.listFiles { file -> file.isFile && file.name.endsWith(WAV_SUFFIX) }
      ?: return 0
    return wavs.count { wav ->
      val segmentId = wav.name.removeSuffix(WAV_SUFFIX)
      !metaFile(segmentId).exists()
    }
  }

  fun markUploaded(segmentId: String) {
    metaFile(segmentId).delete()
  }

  /** The segment is gone for good (its day was deleted on the computer): audio and sidecar go. */
  fun dropSegment(segmentId: String) {
    metaFile(segmentId).delete()
    wavFile(segmentId).delete()
  }

  fun cleanupTempFiles() {
    directory.listFiles { file -> file.isFile && file.name.endsWith(TEMP_SUFFIX) }
      ?.forEach { it.delete() }
  }

  private fun writeMeta(meta: SegmentInfo, deviceId: String) {
    val props = Properties()
    props.setProperty("deviceId", deviceId)
    props.setProperty("segmentId", meta.segmentId)
    props.setProperty("startedAtMs", meta.startedAtMs.toString())
    props.setProperty("durationMs", meta.durationMs.toString())
    meta.prevGapMs?.let { props.setProperty("prevGapMs", it.toString()) }
    props.setProperty("interruptionBefore", meta.interruptionBefore.wire)
    props.setProperty("trigger", SegmentTrigger.of(meta.gated))

    directory.mkdirs()
    val target = metaFile(meta.segmentId)
    val temp = metaTempFile(meta.segmentId)
    FileOutputStream(temp).use { out -> props.store(out, null) }
    if (!temp.renameTo(target)) {
      temp.delete()
      throw IOException("cannot rename ${temp.name} to ${target.name}")
    }
  }

  /** Returns null when the sidecar is unreadable or malformed; corrupt metadata is never guessed. */
  private fun readMeta(file: File): StoredSegment? {
    val segmentId = file.name.removeSuffix(META_SUFFIX)
    val props = Properties()
    try {
      FileInputStream(file).use { props.load(it) }
    } catch (e: IOException) {
      return null
    } catch (e: IllegalArgumentException) {
      return null
    }
    return try {
      val metaDeviceId = props.getProperty("deviceId") ?: return null
      val metaSegmentId = props.getProperty("segmentId") ?: return null
      if (metaSegmentId != segmentId) return null
      val startedAtMs = props.getProperty("startedAtMs")?.toLongOrNull() ?: return null
      val durationMs = props.getProperty("durationMs")?.toLongOrNull() ?: return null
      val prevGapMs = props.getProperty("prevGapMs")?.toLongOrNull()
      val interruptionBefore = InterruptionBefore.fromWire(props.getProperty("interruptionBefore") ?: return null)
      val trigger = SegmentTrigger.parse(props.getProperty("trigger"))
      val wav = wavFile(metaSegmentId)
      StoredSegment(
        info = SegmentInfo(
          metaSegmentId,
          startedAtMs,
          durationMs,
          prevGapMs,
          interruptionBefore,
          gated = trigger == SegmentTrigger.VAD,
        ),
        deviceId = metaDeviceId,
        wavFile = wav,
        trigger = trigger,
      )
    } catch (e: IllegalArgumentException) {
      null
    }
  }

  private companion object {
    const val WAV_SUFFIX = ".wav"
    const val TEMP_SUFFIX = ".wav.tmp"
    const val META_SUFFIX = ".meta"
  }
}
