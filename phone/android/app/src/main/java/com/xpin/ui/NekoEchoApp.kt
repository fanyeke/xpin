package com.xpin.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.xpin.chat.ChatStreamingClient
import com.xpin.modelconfig.AndroidModelConfig
import com.xpin.recording.RecorderRuntime
import com.xpin.recording.RecorderService
import com.xpin.recording.RecorderState
import com.xpin.recording.RecorderStatus
import com.xpin.recording.ServiceStarts
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val NekoStateSaver = Saver<NekoUiState, String>(
    save = { it.encodeToJson() },
    restore = { saved -> runCatching { NekoUiState.decodeFromJson(saved) }.getOrNull() },
)

private fun hasMicrophonePermission(context: Context): Boolean =
    context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

private fun sendRecorderCommand(context: Context, action: String, foreground: Boolean = false) {
    val intent = Intent(context, RecorderService::class.java)
        .setAction(action)
        .putExtra(ServiceStarts.EXTRA_LOCAL_ONLY, true)
    if (foreground && Build.VERSION.SDK_INT >= 26) {
        context.startForegroundService(intent)
    } else {
        context.startService(intent)
    }
}

private data class PickedFileResult(
    val name: String? = null,
    val preview: String? = null,
    val truncated: Boolean = false,
    val error: String? = null,
)

private fun readPickedFile(context: Context, uri: Uri): PickedFileResult {
    val resolver = context.contentResolver
    var displayName: String? = null
    try {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) displayName = cursor.getString(0)
        }
    } catch (_: Exception) {
        displayName = null
    }
    val name = displayName?.takeIf { it.isNotBlank() }
        ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
        ?: "未命名文件"
    if (!NekoFileImport.hasAllowedExtension(name)) {
        return PickedFileResult(error = NekoFileImport.FORMAT_ERROR)
    }
    val bytes = try {
        resolver.openInputStream(uri)?.use { input ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            var total = 0
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > NekoFileImport.MAX_BYTES) {
                    return PickedFileResult(error = NekoFileImport.FORMAT_ERROR)
                }
                out.write(buffer, 0, read)
            }
            out.toByteArray()
        } ?: return PickedFileResult(error = NekoFileImport.READ_ERROR)
    } catch (_: Exception) {
        return PickedFileResult(error = NekoFileImport.READ_ERROR)
    }
    if (bytes.size > NekoFileImport.MAX_BYTES) return PickedFileResult(error = NekoFileImport.FORMAT_ERROR)
    val text = NekoFileImport.decodeUtf8(bytes)
        ?: return PickedFileResult(error = NekoFileImport.TEXT_ERROR)
    val preview = NekoFileImport.boundedPreview(text)
    return PickedFileResult(
        name = NekoFileImport.boundedFileName(name),
        preview = preview,
        truncated = text.length > preview.length,
    )
}

