package com.xpin.recording

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.AudioRecordingConfiguration
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.xpin.BuildConfig
import com.xpin.R
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Foreground `microphone` service: captures PCM16 mono 16 kHz through [RecorderEngine], writes WAV
 * segments to disk, uploads them over HTTP and keeps the status notification in sync.
 */
class RecorderService : Service() {

  companion object {
    private const val TAG = "XpinRecorder"
    private const val SEGMENTS_DIR = "segments"
    private const val QUEUE_DB = "queue.db"
    private const val CHANNEL_ID = "xpin_recorder"
    const val NOTIFICATION_ID = 3301
    private const val CAPTURE_CHUNK_BYTES = 3_200 // 100 ms of PCM16 mono 16 kHz
    private const val HEARTBEAT_MS = 5_000L
    private const val SYSTEM_PROBE_DELAY_MS = 300L
    private const val RECONCILE_INTERVAL_MS = 10 * 60 * 1000L
    private const val UPLOAD_DRAIN_MS = 2_000L

    /** How long the service waits for the queue before it lets go of itself (issue #27 N1/N2). */
    private const val DRAIN_TIMEOUT_MS = 30_000L

    const val ACTION_START = ServiceStarts.ACTION_START
    const val ACTION_PAUSE = ServiceStarts.ACTION_PAUSE
    const val ACTION_RESUME = ServiceStarts.ACTION_RESUME
    const val ACTION_STOP = ServiceStarts.ACTION_STOP
    const val ACTION_CONFIG_CHANGED = ServiceStarts.ACTION_CONFIG_CHANGED
    const val ACTION_PLAYBACK_STARTED = ServiceStarts.ACTION_PLAYBACK_STARTED
    const val ACTION_PLAYBACK_ENDED = ServiceStarts.ACTION_PLAYBACK_ENDED
  }

  private lateinit var settings: RecorderSettings
  private lateinit var store: SegmentStore
  private lateinit var stats: RecorderStats
  private lateinit var config: RecorderConfig
  private lateinit var queueDb: SqlDatabase
  private lateinit var queue: SegmentQueue
  private lateinit var queueUploader: QueueUploader
  private lateinit var gapLog: GapLog
  private lateinit var sessionWatch: SessionWatch
  private lateinit var statusClient: StatusClient
  private lateinit var reconciler: Reconciler
  private lateinit var uploadLoop: UploadLoop
  private lateinit var audioManager: AudioManager
  private lateinit var notificationManager: NotificationManager
  private lateinit var vadGate: VadGate
  private lateinit var keepAlive: KeepAliveCenter
  private lateinit var playbackGuard: PlaybackGuard

  private var engine: RecorderEngine? = null
  private var playbackActive = false
  private var isForeground = false
  private var localOnly = false
  private var permissionDenied = false
  private var systemCaptureState = SystemCaptureState.AVAILABLE
  private var recordingCallback: AudioManager.AudioRecordingCallback? = null
  private var systemProbeInFlight = false

  /** Audio session of our current live AudioRecord; null whenever capture has stopped. */
  @Volatile
  private var captureSessionId: Int? = null

  /**
   * Set while a 停止 is still flushing the last segments: the service keeps running (and keeps its
   * notification up, saying so) until the queue is empty or the wait is abandoned (issue #27 N1).
   */
  private var stopDrain: StopDrain? = null

  /** Set while a maintenance start is running: the service ends when its work is done (#27 N2). */
  @Volatile
  private var maintenance: MaintenanceRun? = null

  @Volatile
  private var capturing = false

  @Volatile
  private var captureThread: Thread? = null
  private var captureRecovery: CaptureRecovery? = null
  private var tickerRunning = false
  private var wakeLock: PowerManager.WakeLock? = null
  private var audioFocusRequest: AudioFocusRequest? = null

  private val captureLock = Any()

  @Volatile
  private var activeSource: AudioSource? = null

  private val mainHandler = Handler(Looper.getMainLooper())
  private val uploadExecutor = Executors.newSingleThreadExecutor()
  private var lastAliveAtMs = 0L
  private var lastReconcileAtMs = 0L
  private var connectivity: ConnectivityManager? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null

  private lateinit var sink: SegmentRecorder

  /** Wakes up at the stop deadline even when nothing else triggers an upload pass. */
  private val stopDeadline = Runnable { finishStopIfDrained() }

  /** Wakes up at the maintenance deadline for the same reason. */
  private val maintenanceDeadline = Runnable { finishMaintenanceIfDone() }

