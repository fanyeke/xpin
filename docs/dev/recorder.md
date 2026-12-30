# 手机最小录音器（v0.1.1）实现说明

写于 2026-12-30，对应 issue [#3](https://github.com/fanyeke/xpin/issues/3)。范围是 [04 文档第 5 节](../04-架构与技术拆解.md) v0.1.1 的 L1 1.1–1.3、L2 2.1–2.2、L3 3.1/3.2/3.4/3.5/3.7、L4 4.2 简版。录音、切分、落盘、上传全部在 Kotlin 前台服务里，React Native 只做界面和薄桥接。

**已被替代的部分**：`UploadQueue.kt` 已删，队列是 SQLite 的 `SegmentQueue.kt`，重试由 `QueueUploader.kt` + `UploadBackoff.kt` 指数退避（5 秒 / 10 秒 / 30 秒 / 2 分钟 / 10 分钟，最多 10 次）；配对 token 不再明文存 SharedPreferences，改为 Android Keystore 的 AES/GCM 密文（`SecretCipher.kt`）；v0.1.9 加了 `BootReceiver.kt`，开机只发「需要你点一下开始」的通知，不启动前台服务。录音与上传的主体仍按本页。队列与退避看 [stability.md](stability.md)，保活看 [keepalive.md](keepalive.md)。

## 1. 模块结构

Kotlin 源码在 `phone/android/app/src/main/java/com/xpin/recording/`。

### 纯 Kotlin（不依赖 Android / RN，JVM 单测覆盖）

| 文件 | 职责 |
| --- | --- |
| `Clock.kt` | 墙钟接口 `Clock.nowMs()` 与 `SystemWallClock`，计时与时间戳全部经它注入 |
| `RecorderModels.kt` | `RecorderState`、`InterruptionBefore`（线上值 none/call/focus-loss/pause）、`SegmentInfo`、`RecorderStatus`、`StoredSegment` |
| `RecorderConfig.kt` | 采集格式（16000 Hz 单声道 PCM16）与 `segmentBytes = 32000 × durationMs / 1000` |
| `SegmentIdGenerator.kt` | `<deviceId>-<bootSeq>-<seq>`，每服务启动一次 `bootSeq`，段号递增 |
| `RecorderSettings.kt` | 设备 UUID、服务器地址、token、boot 序号的持久化读写（`KeyValueStore` 接口） |
| `KeyValueStore.kt` | 键值存储接缝；Android 侧用 `SharedPrefsKeyValueStore` |
| `RecorderEngine.kt` | 状态机 + 分段：`start/pause/resume/stop/onFocusLost/onFocusGained/onAudioFrame`，通过 `SegmentSink` 吐事件 |
| `WavWriter.kt` | 流式写 44 字节 RIFF/WAVE 头与 PCM，`close()` 回填长度；`durationMs` 由字节数算出 |
| `SegmentStore.kt` | `filesDir/segments/` 布局：`<id>.wav.tmp` → 原子改名 `<id>.wav`，`<id>.meta` 表示待上传，损坏 meta 视为 unknown（跳过） |
| `RecorderStats.kt` | 按本地日期累计已录毫秒数（`recorded_ms_<yyyy-MM-dd>`） |
| `TimeFormats.kt` | ISO 8601（含时区偏移）与本地日键、通知时长格式 |
| `ServerUrl.kt` | 地址归一化：去空白/尾斜杠，缺 scheme 补 `http://` |
| `SegmentUploader.kt` | `PUT /v1/segments/{id}`、上传头、响应到 `UploadOutcome` 的映射（OkHttp） |
| `UploadQueue.kt`（已删） | 顺序上传队列：5 秒重试、最多 6 次重试；放弃的段留在磁盘等下次服务启动。v0.1.2 起由 `SegmentQueue.kt` / `QueueUploader.kt` / `UploadBackoff.kt` 替代 |

### Android 适配层

| 文件 | 职责 |
| --- | --- |
| `RecorderService.kt` | `microphone` 类型前台服务：AudioRecord 采集线程、`SegmentSink` 落盘与入队、通知、AudioFocus、partial wake lock、上传线程、1 秒状态心跳 |
| `RecorderRuntime.kt` | 进程内状态快照 + 监听器；服务更新，原生模块转发给 RN；冷启动从磁盘算初始待上传/今日已录 |
| `SharedPrefsKeyValueStore.kt` | `SharedPreferences("xpin_recorder")` 实现 `KeyValueStore` |
| `XpinRecordingModule.kt` | TurboModule 适配：`getStatus/getPermissions/start/pause/resume/stop/getSettings/saveSettings` 与权限请求、电池设置跳转；`ReactContext.emitDeviceEvent` 发 `XpinRecorderStatus` |
| `XpinRecordingPackage.kt` | `BaseReactPackage` 注册，`isTurboModule = true` |

`phone/android/app/src/main/AndroidManifest.xml` 声明 `RECORD_AUDIO`、`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MICROPHONE`、`POST_NOTIFICATIONS`、`WAKE_LOCK` 与 `foregroundServiceType="microphone"` 的 `RecorderService`（`stopWithTask=false`）。

### RN 层（`phone/src/recorder/`）

| 文件 | 职责 |
| --- | --- |
| `spec/NativeXpinRecording.ts` | codegen 规格（`phone/package.json` 的 `codegenConfig` 指向此处，生成 `NativeXpinRecordingSpec.java`） |
| `native.ts` | 把规格包成 `RecorderBridge`；原生负载到领域类型的映射（未知状态降级为 `idle`） |
| `RecorderApp.tsx` | 三屏切换（首页/权限/设置）、状态与权限拉取、事件订阅、控制动作与停止二次确认 |
| `screens/HomeScreen.tsx` | 状态首页：状态词、今日已录、待上传段数、已上传段数、电量、四个控制按钮 |
| `screens/PermissionsScreen.tsx` | 权限流程：麦克风 → 通知（Android 13+）→ 电池优化，逐项解释与拒绝后降级提示 |
| `screens/SettingsScreen.tsx` | 服务器地址、token 手输，展示设备 ID |
| `components.tsx` / `theme.ts` / `format.ts` / `controls.ts` | 纸面/墨色 token（由 `design/DESIGN.md` OKLCH 换算为十六进制）、按钮与状态票根、时长与文案格式化、按钮禁用逻辑 |

## 2. 服务生命周期与状态机

状态：`IDLE → RECORDING → PAUSED → RECORDING → STOPPED`（`STOPPED` 后可再次 `start` 开新会话）。

- 启动：RN 只能在有可见 Activity 时调 `start()`，原生模块先校验 `RECORD_AUDIO`，再 `startForegroundService(ACTION_START)`。服务在 `onStartCommand` 里立刻 `startForeground(..., FOREGROUND_SERVICE_TYPE_MICROPHONE)`，再进入 `RECORDING`、请求 AudioFocus（`USAGE_MEDIA` / `CONTENT_TYPE_SPEECH` / `AUDIOFOCUS_GAIN`）、持 partial wake lock、起采集线程。
- 分段：按音频字节数切段（`segmentBytes=32000×durationMs/1000`），时间戳与暂停间隔来自注入的 `Clock`。段在收到第一帧音频时才真正打开，零音频的暂停不会留下空文件。轮转时下一段 `startedAt = 上一段 startedAt + durationMs`，`prevGapMs = 0`，`interruptionBefore = none`。
- 暂停：`stopCapture()` 释放 AudioRecord；当前段按实际字节时长关闭、落盘、排队上传；通知显示“已暂停”，状态快照 `pauseReason=pause`。恢复时新段 `startedAt=clock.now()`，`prevGapMs=now-上一段结束时间`，`interruptionBefore=pause`。
- 来电/焦点丢失：AudioFocus `loss`（含 `LOSS_TRANSIENT`）→ 自动暂停，`pauseReason=call`，通知与状态页显示“来电暂停”；焦点恢复（`GAIN*`）→ 自动恢复，新段 `interruptionBefore=call`、`prevGapMs` 为暂停时长。手动暂停不会被焦点恢复自动解除。
- 停止：关闭当前段并排队上传，移除通知，`stopForeground(STOP_FOREGROUND_REMOVE)`、`stopSelf()`。停止瞬间刚关闭的分段若来不及上传，会留在磁盘作为 `待上传`，下次启动服务时续传。
- 通知：常驻低优先级通知（channel `xpin_recorder`，IMPORTANCE_LOW），标题为“录音中/已暂停/来电暂停/已停止”，正文 `已录 h:mm:ss · 待上传 N 段`，带“停止”Action（`PendingIntent.getService(ACTION_STOP)`）；1 秒心跳刷新时长。
- 无后台自启：`START_NOT_STICKY`，不做开机广播拉起。

## 3. 数据与文件

- `filesDir/segments/<segmentId>.wav`：PCM16 单声道 16 kHz，RIFF 头 44 字节，`format=wav`（v0.1.1 不压缩，为 v0.1.2 VAD 保留原始 PCM 路径）。
- 写入先落 `<segmentId>.wav.tmp`，`close()` 回填头后 `renameTo` 原子改名；`<segmentId>.meta`（`Properties`）标记待上传，上传成功删除 meta、保留 wav。服务启动清掉遗留 `.tmp`。
- `SharedPreferences("xpin_recorder")` 键：`device_id`（首次生成 UUID）、`server_url`、`token`、`boot_seq`；统计键 `recorded_ms_<yyyy-MM-dd>`。
- 分段时间长可用 Gradle 参数覆盖：默认 `300000`，冒烟用 `./gradlew :app:assembleDebug -PxpinSegmentDurationMs=20000`（写入 `BuildConfig.SEGMENT_DURATION_MS`）。

## 4. 上传契约

`PUT <server>/v1/segments/<segmentId>`，体为 WAV 文件字节。

| 头 | 值 |
| --- | --- |
| `Authorization` | `Bearer <token>` |
| `Content-Type` | `audio/wav` |
| `X-Xpin-Device-Id` | 设备 UUID |
| `X-Xpin-Started-At` | ISO 8601 带本地时区偏移，如 `2026-12-30T01:43:43.149+08:00` |
| `X-Xpin-Duration-Ms` | 该段实际音频时长（字节数换算） |
| `X-Xpin-Format` | `wav` |
| `X-Xpin-Sample-Rate` | `16000` |
| `X-Xpin-Trigger` | `continuous`（VAD 关闭时的连续录音）或 `vad`（VAD 打开、由门控打开的分段），见 [stability.md](stability.md) |
| `X-Xpin-Prev-Gap-Ms` | 与上一段的间隔；会话第一段省略，连续段为 `0` |
| `X-Xpin-Interruption-Before` | `none` / `call` / `focus-loss` / `pause` |

响应与重试：2xx 与 409 视为已送达；401 视为终止（不重试、保留待上传）；其它状态与网络异常按失败处理，等待 5 秒后重试，最多重试 6 次（总请求 1+6 次），仍失败则留在磁盘等下次服务启动再试。未配置服务器地址时直接跳过（不发请求、不空转重试）。保存设置后若服务在运行，会清掉本次会话的放弃集合并重新扫描待上传。v0.1.2 起改成指数退避、最多 10 次，见 [stability.md](stability.md)。

## 5. 如何运行

```sh
# Kotlin 单测（47 个，JVM，无设备）
cd phone/android && ./gradlew testDebugUnitTest

# RN 单测（26 个，jest + @testing-library/react-native）
cd phone && npx jest --ci

# 本机 CI（docs 校验 + server + phone jest + Android 单测）
bash scripts/ci.sh

# 构建 debug APK（默认 5 分钟分段）
cd phone/android && ./gradlew assembleDebug
```

### 模拟器冒烟

```sh
bash phone/scripts/smoke.sh
```

脚本做的事：按需启动 `xpin-api36` AVD（无窗口、software GPU）→ 用 `-PxpinSegmentDurationMs=20000` 构建 debug APK → 起 `phone/scripts/mock-server.mjs`（监听 8790，把 PUT 写进 `/tmp/xpin-mock` 并打印头与字节数）与 Metro → 安装并授权麦克风/通知 → 用 uiautomator 在设置页手输 `http://10.0.2.2:8790` 与 token → 点开始 → 核对通知“录音中”、`dumpsys notification` 的标题/正文/停止 Action、设备上的 `.wav`、mock 的 PUT 200 与全部头字段 → `adb emu gsm call 555` 核对通知“来电暂停”与恢复后分段的 `interruption-before=call` → 点暂停核对通知“已暂停”且 21 秒内无新分段/上传 → 点恢复核对 `interruption-before=pause` → 点停止并二次确认，核对通知与前台服务消失 → 截图到 `/tmp/xpin-recorder.png`（来电暂停截图为 `/tmp/xpin-recorder-call.png`）→ 结束前关掉 mock/Metro 并 `adb emu kill`。

注意：
- 模拟器麦克风一般只给静音数据，不影响分段与上传验证；真实音频与 VAD 仍需真机。
- 本机模拟器（google_apis 镜像）默认可 `adb root`，脚本不依赖 root，用 `run-as com.xpin` 读取应用私有目录；需要 debuggable 构建。
- uiautomator 的文本树在 Fabric 下会滞后，脚本以 `dumpsys notification` 与 mock 日志为准，状态页数值由截图佐证。
- Metro 用 `--reset-cache` 启动；如果改过 JS 后没生效，重跑脚本即可。

## 6. 已知缺口与 v0.1.2 起点

已知缺口（只能在真机验证）：OEM 保活/后台清理、真实来电与语音助手抢麦克风、锁屏 8 小时电量与稳定性、真实音频采集质量；模拟器 `-no-audio` 下只验证了静音数据流。v0.1.1 未做：VAD、Opus 编码、SQLite 队列与指数退避、已传音频清理、开机自启、被杀上报。

v0.1.2 接入点：
- VAD：`RecorderEngine.onAudioFrame` 之前或之内接门控（3 秒预缓冲、最小静音切段）；安静不写文件时通过 `SegmentSink.onSegmentClosed` 不落盘，配置放 `RecorderConfig`。
- Opus：在 `SegmentSink.onSegmentClosed` 与 `WavWriter` 之间加编码器抽象（或替换 `SegmentStore` 的落盘类型），`X-Xpin-Format` 改 `opus-webm`，元数据形状见 `docs/04` 的 `SegmentMeta`。
- 配对 token：`RecorderSettings.serverUrl()/token()` 改为扫码写入 + `EncryptedSharedPreferences`（4.5），`XpinRecordingModule.getSettings/saveSettings` 保持接口不变。
- 上传补全：`SegmentUploader` 已按 2xx/409/401 分类，413 切小与完整退避（30s 起、上限 15 分钟）在 `UploadQueue`；队列状态可升级成 SQLite（4.1）。