@Composable
fun NekoEchoApp() {
    var state by rememberSaveable(stateSaver = NekoStateSaver) { mutableStateOf(NekoUiState()) }
    NekoTheme(darkMode = state.darkMode) {
        val palette = LocalNekoPalette.current
        val context = LocalContext.current
        val chatMainHandler = remember { Handler(Looper.getMainLooper()) }
        val chatMainExecutor = remember { Executor { command -> chatMainHandler.post(command) } }
        val chatIoExecutor = remember {
            Executors.newSingleThreadExecutor { runnable ->
                Thread(runnable, "neko-chat-io").apply { isDaemon = true }
            }
        }
        val chatController = remember {
            val configReader = AndroidModelConfig.open(context.applicationContext)
            NekoChatController(
                client = ChatStreamingClient(configReader = configReader),
                readState = { state },
                updateState = { next -> state = next },
                mainExecutor = chatMainExecutor,
                ioExecutor = chatIoExecutor,
            )
        }
        DisposableEffect(chatController) {
            onDispose {
                chatController.cancel()
                chatIoExecutor.shutdownNow()
            }
        }
        var toastText by remember { mutableStateOf<String?>(null) }
        var toastNonce by remember { mutableIntStateOf(0) }
        val showToast: (String) -> Unit = { message ->
            toastText = message
            toastNonce += 1
        }
        LaunchedEffect(toastNonce) {
            if (toastText != null) {
                delay(1700)
                toastText = null
            }
        }

        var recorderStatus by remember { mutableStateOf(RecorderStatus()) }
        var permissionGranted by remember { mutableStateOf(hasMicrophonePermission(context)) }
        var pendingStartAfterPermission by remember { mutableStateOf(false) }
        val micPermissionLauncher = rememberLauncherForActivityResult(
            ActivityResultContracts.RequestPermission(),
        ) { granted ->
            permissionGranted = granted
            if (granted && pendingStartAfterPermission) {
                pendingStartAfterPermission = false
                if (RecorderRuntime.isServiceActive() && recorderStatus.state == RecorderState.PAUSED) {
                    sendRecorderCommand(context, RecorderService.ACTION_RESUME)
                } else {
                    sendRecorderCommand(context, RecorderService.ACTION_START, foreground = true)
                }
            } else {
                pendingStartAfterPermission = false
                if (!granted) showToast("未授权麦克风，无法开始录音")
            }
        }
        DisposableEffect(context) {
            val appContext = context.applicationContext
            RecorderRuntime.init(appContext)
            val listener: (RecorderStatus) -> Unit = { recorderStatus = it }
            RecorderRuntime.addListener(listener)
            recorderStatus = RecorderRuntime.status()
            val activity = context as? ComponentActivity
            val observer = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) {
                    permissionGranted = hasMicrophonePermission(appContext)
                    if (RecorderRuntime.isServiceActive()) {
                        sendRecorderCommand(context, RecorderService.ACTION_CONFIG_CHANGED)
                    }
                    RecorderRuntime.resync(appContext)
                    recorderStatus = RecorderRuntime.status()
                }
            }
            activity?.lifecycle?.addObserver(observer)
            onDispose {
                RecorderRuntime.removeListener(listener)
                activity?.lifecycle?.removeObserver(observer)
            }
        }
        val recordingUi = RecordingUiState.from(recorderStatus, permissionGranted)
        val requestMicPermission: () -> Unit = {
            micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
        val startRecording: () -> Unit = {
            if (hasMicrophonePermission(context)) {
                permissionGranted = true
                sendRecorderCommand(context, RecorderService.ACTION_START, foreground = true)
            } else {
                permissionGranted = false
                pendingStartAfterPermission = true
                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }
        }
        val pauseRecording: () -> Unit = {
            if (RecorderRuntime.isServiceActive() ||
                recorderStatus.state == RecorderState.RECORDING ||
                recorderStatus.state == RecorderState.PAUSED
            ) {
                sendRecorderCommand(context, RecorderService.ACTION_PAUSE)
            }
        }
        val resumeRecording: () -> Unit = {
            if (!hasMicrophonePermission(context)) {
                permissionGranted = false
                pendingStartAfterPermission = true
                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            } else {
                permissionGranted = true
                if (RecorderRuntime.isServiceActive()) {
                    sendRecorderCommand(context, RecorderService.ACTION_RESUME)
                } else {
                    sendRecorderCommand(context, RecorderService.ACTION_START, foreground = true)
                }
            }
        }
        val stopRecording: () -> Unit = {
            if (RecorderRuntime.isServiceActive() ||
                recorderStatus.state == RecorderState.RECORDING ||
                recorderStatus.state == RecorderState.PAUSED ||
                recorderStatus.state == RecorderState.STOPPED
            ) {
                sendRecorderCommand(context, RecorderService.ACTION_STOP)
            }
        }
        val openAppSettings: () -> Unit = {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        }

        var audioKey by rememberSaveable { mutableStateOf<String?>(null) }
        var audioRemaining by rememberSaveable { mutableIntStateOf(0) }
        LaunchedEffect(audioKey) {
            val key = audioKey
            if (key != null) {
                while (audioKey == key) {
                    delay(1000)
                    if (audioKey != key) break
                    audioRemaining -= 1
                    if (audioRemaining <= 0) {
                        audioKey = null
                        break
                    }
                }
            }
        }

        val scope = rememberCoroutineScope()
        var showFileDialog by rememberSaveable { mutableStateOf(false) }
        var pickedName by rememberSaveable { mutableStateOf("") }
        var pickedPreview by rememberSaveable { mutableStateOf("") }
        var pickedTruncated by rememberSaveable { mutableStateOf(false) }
        var pickedError by rememberSaveable { mutableStateOf<String?>(null) }
        var importToken by remember { mutableIntStateOf(0) }
        var pendingPickerToken by remember { mutableIntStateOf(0) }
        var fileReadJob by remember { mutableStateOf<Job?>(null) }
        val resetPicked: () -> Unit = {
            pickedName = ""
            pickedPreview = ""
            pickedTruncated = false
            pickedError = null
        }
        val cancelPendingRead: () -> Unit = {
            fileReadJob?.cancel()
            fileReadJob = null
            pendingPickerToken = 0
        }
        val dismissFileDialog: () -> Unit = {
            importToken += 1
            cancelPendingRead()
            showFileDialog = false
            resetPicked()
        }
        val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            val requestToken = pendingPickerToken
            pendingPickerToken = 0
            if (uri != null && !NekoFileImport.isStaleImport(requestToken, importToken, showFileDialog)) {
                fileReadJob?.cancel()
                fileReadJob = scope.launch {
                    val result = withContext(Dispatchers.IO) { readPickedFile(context, uri) }
                    if (NekoFileImport.isStaleImport(requestToken, importToken, showFileDialog)) return@launch
                    if (result.error != null) {
                        pickedName = ""
                        pickedPreview = ""
                        pickedTruncated = false
                        pickedError = result.error
                    } else {
                        pickedName = NekoFileImport.boundedFileName(result.name.orEmpty())
                        pickedPreview = NekoFileImport.boundedPreview(result.preview.orEmpty())
                        pickedTruncated = result.truncated
                        pickedError = null
                    }
                    fileReadJob = null
                }
            }
        }
        val openFileDialog: () -> Unit = {
            importToken += 1
            cancelPendingRead()
            resetPicked()
            showFileDialog = true
        }

        var heroFlight by remember { mutableStateOf<Pair<CatPersona, Int>?>(null) }
        var heroNonce by remember { mutableIntStateOf(0) }
        val launchHeroFlight: (CatPersona) -> Unit = { role ->
            heroNonce += 1
            heroFlight = role to heroNonce
        }

        val handleResolveWarning: () -> Unit = {
            val stopped = state.warning == WarningKind.SPACE
            state = state.resolveWarning()
            showToast(if (stopped) "空间已清理，需手动恢复录音" else "模拟限制已解除")
        }
        val handlePressureDemo: () -> Unit = {
            state = state.requestPressureDemo()
        }
        val handleSend: () -> Unit = {
            when {
                state.warning == WarningKind.NET || state.warning == WarningKind.MODEL -> {
                    showToast("连接恢复后再发送，草稿已保留")
                }
                state.pending -> showToast("等这条回复写完")
                state.draft.trim().isEmpty() -> Unit
                else -> chatController.send()
            }
        }
        val handleQuick: (String) -> Unit = { text ->
            when {
                state.warning == WarningKind.NET || state.warning == WarningKind.MODEL -> {
                    showToast("连接恢复后再发送，草稿已保留")
                }
                state.pending -> showToast("等这条回复写完")
                state.draft.isNotBlank() -> showToast("先发送或清空当前草稿")
                else -> chatController.send(text)
            }
        }
        val handleAudioClick: (String, Int) -> Unit = { key, seconds ->
            if (audioKey == key) {
                audioKey = null
                audioRemaining = 0
            } else {
                audioKey = key
                audioRemaining = seconds
                showToast("回听动效演示 · 无音频")
            }
        }

        BackHandler(enabled = state.canHandleBack()) {
            state = state.handleBack()
        }

        LaunchedEffect(state.pressureDemoNonce) {
            if (state.pressureDemoNonce > 0) {
                state = state.setPressure(0)
                delay(520)
                state = state.setPressure(1)
                delay(900)
                state = state.setPressure(2)
                delay(1920)
                state = state.setPressure(0)
            }
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .nekoPageBackground(palette),
        ) {
            BoxWithConstraints(
                modifier = Modifier
                    .fillMaxSize()
                    .safeDrawingPadding(),
            ) {
                val contentMaxWidth = maxWidth
                val contentMaxHeight = maxHeight
                Box(modifier = Modifier.fillMaxSize()) {
                    val pagerState = rememberPagerState(
                        initialPage = state.screenIndex,
                        pageCount = { NekoScreen.entries.size },
                    )
                    val currentOnState by rememberUpdatedState<(NekoUiState) -> Unit>({ next -> state = next })
                    val currentState by rememberUpdatedState(state)
                    LaunchedEffect(pagerState) {
                        snapshotFlow { pagerState.settledPage }.collect { page ->
                            if (page != currentState.screenIndex && currentState.view == OverlayView.NONE) {
                                currentOnState(currentState.swipeToPage(page))
                            }
                        }
                    }
                    LaunchedEffect(state.screenIndex, state.view) {
                        if (state.view == OverlayView.NONE &&
                            pagerState.currentPage != state.screenIndex &&
                            !pagerState.isScrollInProgress
                        ) {
                            pagerState.animateScrollToPage(state.screenIndex)
                        }
                    }
                    HorizontalPager(
                        state = pagerState,
                        userScrollEnabled = state.view == OverlayView.NONE,
                        modifier = Modifier.fillMaxSize(),
                    ) { page ->
                        when (NekoScreen.entries[page]) {
                            NekoScreen.HUB -> HubScreen(
                                darkMode = state.darkMode,
                                onToggleDark = { state = state.toggleDarkMode() },
                                onOpenMemory = { state = state.openMemory() },
                                onOpenHistory = { state = state.openHistory() },
                            )
                            NekoScreen.HOME -> HomeScreen(
                                state = state,
                                recording = recordingUi,
                                onToggleDark = { state = state.toggleDarkMode() },
                                onGoRecorder = { state = state.goPage(NekoScreen.RECORDER.ordinal) },
                                onOpenHistory = { state = state.openHistory() },
                                onSelectCat = { persona ->
                                    launchHeroFlight(persona)
                                    state = state.selectCatAndOpenChat(persona)
                                },
                                onOpenChatFromInput = {
                                    launchHeroFlight(state.role)
                                    state = state.openChatFromInput()
                                },
                                onOpenLetter = { state = state.openLetter() },
                            )
                            NekoScreen.CALENDAR -> CalendarScreen(
                                state = state,
                                onSelectDay = { state = state.selectDay(it) },
                                onTogglePlan = { state = state.togglePlan(it) },
                                onToggleHabit = { state = state.toggleHabit(it) },
                                onAddPlan = { title, time -> state = state.addPlan(title, time) },
                            )
                            NekoScreen.RECORDER -> RecorderScreen(
                                recording = recordingUi,
                                onStartRecording = startRecording,
                                onPauseRecording = pauseRecording,
                                onResumeRecording = resumeRecording,
                                onStopRecording = stopRecording,
                                onRequestPermission = requestMicPermission,
                                onOpenSettings = openAppSettings,
                                onOpenInbox = { state = state.openInbox() },
                                onOpenLetter = { state = state.openLetter() },
                                onImportFile = openFileDialog,
                            )
                        }
                    }
                    if (state.view == OverlayView.NONE) {
                        PageDots(
                            currentIndex = state.screenIndex,
                            onSelect = { index ->
                                if (index != state.screenIndex) state = state.swipeToPage(index)
                            },
                            modifier = Modifier
                                .align(Alignment.BottomCenter)
                                .padding(bottom = 4.dp),
                        )
                    }
                    if (state.view != OverlayView.NONE) {
                        OverlayHost(
                            view = state.view,
                            modifier = Modifier.fillMaxSize().nekoPageBackground(palette),
                        ) {
                            when (state.view) {
                                OverlayView.CHAT -> ChatScreen(
                                    state = state,
                                    audioPlayingKey = audioKey,
                                    audioRemaining = audioRemaining,
                                    onBack = { state = state.closeView() },
                                    onSwitchRole = { state = state.switchRole() },
                                    onDraftChange = { state = state.updateDraft(it) },
                                    onSend = handleSend,
                                    onStopRun = { chatController.stop() },
                                    onToggleActiveTrace = { state = state.toggleActiveTrace() },
                                    onToggleMessageTrace = { state = state.toggleMessageTrace(it) },
                                    onClearRef = { state = state.clearRef() },
                                    onQuick = handleQuick,
                                    onAlertsWarning = { kind -> state = state.setWarning(kind) },
                                    onResolveWarning = handleResolveWarning,
                                    onRequestPressureDemo = handlePressureDemo,
                                    onImportFile = openFileDialog,
                                    onOpenHistory = { state = state.openHistory() },
                                    onOpenConfig = { state = state.openModelConfig() },
                                    onDismissChatNotice = { state = state.dismissChatNotice() },
                                    onAudioClick = handleAudioClick,
                                )
                                OverlayView.LETTER -> LetterScreen(
                                    state = state,
                                    audioPlaying = audioKey == "letter",
                                    audioRemaining = audioRemaining,
                                    onBack = { state = state.closeView() },
                                    onToggleMarked = {
                                        val next = state.toggleMarked()
                                        state = next
                                        showToast(if (next.marked) "已收藏" else "取消收藏")
                                    },
                                    onSpeak = { showToast("朗读演示 · 未接入真实语音") },
                                    onAudioClick = { handleAudioClick("letter", 12) },
                                    onQuote = { state = state.quoteLetter() },
                                )
                                OverlayView.HISTORY -> HistoryScreen(
                                    state = state,
                                    onBack = { state = state.closeView() },
                                    onQueryChange = { state = state.updateHistoryQuery(it) },
                                    onSelectTopic = { state = state.selectHistoryTopic(it) },
                                    onResumeTopic = { state = state.resumeHistoryTopic(it) },
                                )
                                OverlayView.MEMORY -> MemoryScreen(
                                    state = state,
                                    onBack = { state = state.closeView() },
                                    onSelectFilter = { state = state.setMemoryFilter(it) },
                                    onUpdateMemory = { index, text -> state = state.updateMemory(index, text) },
                                    onForgetMemory = { index -> state = state.forgetMemory(index) },
                                )
                                OverlayView.INBOX -> InboxScreen(
                                    marked = state.marked,
                                    onBack = { state = state.closeView() },
                                    onOpenLetter = { state = state.openLetter() },
                                )
                                OverlayView.NONE -> Unit
                            }
                        }
                    }

                    heroFlight?.let { (role, nonce) ->
                        val skyHeight = maxOf(144.dp, minOf(contentMaxWidth * 0.68f, contentMaxHeight * 0.32f))
                        val catSize = minOf(contentMaxWidth * 0.49f, contentMaxHeight * 0.26f)
                        val catTop = 72.dp + (skyHeight - catSize) / 2f
                        val startX = contentMaxWidth * 0.5f + catSize * if (role == CatPersona.WHITE) 0.07f else -0.06f
                        val startY = catTop + catSize * if (role == CatPersona.WHITE) 0.69f else 0.39f
                        HeroFlight(
                            role = role,
                            startX = startX,
                            startY = startY,
                            endX = contentMaxWidth * 0.5f,
                            endY = 36.dp,
                            onFinished = {
                                if (heroFlight?.second == nonce) heroFlight = null
                            },
                        )
                    }

                    if (toastText != null) {
                        ToastBubble(
                            text = toastText.orEmpty(),
                            modifier = Modifier
                                .align(Alignment.BottomCenter)
                                .padding(bottom = 100.dp)
                                .zIndex(8f),
                        )
                    }
                }
            }
        }

        if (showFileDialog) {
            NekoDialog(
                title = "选择文件",
                onDismiss = dismissFileDialog,
            ) {
                Text("选择转写文本或字幕文件", fontSize = 14.sp, color = palette.ink)
                Spacer(Modifier.height(4.dp))
                Text(
                    text = "TXT、MD、SRT、VTT · 1 MB 以内。选择文件不会自动上传。仅在点“引用到对话”并发送该消息时，前 ${NekoFileImport.CITATION_CHARS} 字摘录会作为资料发送给你配置的模型服务，不会发送到其他服务。",
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    color = palette.dim,
                )
                Spacer(Modifier.height(12.dp))
                SolidButton(
                    text = "从本机选择",
                    onClick = {
                        importToken += 1
                        cancelPendingRead()
                        resetPicked()
                        pendingPickerToken = importToken
                        filePicker.launch(arrayOf("*/*"))
                    },
                )
                pickedError?.let { error ->
                    Spacer(Modifier.height(10.dp))
                    Text(error, fontSize = 13.sp, color = palette.record)
                }
                if (pickedPreview.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Text(
                        text = pickedName,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.ink,
                    )
                    Spacer(Modifier.height(6.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 170.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.border)
                            .verticalScroll(rememberScrollState())
                            .padding(10.dp),
                    ) {
                        Text(
                            text = pickedPreview + if (pickedTruncated) "…" else "",
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                            color = palette.ink,
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "引用后只保留前 ${NekoFileImport.CITATION_CHARS} 字摘录；取消引用或不发送时不会提供给模型。",
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = palette.dim,
                    )
                    Spacer(Modifier.height(12.dp))
                    SolidButton(
                        text = "引用到对话",
                        onClick = {
                            state = state.attachFile(pickedName, pickedPreview)
                            dismissFileDialog()
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun OverlayHost(
    view: OverlayView,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val enter = remember(view) { Animatable(0f) }
    LaunchedEffect(view) {
        enter.snapTo(0f)
        enter.animateTo(1f, tween(420, easing = CubicBezierEasing(0.21f, 1f, 0.32f, 1f)))
    }
    Box(
        modifier = modifier.graphicsLayer {
            alpha = enter.value
            translationY = (1f - enter.value) * 15.dp.toPx()
        },
    ) {
        content()
    }
}

@Composable
private fun PageDots(
    currentIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNekoPalette.current
    Row(
        modifier = modifier,
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NekoScreen.entries.forEachIndexed { index, screen ->
            val selected = index == currentIndex
            Box(
                modifier = Modifier
                    .size(width = 36.dp, height = 44.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .clickable(
                        role = Role.Button,
                        onClickLabel = "跳转到${screen.label}",
                        onClick = { onSelect(index) },
                    )
                    .semantics {
                        contentDescription = if (selected) "第 ${index + 1} 屏，当前：${screen.label}" else "第 ${index + 1} 屏：${screen.label}"
                    },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(width = if (selected) 13.dp else 6.dp, height = 6.dp)
                        .clip(CircleShape)
                        .background(palette.ink.copy(alpha = if (selected) 1f else 0.26f)),
                )
            }
        }
    }
}

@Composable
private fun HeroFlight(
    role: CatPersona,
    startX: Dp,
    startY: Dp,
    endX: Dp,
    endY: Dp,
    onFinished: () -> Unit,
) {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        progress.animateTo(
            targetValue = 1f,
            animationSpec = tween(565, easing = CubicBezierEasing(0.22f, 0.75f, 0.25f, 1f)),
        )
        onFinished()
    }
    val e = progress.value
    val scale = 3.1f + (1f - 3.1f) * e
    val alpha = if (e < 0.84f) 0.9f + 0.1f * (e / 0.84f) else 1f - (e - 0.84f) / 0.16f
    Box(
        modifier = Modifier
            .fillMaxSize()
            .zIndex(6f),
    ) {
        Box(
            modifier = Modifier
                .size(38.dp)
                .graphicsLayer {
                    val startXPx = startX.toPx() - 19.dp.toPx()
                    val startYPx = startY.toPx() - 19.dp.toPx()
                    val endXPx = endX.toPx() - 19.dp.toPx()
                    val endYPx = endY.toPx() - 19.dp.toPx()
                    translationX = startXPx + (endXPx - startXPx) * e
                    translationY = startYPx + (endYPx - startYPx) * e
                    scaleX = scale
                    scaleY = scale
                    rotationZ = -7f * (1f - e)
                    this.alpha = alpha.coerceIn(0f, 1f)
                },
        ) {
            SingleCatGlyph(role, Modifier.fillMaxSize())
        }
    }
}
