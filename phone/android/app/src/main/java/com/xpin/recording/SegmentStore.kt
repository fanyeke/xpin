package com.xpin.recording

import java.io.File

class SegmentStore(val directory: File) {
  init {
    directory.mkdirs()
  }

  fun wavFile(segmentId: String): File = File(directory, "$segmentId.wav")

  fun tempFile(segmentId: String): File = File(directory, "$segmentId.wav.tmp")

  fun metaFile(segmentId: String): File = File(directory, "$segmentId.meta")

  fun finalizeSegment(meta: SegmentInfo, deviceId: String) {}

  fun pendingSegments(): List<StoredSegment> = emptyList()

  fun pendingCount(): Int = 0

  fun uploadedCount(): Int = 0

  fun markUploaded(segmentId: String) {}

  fun cleanupTempFiles() {}
}
