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
    private const val RECONCILE_INTERVAL_MS = 10 * 60 * 1000L
    private const val UPLOAD_DRAIN_MS = 2_000L

    const val ACTION_START = "com.xpin.recording.action.START"
    const val ACTION_PAUSE = "com.xpin.recording.action.PAUSE"
    const val ACTION_RESUME = "com.xpin.recording.action.RESUME"
    const val ACTION_STOP = "com.xpin.recording.action.STOP"
    const val ACTION_CONFIG_CHANGED = "com.xpin.recording.action.CONFIG_CHANGED"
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

  private var engine: RecorderEngine? = null
  private var currentWriter: WavWriter? = null
  private var isForeground = false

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

  private val sink = object : SegmentSink {
    override fun onSegmentStarted(info: SegmentInfo) {
      // A segment opens on VAD speech (or on the first frame with VAD off): the self-check reads
      // this to tell "nothing to write" from "speech but nothing written".
      stats.markSpeechAt(System.currentTimeMillis())
      try {
        currentWriter = WavWriter(
          store.tempFile(info.segmentId),
          config.sampleRateHz,
          config.channels,
          config.bitsPerSample,
        )
      } catch (e: Exception) {
        Log.e(TAG, "cannot open segment ${info.segmentId}", e)
        currentWriter = null
      }
    }

    override fun onAudio(bytes: ByteArray, offset: Int, length: Int) {
      try {
        currentWriter?.write(bytes, offset, length)
      } catch (e: Exception) {
        Log.e(TAG, "write audio failed", e)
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
          Log.e(TAG, "close wav failed for ${info.segmentId}", e)
        }
      }
      val hasAudio = writer != null && writer.bytesWritten > 0L
      if (closedOk && hasAudio) {
        try {
          store.finalizeSegment(info, settings.deviceId())
          stats.addRecordedMs(System.currentTimeMillis(), info.durationMs)
          enqueueSegment(info)
        } catch (e: Exception) {
          Log.e(TAG, "finalize segment ${info.segmentId} failed", e)
        }
        scheduleUpload()
      } else {
        store.tempFile(info.segmentId).delete()
      }
      mainHandler.post { refreshForegroundUi() }
    }

    /** A burst shorter than the VAD minimum: drop the file instead of queueing it. */
    override fun onSegmentDiscarded(info: SegmentInfo) {
      val writer = currentWriter
      currentWriter = null
      try {
        writer?.close()
      } catch (e: Exception) {
        Log.w(TAG, "closing a discarded segment failed", e)
      }
      store.tempFile(info.segmentId).delete()
      Log.d(TAG, "discarded ${info.durationMs} ms segment ${info.segmentId}")
    }

    override fun onGap(gap: GapRecord) {
      gapLog.add(gap)
      if (gap.reason == GapReason.FOCUS_LOSS) {
        // A capture thread that died is the only source of a focus-loss gap: report it once the
        // restart closed it, so the computer sees "未录：原因" (docs/04 3.5).
        KeepAliveExecutor.execute { keepAlive.recordGap(gap, gap.startedAtMs) }
      }
      mainHandler.post { refreshForegroundUi() }
    }
  }

  private val focusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
    mainHandler.post { handleAudioFocusChange(focusChange) }
  }

  private val ticker = object : Runnable {
    override fun run() {
      if (!isForeground) {
        tickerRunning = false
        return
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
    val kv: KeyValueStore = SharedPrefsKeyValueStore(this)
    settings = RecorderSettings(kv, BuildConfig.SEGMENT_DURATION_MS, KeystoreCipher())
    gapLog = GapLog(kv)
    sessionWatch = SessionWatch(kv)
    keepAlive = KeepAliveCenter(this)
    vadGate = VadGate(VadConfig(), SpeechDetectors.create(this), enabled = settings.vadEnabled())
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
    queueUploader = QueueUploader(queue, uploader, SystemWallClock) {
      Log.w(TAG, "upload rejected the token: the phone needs to be paired again")
      mainHandler.post { refreshForegroundUi() }
    }
    statusClient = StatusClient({ settings.serverUrl() }, { settings.token() }, client)
    reconciler = Reconciler(queue, SystemWallClock, log = { message -> Log.d(TAG, message) })
    uploadLoop = UploadLoop(
      queue = queue,
      uploader = queueUploader,
      reconcileIfDue = { reconcileIfDue() },
      onStatusChanged = { mainHandler.post { refreshForegroundUi() } },
      wakeLater = { delayMs, task -> mainHandler.postDelayed(task, delayMs) },
      nowMs = { System.currentTimeMillis() },
      log = { message, error -> Log.e(TAG, message, error) },
      execute = { task -> uploadExecutor.execute(task) },
    )
    QueueRecovery.recover(queue, store)
    registerNetworkCallback()
    audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    createNotificationChannel()
    store.cleanupTempFiles()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_START -> handleStart()
      ACTION_PAUSE -> handlePause()
      ACTION_RESUME -> handleResume()
      ACTION_STOP -> handleStop()
      ACTION_CONFIG_CHANGED -> handleConfigChanged()
      else -> finishIfNotForeground()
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
        "writer" to { closeCurrentWriter() },
        "audio-focus" to { abandonAudioFocus() },
        "wake-lock" to { releaseWakeLock() },
        "upload-executor" to { stopUploadExecutor() },
        "main-handler" to { mainHandler.removeCallbacksAndMessages(null) },
        "network-callback" to { unregisterNetworkCallback() },
        "queue-db" to { if (::queueDb.isInitialized) queueDb.close() },
      ),
      log = { message, error -> Log.w(TAG, message, error) },
    ).shutdown()
    super.onDestroy()
  }

  private fun closeCurrentWriter() {
    try {
      currentWriter?.close()
    } catch (e: Exception) {
      Log.w(TAG, "closing open writer on destroy failed", e)
    }
    currentWriter = null
  }

  /** The upload loop reads `queue.db`, so it has to be off the executor before the database closes. */
  private fun stopUploadExecutor() {
    uploadExecutor.shutdownNow()
    try {
      if (!uploadExecutor.awaitTermination(UPLOAD_DRAIN_MS, TimeUnit.MILLISECONDS)) {
        Log.w(TAG, "the upload thread did not stop within ${UPLOAD_DRAIN_MS} ms")
      }
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }

  private fun handleStart() {
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      Log.w(TAG, "RECORD_AUDIO not granted, refusing to start")
      finishIfNotForeground()
      return
    }
    val existing = engine
    if (existing != null &&
      (existing.state == RecorderState.RECORDING || existing.state == RecorderState.PAUSED)
    ) {
      refreshForegroundUi()
      return
    }
    val newEngine = RecorderEngine(
      config = config,
      clock = SystemWallClock,
      segmentIdGenerator = SegmentIdGenerator(settings.deviceId(), settings.nextBootSeq()),
      sink = sink,
      vad = vadGate,
    )
    val startedAtMs = System.currentTimeMillis()
    sessionWatch.beginSession(startedAtMs)?.let { gap ->
      // v0.1.2 already logged the gap; v0.1.9 also reports it to the computer as a health event.
      gapLog.add(gap)
      KeepAliveExecutor.execute { keepAlive.recordKilled(gap, startedAtMs) }
    }
    newEngine.start()
    engine = newEngine
    captureRecovery = CaptureRecovery(
      engine = newEngine,
      onRestart = {
        acquireWakeLock()
        startCapture()
        startTicker()
      },
      scheduleRestart = { delayMs, task -> mainHandler.postDelayed(task, delayMs) },
      onStateChanged = { mainHandler.post { refreshForegroundUi() } },
    )
    enterForeground()
    acquireWakeLock()
    requestAudioFocus()
    startCapture()
    startTicker()
    scheduleUpload()
    refreshForegroundUi()
  }

  private fun handlePause() {
    val current = engine
    if (current == null || current.state != RecorderState.RECORDING) {
      finishIfNotForeground()
      return
    }
    current.pause(InterruptionBefore.PAUSE)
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
    current.resume()
    captureRecovery?.reset()
    acquireWakeLock()
    startCapture()
    startTicker()
    refreshForegroundUi()
  }

  private fun handleStop() {
    val current = engine
    if (current == null) {
      finishIfNotForeground()
      return
    }
    current.stop()
    sessionWatch.endSession()
    val finalStatus = currentStatus()
    stopCapture()
    abandonAudioFocus()
    releaseWakeLock()
    stopTicker()
    if (isForeground) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      isForeground = false
    }
    RecorderRuntime.publish(finalStatus)
    engine = null
    stopSelf()
  }

  private fun handleConfigChanged() {
    if (!isForeground) {
      finishIfNotForeground()
      return
    }
    queueUploader.clearUnauthorized()
    vadGate.enabled = settings.vadEnabled()
    scheduleUpload()
  }

  /** Adds a freshly closed segment to the durable queue; the upload thread drains it later. */
  private fun enqueueSegment(info: SegmentInfo) {
    queue.enqueue(
      QueueEntry(
        segmentId = info.segmentId,
        deviceId = settings.deviceId(),
        wavPath = store.wavFile(info.segmentId).absolutePath,
        startedAtMs = info.startedAtMs,
        durationMs = info.durationMs,
        prevGapMs = info.prevGapMs,
        interruptionBefore = info.interruptionBefore.wire,
        trigger = "continuous",
        status = QueueStatus.PENDING,
        attempts = 0,
        nextAttemptAtMs = 0L,
        lastError = null,
        uploadedAtMs = null,
      ),
    )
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
      if (current.onFocusLost()) {
        stopCapture()
        releaseWakeLock()
        refreshForegroundUi()
      }
    } else if (current.onFocusGained()) {
      acquireWakeLock()
      startCapture()
      startTicker()
      refreshForegroundUi()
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
        AudioRecordSource(config.sampleRateHz, config.bytesPerSecond).also { activeSource = it }
      },
      shouldContinue = { capturing },
      onFrame = { bytes, length -> engine?.onAudioFrame(bytes, length) },
      chunkBytes = CAPTURE_CHUNK_BYTES,
    ).run()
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

  /**
   * When the network comes back, backed-off rows become due at once so a segment recorded offline
   * goes up as soon as the phone is online again instead of waiting out a 10 minute backoff.
   */
  private fun registerNetworkCallback() {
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
    uploadLoop.request()
  }

  /**
   * With the queue empty and a paired token, asks the computer what it actually holds for today
   * and yesterday and repairs the difference: missing segments go back into the queue, uploaded
   * WAVs older than the retention window are deleted. Runs at most every ten minutes.
   */
  private fun reconcileIfDue() {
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

  private fun currentStatus(): RecorderStatus {
    val current = engine
    val now = System.currentTimeMillis()
    val openMs = current?.currentSegmentDurationMs() ?: 0L
    return RecorderStatus(
      state = current?.state ?: RecorderState.IDLE,
      pauseReason = current?.pauseReason,
      todayRecordedMs = stats.todayRecordedMs(now) + openMs,
      pendingUploads = queue.pendingCount(),
      uploadedCount = store.uploadedCount(),
      needsPairing = (settings.serverUrl().isNotBlank() && !settings.isPaired()) ||
        queueUploader.unauthorized,
      recentGaps = gapLog.recent(5),
    )
  }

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
        "录音状态",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "前台录音服务的常驻通知"
        setShowBadge(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      notificationManager.createNotificationChannel(channel)
    }
  }

  private fun notificationTitle(status: RecorderStatus): String = when (status.state) {
    RecorderState.RECORDING -> "录音中"
    RecorderState.PAUSED ->
      if (status.pauseReason == InterruptionBefore.CALL) "来电暂停" else "已暂停"
    RecorderState.STOPPED -> "已停止"
    RecorderState.IDLE -> "未录音"
  }

  private fun buildNotification(status: RecorderStatus): Notification {
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val stopIntent = PendingIntent.getService(
      this,
      2,
      Intent(this, RecorderService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val contentIntent = PendingIntent.getActivity(
      this,
      1,
      packageManager.getLaunchIntentForPackage(packageName) ?: Intent(),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    builder
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(notificationTitle(status))
      .setContentText(
        "已录 ${TimeFormats.formatDuration(status.todayRecordedMs)} · 待上传 ${status.pendingUploads} 段",
      )
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(Notification.CATEGORY_SERVICE)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setContentIntent(contentIntent)
      .addAction(
        Notification.Action.Builder(
          Icon.createWithResource(this, R.drawable.ic_notification),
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
