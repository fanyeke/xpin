package com.xpin.recording

/**
 * Byte range of an evidence window inside a segment WAV. Segments are 16 kHz mono PCM16 with a
 * 44 byte RIFF header (docs/04 §3 SegmentMeta), so one millisecond is 32 bytes and `offsetMs` maps
 * straight to a byte offset. The computer answers `GET /v1/audio/{id}` with `206` for this range.
 */
object AudioRange {
  const val WAV_HEADER_BYTES = 44L
  const val BYTES_PER_MS = 32L
  const val DEFAULT_DURATION_MS = 15_000L

  /** `Range: bytes=start-end` for [durationMs] starting at [offsetMs] inside the segment. */
  fun header(offsetMs: Long, durationMs: Long): String {
    val offset = if (offsetMs > 0) offsetMs else 0L
    val duration = if (durationMs > 0) durationMs else DEFAULT_DURATION_MS
    val start = WAV_HEADER_BYTES + offset * BYTES_PER_MS
    val end = start + duration * BYTES_PER_MS - 1
    return "bytes=$start-$end"
  }
}
