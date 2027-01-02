package com.xpin.recording

/** What one start command asks [RecorderService] to do. */
enum class ServiceStart {
  RECORD,
  PAUSE,
  RESUME,
  STOP,
  CONFIG_CHANGED,

  /** Evidence playback began: pause an actively recording session so the speaker is not recorded. */
  PLAYBACK_STARTED,

  /** Evidence playback stopped, failed or finished: resume only a playback pause, never a manual one. */
  PLAYBACK_ENDED,

  /** Upload the queue and reconcile once, then let the service go (issue #27 N2). */
  MAINTENANCE,

  /** An intent the service does not know: it only stops itself when nothing else is running. */
  NOTHING,
}

/**
 * Reads a start command's action and its `mode` extra. Pure, so the JVM test pins the rule that a
 * maintenance start can never be taken for a recording start.
 */
object ServiceStarts {
  const val EXTRA_MODE = "mode"
  const val EXTRA_LOCAL_ONLY = "local_only"
  const val MODE_MAINTENANCE = "maintenance"

  const val ACTION_START = "com.xpin.recording.action.START"
  const val ACTION_PAUSE = "com.xpin.recording.action.PAUSE"
  const val ACTION_RESUME = "com.xpin.recording.action.RESUME"
  const val ACTION_STOP = "com.xpin.recording.action.STOP"
  const val ACTION_CONFIG_CHANGED = "com.xpin.recording.action.CONFIG_CHANGED"
  const val ACTION_PLAYBACK_STARTED = "com.xpin.recording.action.PLAYBACK_STARTED"
  const val ACTION_PLAYBACK_ENDED = "com.xpin.recording.action.PLAYBACK_ENDED"

  /** The mode wins over the action, so a maintenance intent with any action stays maintenance. */
  fun of(action: String?, mode: String?): ServiceStart {
    if (mode == MODE_MAINTENANCE) return ServiceStart.MAINTENANCE
    return when (action) {
      ACTION_START -> ServiceStart.RECORD
      ACTION_PAUSE -> ServiceStart.PAUSE
      ACTION_RESUME -> ServiceStart.RESUME
      ACTION_STOP -> ServiceStart.STOP
      ACTION_CONFIG_CHANGED -> ServiceStart.CONFIG_CHANGED
      ACTION_PLAYBACK_STARTED -> ServiceStart.PLAYBACK_STARTED
      ACTION_PLAYBACK_ENDED -> ServiceStart.PLAYBACK_ENDED
      else -> ServiceStart.NOTHING
    }
  }

  /** True when this start drives the microphone; a maintenance start only uploads and reconciles. */
  fun startsCapture(start: ServiceStart): Boolean =
    start == ServiceStart.RECORD || start == ServiceStart.RESUME
}
