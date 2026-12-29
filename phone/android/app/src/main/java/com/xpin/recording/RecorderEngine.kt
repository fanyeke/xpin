package com.xpin.recording

interface SegmentSink {
  fun onSegmentStarted(info: SegmentInfo)

  fun onAudio(bytes: ByteArray, offset: Int, length: Int)

  fun onSegmentClosed(info: SegmentInfo)
}

class RecorderEngine(
  private val config: RecorderConfig,
  private val clock: Clock,
  private val segmentIdGenerator: SegmentIdGenerator,
  private val sink: SegmentSink,
) {
  var state: RecorderState = RecorderState.IDLE
    private set

  var pauseReason: InterruptionBefore? = null
    private set

  fun start(): Boolean = false

  fun pause(reason: InterruptionBefore = InterruptionBefore.PAUSE): Boolean = false

  fun resume(): Boolean = false

  fun stop(): Boolean = false

  fun onFocusLost(): Boolean = false

  fun onFocusGained(): Boolean = false

  fun onAudioFrame(bytes: ByteArray, length: Int) {}

  fun currentSegmentDurationMs(): Long = 0L
}