  private val focusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
    mainHandler.post { handleAudioFocusChange(focusChange) }
  }

  private val systemProbe = Runnable { resolveSystemProbe() }

  private val ticker = object : Runnable {
    override fun run() {
      if (!isForeground) {
        tickerRunning = false
        return
      }
      val activeState = engine?.state
      if (activeState == RecorderState.RECORDING || activeState == RecorderState.PAUSED) {
        if (!hasRecordPermission()) {
          handlePermissionLost()
        } else if (permissionDenied) {
          // Regrant only clears the permission barrier; it never auto-starts capture.
          clearPermissionBarrier()
        }
      }
      refreshForegroundUi()
      val state = engine?.state
      if (state == RecorderState.RECORDING || state == RecorderState.PAUSED) {
        val now = System.currentTimeMillis()
        if (now - lastAliveAtMs >= HEARTBEAT_MS) {
          lastAliveAtMs = now
          sessionWatch.markAlive(now)
        }
        mainHandler.postDelayed(this, 1_000L)
      } else {
        tickerRunning = false
      }
    }
  }

  override fun onCreate() {
    super.onCreate()
    RecorderRuntime.init(this)
    RecorderRuntime.markServiceActive(true)
    val kv: KeyValueStore = SharedPrefsKeyValueStore(this)
    settings = RecorderSettings(kv, BuildConfig.SEGMENT_DURATION_MS, KeystoreCipher())
    gapLog = GapLog(kv)
    sessionWatch = SessionWatch(kv)
    keepAlive = KeepAliveCenter(this)
    vadGate = VadGate(
      VadConfig(),
      SpeechDetectors.create(this),
      enabled = settings.vadEnabled(),
      onSpeakingChanged = { mainHandler.post { refreshForegroundUi() } },
    )
    store = SegmentStore(File(filesDir, SEGMENTS_DIR))
    stats = RecorderStats(kv)
    config = RecorderConfig(segmentDurationMs = settings.defaultSegmentDurationMs)
    val client = OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .build()
    val uploader = SegmentUploader(
      serverUrlProvider = { settings.serverUrl() },
      tokenProvider = { settings.token() },
      client = client,
    )
    queueDb = AndroidSqlDatabase(File(filesDir, QUEUE_DB))
    queue = SegmentQueue(queueDb)
    queueUploader = QueueUploader(
      queue = queue,
      uploader = uploader,
      clock = SystemWallClock,
      onUnauthorized = {
        Log.w(TAG, "upload rejected the token: the phone needs to be paired again")
        mainHandler.post { refreshForegroundUi() }
      },
      store = store,
    )
    statusClient = StatusClient({ settings.serverUrl() }, { settings.token() }, client)
    reconciler = Reconciler(queue, SystemWallClock, log = { message -> Log.d(TAG, message) })
    uploadLoop = UploadLoop(
      queue = queue,
      uploader = queueUploader,
      reconcileIfDue = { reconcileIfDue() },
      onStatusChanged = { mainHandler.post { onUploadPassFinished() } },
      wakeLater = { delayMs, task -> mainHandler.postDelayed(task, delayMs) },
      nowMs = { System.currentTimeMillis() },
      log = { message, error -> Log.e(TAG, message, error) },
      execute = { task -> uploadExecutor.execute(task) },
    )
    sink = SegmentRecorder(
      store = store,
      stats = stats,
      queue = queue,
      config = config,
      deviceId = { settings.deviceId() },
      nowMs = { System.currentTimeMillis() },
      onSegmentQueued = { scheduleUpload() },
      onStateChanged = { mainHandler.post { refreshForegroundUi() } },
      onGapRecorded = { gap -> reportGap(gap) },
      log = { message, error -> Log.e(TAG, message, error) },
    )
    QueueRecovery.recover(queue, store)
    audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val callback = object : AudioManager.AudioRecordingCallback() {
      override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>?) {
        mainHandler.post { handleSystemCaptureConfigs(configs) }
      }
    }
    recordingCallback = callback
    try {
      audioManager.registerAudioRecordingCallback(callback, mainHandler)
    } catch (e: Exception) {
      Log.w(TAG, "cannot register the audio recording callback", e)
      systemCaptureState = SystemCaptureState.UNKNOWN
    }
    createNotificationChannel()
    store.cleanupTempFiles()
    playbackGuard = PlaybackGuard { engine }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.getBooleanExtra(ServiceStarts.EXTRA_LOCAL_ONLY, false) == true) {
      localOnly = true
    }
    val start = ServiceStarts.of(intent?.action, intent?.getStringExtra(ServiceStarts.EXTRA_MODE))
    when (start) {
      ServiceStart.RECORD -> handleStart()
      ServiceStart.PAUSE -> handlePause()
      ServiceStart.RESUME -> handleResume()
      ServiceStart.STOP -> handleStop()
      ServiceStart.CONFIG_CHANGED -> handleConfigChanged()
      ServiceStart.PLAYBACK_STARTED -> handlePlaybackStarted()
      ServiceStart.PLAYBACK_ENDED -> handlePlaybackEnded()
      ServiceStart.MAINTENANCE -> handleMaintenance()
      ServiceStart.NOTHING -> finishIfNotForeground()
    }
    return START_NOT_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    // Order matters (issue #11 K1): capture and the upload thread stop before the SQLite queue
    // they still read is closed, otherwise the upload thread dies on a closed database.
    ServiceLifecycle(
      listOf(
        "ticker" to { stopTicker() },
        "capture" to { stopCapture() },
        "writer" to { if (::sink.isInitialized) sink.closeOpenWriter() },
        "audio-focus" to { abandonAudioFocus() },
        "wake-lock" to { releaseWakeLock() },
        "upload-executor" to { stopUploadExecutor() },
        "main-handler" to { mainHandler.removeCallbacksAndMessages(null) },
        "recording-callback" to { unregisterRecordingCallback() },
        "network-callback" to { unregisterNetworkCallback() },
        "queue-db" to { if (::queueDb.isInitialized) queueDb.close() },
      ),
      log = { message, error -> Log.w(TAG, message, error) },
    ).shutdown()
    RecorderRuntime.markServiceActive(false)
    super.onDestroy()
  }

  /**
   * The upload loop reads `queue.db`, so it has to be off the executor before the database closes.
   * It is asked to finish what it is doing instead of being interrupted: `shutdownNow()` killed the
   * last segment's PUT in flight and left it `pending` with no service left to retry it (#27 N1).
   */
  private fun stopUploadExecutor() {
    uploadExecutor.shutdown()
    try {
      if (!uploadExecutor.awaitTermination(UPLOAD_DRAIN_MS, TimeUnit.MILLISECONDS)) {
        Log.w(TAG, "the upload thread did not stop within ${UPLOAD_DRAIN_MS} ms")
        uploadExecutor.shutdownNow()
      }
    } catch (e: InterruptedException) {
      uploadExecutor.shutdownNow()
      Thread.currentThread().interrupt()
    }
  }

  private fun handleStart() {
    if (!hasRecordPermission()) {
      Log.w(TAG, "RECORD_AUDIO not granted, refusing to start")
      permissionDenied = true
      publishPermissionDenied()
      finishIfNotForeground()
      return
    }
    permissionDenied = false
    val existing = engine
    if (existing != null &&
      (existing.state == RecorderState.RECORDING || existing.state == RecorderState.PAUSED)
    ) {
      refreshForegroundUi()
      return
    }
    if (!localOnly) ensureNetworkCallback()
    val newEngine = RecorderEngine(
      config = config,
      clock = SystemWallClock,
      segmentIdGenerator = SegmentIdGenerator(settings.deviceId(), settings.nextBootSeq()),
      sink = sink,
      vad = vadGate,
    )
    val startedAtMs = System.currentTimeMillis()
    sessionWatch.beginSession(startedAtMs)?.let { gap ->
      gapLog.add(gap)
      if (!localOnly) {
        KeepAliveExecutor.execute { keepAlive.recordKilled(gap, startedAtMs) }
      }
    }
    newEngine.start()
    engine = newEngine
    systemProbeInFlight = false
    captureSessionId = null
    // A new recording supersedes a stop that is still flushing, and any maintenance run: neither
    // may stop the service once the user asked for audio again.
    stopDrain = null
    maintenance = null
    mainHandler.removeCallbacks(stopDeadline)
    mainHandler.removeCallbacks(maintenanceDeadline)
    captureRecovery = CaptureRecovery(
      engine = newEngine,
      onRestart = {
        acquireWakeLock()
        startCapture()
        scheduleSystemProbe()
        startTicker()
      },
      scheduleRestart = { delayMs, task -> mainHandler.postDelayed(task, delayMs) },
      onStateChanged = { mainHandler.post { refreshForegroundUi() } },
      permissionGranted = { hasRecordPermission() },
    )
    enterForeground()
    acquireWakeLock()
    requestAudioFocus()
    systemCaptureState = SystemCaptureState.AVAILABLE
    startCapture()
    scheduleSystemProbe()
    startTicker()
    if (!localOnly) scheduleUpload()
    refreshForegroundUi()
  }

  private fun scheduleSystemProbe() {
    mainHandler.removeCallbacks(systemProbe)
    mainHandler.postDelayed(systemProbe, SYSTEM_PROBE_DELAY_MS)
  }

  private fun clearPermissionBarrier() {
    permissionDenied = false
    engine?.onPermissionRestored()
  }

  private fun hasRecordPermission(): Boolean =
    checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

  private fun handlePause() {
    val current = engine
    if (current == null ||
      (current.state != RecorderState.RECORDING && current.state != RecorderState.PAUSED)
    ) {
      finishIfNotForeground()
      return
    }
    // A manual pause during capture backoff or a system/playback interruption wins over the
    // automatic reason and cancels any queued retry or pending system probe.
    systemProbeInFlight = false
    mainHandler.removeCallbacks(systemProbe)
    current.pause(InterruptionBefore.PAUSE)
    if (playbackActive) playbackGuard.onManualPause()
    captureRecovery?.onUserPaused()
    stopCapture()
    releaseWakeLock()
    refreshForegroundUi()
  }

  private fun handleResume() {
    val current = engine
    if (current == null || current.state != RecorderState.PAUSED) {
      finishIfNotForeground()
      return
    }
    if (!hasRecordPermission()) {
      handlePermissionLost()
      return
    }
    permissionDenied = false
    if (playbackActive) {
      // Never reopen the microphone while evidence audio is still playing; resume once it ends.
      playbackGuard.onResumeRequested()
      return
    }
    if (current.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
      // Explicit user retry: one bounded probe capture to obtain our own session/config. Only a
      // credible AVAILABLE signal from that probe clears the system block; never loop on silence.
      startSystemReleaseProbe()
      return
    }
    if (current.resume()) {
      resumePausedRecording()
    } else {
      if (!captureRecoveryResumed()) refreshForegroundUi()
    }
  }

  private fun startSystemReleaseProbe() {
    val current = engine ?: return
    if (!current.hasBlocker(InterruptionBefore.SYSTEM_SILENCED)) {
      if (current.resume()) resumePausedRecording() else refreshForegroundUi()
      return
    }
    if (systemProbeInFlight) return
    if (capturing) {
      // A capture is already running for this probe; just read the own-session config once.
      scheduleSystemProbe()
      return
    }
    systemProbeInFlight = true
    acquireWakeLock()
    startCapture()
    scheduleSystemProbe()
    startTicker()
    refreshForegroundUi()
  }

  /** Resumes capture after an explicit resume and reopens bootstrap resources. */
  private fun resumePausedRecording() {
    captureRecovery?.reset()
    acquireWakeLock()
    startCapture()
    scheduleSystemProbe()
    startTicker()
    refreshForegroundUi()
  }

  /**
   * Evidence playback started: pause an actively recording session so the speaker output is not
   * captured, and also block a queued capture retry while playback is active.
   */
  private fun handlePlaybackStarted() {
    if (engine == null) {
      finishIfNotForeground()
      return
    }
    playbackActive = true
    if (playbackGuard.onPlaybackStarted()) {
      stopCapture()
      releaseWakeLock()
    }
    refreshForegroundUi()
  }

  /**
   * Evidence playback ended, failed or was stopped: drop only the playback blocker, keep manual,
   * call, system and recovery blockers intact, and resume only when conditions allow.
   */
  private fun handlePlaybackEnded() {
    playbackActive = false
    val current = engine
    if (current == null) {
      finishIfNotForeground()
      return
    }
    val resumed = playbackGuard.onPlaybackEnded() || current.resumeIfUnblocked()
    if (resumed) {
      captureRecovery?.onExternalResume()
      acquireWakeLock()
      startCapture()
      scheduleSystemProbe()
      startTicker()
    } else {
      captureRecovery?.onBlockerChanged()
    }
    refreshForegroundUi()
  }

  private fun handleStop() {
    val current = engine
    if (current == null) {
      captureRecovery?.onCancelled()
      finishIfNotForeground()
      return
    }
    current.stop()
    captureRecovery?.onCancelled()
    sessionWatch.endSession()
    systemProbeInFlight = false
    mainHandler.removeCallbacks(systemProbe)
    val finalStatus = currentStatus()
    stopCapture()
    abandonAudioFocus()
    releaseWakeLock()
    stopTicker()
    RecorderRuntime.publish(finalStatus)
    if (localOnly) {
      // Local-only recording never uploads: stop immediately and remove the ongoing notification.
      if (isForeground) {
        stopForeground(STOP_FOREGROUND_REMOVE)
        isForeground = false
      }
      stopSelf()
      return
    }
    // The last segment is only queued at this point: the service stays up until the queue is
    // uploaded instead of taking the upload thread down with it (issue #27 N1).
    if (stopDrain == null) {
      stopDrain = StopDrain(DRAIN_TIMEOUT_MS, { System.currentTimeMillis() }, { message ->
        Log.w(TAG, message)
      }).also { it.begin() }
      // A row waiting out a backoff triggers no pass, so the deadline needs its own wake-up.
      mainHandler.postDelayed(stopDeadline, DRAIN_TIMEOUT_MS)
    }
    refreshForegroundUi()
    scheduleUpload()
    finishStopIfDrained()
  }

  /** One upload pass finished: refresh what is shown, then let a pending stop or maintenance go. */
  private fun onUploadPassFinished() {
    refreshForegroundUi()
    finishStopIfDrained()
    finishMaintenanceIfDone()
  }

  /**
   * After 停止 the service lives until the queue is empty, and no longer than [DRAIN_TIMEOUT_MS]:
   * a segment that cannot be uploaded stays queued for the next run instead of holding the service.
   */
  private fun finishStopIfDrained() {
    val drain = stopDrain ?: return
    val pending = queue.pendingCount()
    if (drain.shouldStay(pending)) {
      refreshForegroundUi()
      return
    }
    stopDrain = null
    mainHandler.removeCallbacks(stopDeadline)
    if (isForeground) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      isForeground = false
    }
    stopSelf()
  }

  private fun handleConfigChanged() {
    if (!isForeground) {
      finishIfNotForeground()
      return
    }
    if (!hasRecordPermission() && engine != null) {
      handlePermissionLost()
    } else if (permissionDenied && hasRecordPermission()) {
      clearPermissionBarrier()
    }
    if (!localOnly) {
      queueUploader.clearUnauthorized()
      scheduleUpload()
    }
    vadGate.enabled = settings.vadEnabled()
    handleSystemCaptureConfigs(null)
    refreshForegroundUi()
  }

  /**
   * A closed gap goes into the local log, and a capture thread that died — the only source of a
   * focus-loss gap — is reported to the computer once as a `gap` health event (docs/04 3.5).
   */
  private fun reportGap(gap: GapRecord) {
    gapLog.add(gap)
    if (!localOnly && gap.reason == GapReason.FOCUS_LOSS) {
      KeepAliveExecutor.execute { keepAlive.recordGap(gap, gap.startedAtMs) }
    }
  }

  private fun finishIfNotForeground() {
    if (!isForeground) {
      stopSelf()
    }
  }

  private fun enterForeground() {
    val notification = buildNotification(currentStatus())
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    isForeground = true
  }

  private fun handleAudioFocusChange(focusChange: Int) {
    val current = engine ?: return
    if (focusChange <= 0) {
      val changed = current.onFocusLost()
      if (changed) {
        stopCapture()
        releaseWakeLock()
      }
      refreshForegroundUi()
    } else {
      if (current.onFocusGained()) {
        captureRecovery?.onExternalResume()
        acquireWakeLock()
        startCapture()
        scheduleSystemProbe()
        startTicker()
        refreshForegroundUi()
      } else {
        captureRecovery?.onBlockerChanged()
        refreshForegroundUi()
      }
    }
  }

  private fun requestAudioFocus(): Boolean {
    return if (Build.VERSION.SDK_INT >= 26) {
      val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attributes)
        .setAcceptsDelayedFocusGain(false)
        .setOnAudioFocusChangeListener(focusListener, mainHandler)
        .build()
      audioFocusRequest = request
      audioManager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    } else {
      @Suppress("DEPRECATION")
      audioManager.requestAudioFocus(
        focusListener,
        AudioManager.STREAM_MUSIC,
        AudioManager.AUDIOFOCUS_GAIN,
      ) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }
  }

  private fun abandonAudioFocus() {
    if (Build.VERSION.SDK_INT >= 26) {
      audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
      audioFocusRequest = null
    } else {
      @Suppress("DEPRECATION")
      audioManager.abandonAudioFocus(focusListener)
    }
  }

  private fun acquireWakeLock() {
    if (wakeLock == null) {
      val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = powerManager
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "xpin:recorder")
        .apply { setReferenceCounted(false) }
    }
    wakeLock?.acquire()
  }

  private fun releaseWakeLock() {
    wakeLock?.let { if (it.isHeld) it.release() }
  }

  private fun startCapture() {
    synchronized(captureLock) {
      if (capturing) return
      capturing = true
      val thread = Thread({ runCapture() }, "xpin-capture")
      captureThread = thread
      thread.start()
    }
  }

  private fun stopCapture() {
    val thread: Thread?
    synchronized(captureLock) {
      capturing = false
      captureSessionId = null
      thread = captureThread
      captureThread = null
    }
    activeSource?.let { source ->
      try {
        source.stop()
      } catch (e: Exception) {
        Log.w(TAG, "stopping the microphone failed", e)
      }
    }
    if (thread != null && thread !== Thread.currentThread()) {
      try {
        thread.join(1_500L)
      } catch (e: InterruptedException) {
        Thread.currentThread().interrupt()
      }
    }
  }

  /** One capture run; a run that ends on its own leaves the recording paused and restarts later. */
  private fun runCapture() {
    val self = Thread.currentThread()
    val outcome = CapturePump(
      sourceFactory = {
        AudioRecordSource(config.sampleRateHz, config.bytesPerSecond) { sessionId ->
          captureSessionId = sessionId
        }.also { activeSource = it }
      },
      shouldContinue = { capturing },
      onFrame = { bytes, length -> engine?.onAudioFrame(bytes, length) },
      chunkBytes = CAPTURE_CHUNK_BYTES,
    ).run()
    captureSessionId = null
    activeSource = null
    synchronized(captureLock) {
      if (captureThread === self) {
        captureThread = null
        capturing = false
      }
    }
    if (outcome != CaptureOutcome.Stopped) {
      Log.e(TAG, "capture ended on its own: $outcome")
      mainHandler.post { handleCaptureFailed(outcome) }
    }
  }

  /**
   * docs/04 3.5: an `AudioRecord` error pauses the recording, shows it in the notification and
   * schedules a restart, so the service never keeps claiming "录音中" with a dead capture thread.
   */
  private fun handleCaptureFailed(outcome: CaptureOutcome) {
    val recovery = captureRecovery
    val current = engine
    if (recovery == null || current == null) {
      refreshForegroundUi()
      return
    }
    val scheduled = recovery.onCaptureFailed()
    Log.w(
      TAG,
      "capture failure ($outcome) paused the recording: " +
        if (scheduled) "restart scheduled" else "no restart (${recovery.restartsUsed} used)",
    )
    if (scheduled) {
      // The gap the pause opened is only known to be closed once the restart has run; the sink
      // reports it to the computer then.
      refreshForegroundUi()
    }
  }

  private fun startTicker() {
    if (tickerRunning) return
    tickerRunning = true
    mainHandler.postDelayed(ticker, 1_000L)
  }

  private fun stopTicker() {
    tickerRunning = false
    mainHandler.removeCallbacks(ticker)
  }

  private fun ensureNetworkCallback() {
    if (localOnly || connectivity != null) return
    registerNetworkCallback()
  }

  private fun unregisterRecordingCallback() {
    val callback = recordingCallback ?: return
    try {
      if (::audioManager.isInitialized) {
        audioManager.unregisterAudioRecordingCallback(callback)
      }
    } catch (e: Exception) {
      Log.w(TAG, "unregistering the audio recording callback failed", e)
    }
    recordingCallback = null
  }

  @Suppress("NewApi")
  private fun clientSilencedOrNull(
    config: AudioRecordingConfiguration,
    supported: Boolean,
  ): Boolean? = if (supported) config.isClientSilenced else null

  private fun probeSystemCaptureConfigs(
    configs: MutableList<AudioRecordingConfiguration>?,
  ): SystemCaptureState {
    return try {
      val active = configs ?: audioManager.activeRecordingConfigurations
      val supported = Build.VERSION.SDK_INT >= 29
      val ownSessionId = captureSessionId
      val mapped = active.map { config ->
        val isOwnSession = ownSessionId != null && config.clientAudioSessionId == ownSessionId
        OwnAudioRecordingConfig(
          clientAudioSessionId = config.clientAudioSessionId,
          // Never inspect isClientSilenced on other apps' sessions.
          clientSilenced = if (isOwnSession) clientSilencedOrNull(config, supported) else null,
        )
      }
      val muted = audioManager.isMicrophoneMute
      SystemCaptureEvaluator.evaluate(
        SystemCaptureSignals(
          ownSessionId = ownSessionId,
          activeConfigurations = mapped,
          microphoneMute = muted,
          clientSilencedSupported = supported,
        ),
      )
    } catch (e: Exception) {
      Log.w(TAG, "reading the system capture state failed", e)
      SystemCaptureState.UNKNOWN
    }
  }

  private fun handleSystemCaptureConfigs(configs: MutableList<AudioRecordingConfiguration>?) {
    // Without our own live session, callbacks only describe other apps or our stopped record;
    // never turn that into AVAILABLE or a new blocker.
    if (captureSessionId == null &&
      !systemProbeInFlight &&
      engine?.state != RecorderState.RECORDING
    ) {
      return
    }
    applySystemCapture(probeSystemCaptureConfigs(configs), explicitProbe = false)
  }

  private fun resolveSystemProbe() {
    if (!isForeground) {
      systemProbeInFlight = false
      return
    }
    val explicitProbe = systemProbeInFlight
    systemProbeInFlight = false
    applySystemCapture(probeSystemCaptureConfigs(null), explicitProbe)
  }

  private fun applySystemCapture(signal: SystemCaptureState, explicitProbe: Boolean) {
    val current = engine
    systemCaptureState = signal
    if (current == null) {
      systemProbeInFlight = false
      refreshForegroundUi()
      return
    }
    val before = current.state
    val changed = current.applySystemCapture(signal)
    when (signal) {
      SystemCaptureState.SILENCED -> {
        if (explicitProbe || systemProbeInFlight || (changed && before == RecorderState.RECORDING)) {
          stopCapture()
          releaseWakeLock()
        }
        refreshForegroundUi()
      }
      SystemCaptureState.UNKNOWN -> {
        // Unknown/unsupported is advisory only. It never pauses an active capture; an explicit
        // one-shot probe stops if it cannot obtain a credible own-session release result.
        if (explicitProbe) {
          stopCapture()
          releaseWakeLock()
        }
        refreshForegroundUi()
      }
      SystemCaptureState.AVAILABLE -> {
        if (explicitProbe) {
          val resumed = !current.hasBlocker(InterruptionBefore.SYSTEM_SILENCED) && current.resume()
          if (resumed) {
            captureRecovery?.reset()
            acquireWakeLock()
            startCapture()
            startTicker()
          } else {
            stopCapture()
            releaseWakeLock()
            captureRecovery?.onBlockerChanged()
          }
          refreshForegroundUi()
        } else if (changed) {
          if (current.resumeIfUnblocked()) {
            captureRecovery?.onExternalResume()
            acquireWakeLock()
            startCapture()
            scheduleSystemProbe()
            startTicker()
          } else {
            captureRecovery?.onBlockerChanged()
          }
          refreshForegroundUi()
        } else {
          refreshForegroundUi()
        }
      }
    }
  }

  private fun handlePermissionLost() {
    val current = engine
    val newlyBlocked = current != null && !current.hasBlocker(InterruptionBefore.PERMISSION)
    permissionDenied = true
    if (current != null && newlyBlocked) {
      systemProbeInFlight = false
      mainHandler.removeCallbacks(systemProbe)
      current.onPermissionLost()
      captureRecovery?.onCancelled()
      stopCapture()
      releaseWakeLock()
    }
    refreshForegroundUi()
  }

  private fun publishPermissionDenied() {
    val status = StatusSnapshot.build(
      engine = null,
      stats = stats,
      queue = queue,
      settings = settings,
      gapLog = gapLog,
      unauthorized = queueUploader.unauthorized,
      nowMs = System.currentTimeMillis(),
      signal = sink.signal,
      permissionDenied = true,
      systemCapture = systemCaptureState,
    )
    RecorderRuntime.publish(status)
  }

  private fun captureRecoveryResumed(): Boolean {
    val resumed = captureRecovery?.onBlockerChanged() == true
    if (resumed) refreshForegroundUi()
    return resumed
  }

  /**
   * When the network comes back, backed-off rows become due at once so a segment recorded offline
   * goes up as soon as the phone is online again instead of waiting out a 10 minute backoff.
   */
  private fun registerNetworkCallback() {
    if (localOnly) return
    val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    connectivity = manager
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: android.net.Network) {
        try {
          val now = System.currentTimeMillis()
          queue.acceleratePending(now)
          lastReconcileAtMs = 0L
          scheduleUpload()
        } catch (e: Exception) {
          Log.w(TAG, "network callback failed", e)
        }
      }
    }
    networkCallback = callback
    try {
      manager.registerDefaultNetworkCallback(callback)
    } catch (e: Exception) {
      Log.w(TAG, "cannot register the network callback", e)
    }
  }

  private fun unregisterNetworkCallback() {
    val manager = connectivity ?: return
    val callback = networkCallback ?: return
    try {
      manager.unregisterNetworkCallback(callback)
    } catch (e: Exception) {
      Log.w(TAG, "unregistering the network callback failed", e)
    }
    networkCallback = null
  }

  private fun scheduleUpload() {
    if (localOnly) return
    uploadLoop.request()
  }

  /**
   * The app came back to the foreground while paired (issue #27 N2): upload what is queued and ask
   * the computer once about today and yesterday, without capturing audio and without the recording
   * notification. The service stops itself as soon as that is done, so nothing stays resident.
   */
  private fun handleMaintenance() {
    if (localOnly) {
      finishIfNotForeground()
      return
    }
    ensureNetworkCallback()
    if (engine != null || stopDrain != null || maintenance != null) {
      // A recording — or a stop that is still flushing, or a run already under way — owns the
      // service: just nudge the queue.
      scheduleUpload()
      return
    }
    // A maintenance start is the user opening the app: audit even if the ten minute window is not
    // up, otherwise a day deleted while the phone was recording would wait to be cleaned.
    lastReconcileAtMs = 0L
    maintenance = MaintenanceRun(
      DRAIN_TIMEOUT_MS,
      { System.currentTimeMillis() },
      { message -> Log.w(TAG, message) },
    )
    scheduleUpload()
    mainHandler.postDelayed(maintenanceDeadline, DRAIN_TIMEOUT_MS)
    finishMaintenanceIfDone()
  }

  /** A maintenance start has nothing left to do: let go of the service. */
  private fun finishMaintenanceIfDone() {
    val run = maintenance ?: return
    if (queueUploader.unauthorized) {
      // A stale token: neither the queue nor the reconcile can move until the phone pairs again.
      finishMaintenance()
      return
    }
    if (run.shouldStay(queue.pendingCount())) return
    finishMaintenance()
  }

  private fun finishMaintenance() {
    maintenance = null
    mainHandler.removeCallbacks(maintenanceDeadline)
    stopSelf()
  }

  /**
   * With the queue empty and a paired token, asks the computer what it actually holds for today
   * and yesterday and repairs the difference: missing segments go back into the queue, uploaded
   * WAVs older than the retention window are deleted. Runs at most every ten minutes, unless a
   * maintenance start reset the window.
   */
  private fun reconcileIfDue() {
    try {
      reconcileOnce()
    } finally {
      // A maintenance run ends once it has had its answer, whatever the answer was.
      maintenance?.reconcileFinished()
    }
  }

  private fun reconcileOnce() {
    val now = System.currentTimeMillis()
    if (now - lastReconcileAtMs < RECONCILE_INTERVAL_MS) return
    if (!settings.isPaired()) return
    lastReconcileAtMs = now
    val retentionMs = Reconciler.retentionMsFromHours(settings.cleanupAfterHours())
    for (offset in 0..1) {
      val startedAt = now - offset * 24L * 60L * 60L * 1000L
      val day = TimeFormats.dayKey(startedAt)
      when (val result = statusClient.fetch(day)) {
        is StatusResult.Loaded -> {
          try {
            val report = reconciler.reconcile(day, result, retentionMs)
            if (report.requeued.isNotEmpty()) scheduleUpload()
          } catch (e: Exception) {
            Log.w(TAG, "reconcile failed for $day", e)
          }
        }
        StatusResult.Unauthorized -> {
          if (!queueUploader.unauthorized) {
            queueUploader.markUnauthorizedByServer()
          }
          return
        }
        else -> return
      }
    }
  }

  private fun currentStatus(): RecorderStatus = StatusSnapshot.build(
    engine = engine,
    stats = stats,
    queue = queue,
    settings = settings,
    gapLog = gapLog,
    unauthorized = queueUploader.unauthorized,
    nowMs = System.currentTimeMillis(),
    signal = sink.signal,
    recoveryFailed = captureRecovery?.recoveryFailed == true,
    permissionDenied = permissionDenied,
    systemCapture = systemCaptureState,
  )

  private fun refreshForegroundUi() {
    if (!isForeground) return
    val status = currentStatus()
    try {
      notificationManager.notify(NOTIFICATION_ID, buildNotification(status))
    } catch (e: Exception) {
      Log.e(TAG, "notification update failed", e)
    }
    RecorderRuntime.publish(status)
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= 26) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "${NotificationBrand.NAME} 录音",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "前台录音服务的常驻通知"
        setShowBadge(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      notificationManager.createNotificationChannel(channel)
    }
  }

  private fun buildNotification(status: RecorderStatus): Notification {
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    fun actionIntent(action: String, requestCode: Int): PendingIntent {
      val intent = Intent(this, RecorderService::class.java)
        .setAction(action)
        .putExtra(ServiceStarts.EXTRA_LOCAL_ONLY, localOnly)
      return PendingIntent.getService(
        this,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
    val stopIntent = actionIntent(ACTION_STOP, 2)
    val toggleIntent = if (status.state == RecorderState.RECORDING) {
      actionIntent(ACTION_PAUSE, 3)
    } else {
      actionIntent(ACTION_RESUME, 4)
    }
    val toggleLabel = when {
      status.state == RecorderState.RECORDING -> "暂停"
      status.recoveryFailed -> "重试"
      else -> "继续"
    }
    val contentIntent = PendingIntent.getActivity(
      this,
      1,
      packageManager.getLaunchIntentForPackage(packageName) ?: Intent(),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    builder
      .setSmallIcon(R.drawable.ic_neko_notification)
      .setContentTitle(RecorderNotice.title(status))
      .setContentText(
        RecorderNotice.content(
          status,
          if (stopDrain == null) null else status.pendingUploads,
          localOnly = localOnly,
        ),
      )
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(Notification.CATEGORY_SERVICE)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setContentIntent(contentIntent)
      .addAction(
        Notification.Action.Builder(
          Icon.createWithResource(this, R.drawable.ic_neko_notification),
          toggleLabel,
          toggleIntent,
        ).build(),
      )
      .addAction(
        Notification.Action.Builder(
          Icon.createWithResource(this, R.drawable.ic_neko_notification),
          "停止",
          stopIntent,
        ).build(),
      )
    if (Build.VERSION.SDK_INT < 26) {
      @Suppress("DEPRECATION")
      builder.setPriority(Notification.PRIORITY_LOW)
    }
    return builder.build()
  }
}
