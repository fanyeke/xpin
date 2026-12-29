package com.xpin.recording

/**
 * The microphone behind the capture thread. `AudioRecord` hides the difference between "we stopped
 * it" and "the device stopped delivering audio"; this seam makes that difference visible so a dead
 * capture thread can be handled (and tested on the JVM).
 */
interface AudioSource {
  /** Opens the microphone; throws when it cannot be started. */
  fun start()

  /** Blocking read of at most `buffer.size` bytes: >0 audio, 0 nothing yet, <0 a device error. */
  fun read(buffer: ByteArray): Int

  fun stop()

  fun release()
}

/** How one capture run ended. */
sealed interface CaptureOutcome {
  /** Stopped on purpose: pause, focus loss, service destroyed. */
  data object Stopped : CaptureOutcome

  /** The microphone returned a negative count; [code] is the value `read` returned. */
  data class DeviceError(val code: Int) : CaptureOutcome

  /** The microphone could not be opened or the audio handler threw; [message] is for the log. */
  data class Failed(val message: String) : CaptureOutcome
}

/**
 * One capture run: reads from the [sourceFactory] source while [shouldContinue] holds, hands each
 * chunk to [onFrame] and always stops and releases the source. The run ends on its own only when
 * the microphone reports an error or the audio handler throws, which is what makes it a capture
 * failure instead of a pause (issue #11 K3).
 */
class CapturePump(
  private val sourceFactory: () -> AudioSource,
  private val shouldContinue: () -> Boolean,
  private val onFrame: (ByteArray, Int) -> Unit,
  private val chunkBytes: Int = DEFAULT_CHUNK_BYTES,
) {
  fun run(): CaptureOutcome {
    val source = try {
      sourceFactory()
    } catch (e: Exception) {
      return CaptureOutcome.Failed(e.message ?: e.javaClass.simpleName)
    }
    val chunk = ByteArray(chunkBytes)
    return try {
      source.start()
      var outcome: CaptureOutcome = CaptureOutcome.Stopped
      while (shouldContinue()) {
        val read = source.read(chunk)
        if (read > 0) {
          onFrame(chunk, read)
        } else if (read < 0) {
          outcome = CaptureOutcome.DeviceError(read)
          break
        }
      }
      outcome
    } catch (e: Exception) {
      if (shouldContinue()) {
        CaptureOutcome.Failed(e.message ?: e.javaClass.simpleName)
      } else {
        CaptureOutcome.Stopped
      }
    } finally {
      try {
        source.stop()
      } catch (e: Exception) {
        // Already stopped from stopCapture().
      }
      source.release()
    }
  }

  companion object {
    const val DEFAULT_CHUNK_BYTES = 3_200 // 100 ms of PCM16 mono 16 kHz
  }
}
