# 手机稳定性层（v0.1.2）实现说明

写于 2026-12-30，对应 issue [#4](https://github.com/fanyeke/xpin/issues/4)。范围是 [04 文档第 5 节](../04-架构与技术拆解.md) v0.1.2 的 L1 1.4、L2 2.3、L3 3.3、L4 4.1/4.3/4.5、L5 5.2/5.5/5.6、L6 6.6。v0.1.1 的录音、切段、落盘、上传见 [recorder.md](recorder.md)；这里只写新增和改动。

## 1. 模块一览

| 文件 | 职责 |
| --- | --- |
| `VadConfig.kt` / `VadGate.kt` | 纯 Kotlin 的 VAD 门控状态机：环形预缓冲、静音关闭、最短分段、开关 |
| `SpeechDetector.kt` | 判决接缝 `SpeechDetector`（`isSpeech(pcm, count)` + `reset()`）与 `EnergySpeechDetector` |
| `SileroVad.kt` | Silero VAD v5 走 ONNX Runtime，512 采样窗口 + 64 采样上下文 + 2×128 状态 |
| `SpeechDetectors.kt` | 线上取 `assets/silero_vad.onnx` 建 Silero，读不到模型时退回能量门限并打日志 |
| `UploadBackoff.kt` | 退避表与上限 |
| `SegmentQueue.kt` | SQLite 队列表 `segments` 的读写与状态迁移 |
| `QueueUploader.kt` | 每次只处理到期行；2xx/409 完成、5xx 退避、401 停、413 标 failed |
| `QueueRecovery.kt` | 服务启动时把 `uploading` 复位并把磁盘上缺行的 `.meta` 补进队列 |
| `Pairing.kt` | `PairingCode`、`PairingClient`（`POST /v1/pair`）、`StatusClient`（`GET /v1/status`） |
| `SecretCipher.kt` | `SecretCipher` 接缝与 `KeystoreCipher`（Android Keystore AES/GCM） |
| `Reconciler.kt` | 按日期核对服务端列表：缺的重新入队、已确认的 WAV 到期删除 |
| `Gap.kt` | `GapLog` 最近缺口环形日志、`SessionWatch` 被杀补记 |

Android 侧接线都在 `RecorderService.kt`（前台服务）与 `XpinRecordingModule.kt`（RN 桥）。

## 2. VAD 门控（3.3）

参数见 `VadConfig`，默认值：

| 参数 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 设置页开关，落盘键 `vad_enabled`（`0` 关闭），改设置发 `ACTION_CONFIG_CHANGED` 让服务同步 |
| `frameMs` | `32` | 判决窗口，16 kHz 下 512 采样，正好是 Silero 的窗口 |
| `preRollMs` | `300` | 环形预缓冲长度，人声打开分段时写进段头 |
| `silenceCloseMs` | `2000` | 静音超过 2 秒关闭分段，尾部静音不进段 |
| `minSegmentMs` | `1000` | 不足 1 秒的段走 `SegmentSink.onSegmentDiscarded`，临时文件删掉 |
| 分段上限 | `300000` | 仍由 `RecorderConfig.segmentDurationMs` 管，到点轮转 |

`VadGate.onPcm(bytes, offset, length, emit)` 按窗口吐 `VadOutput.Open(preRoll)` / `Append(pcm)` / `Close(discard)`。段内短于 2 秒的停顿先攒着，人声回来一起写进段，所以段落不会以被截断的静音结尾。

`RecorderEngine` 拿一个可选 `VadGate`（默认 null，v0.1.1 行为不变）：`Open` 时按 `clock.nowMs() - 预缓冲时长` 定段起点并把预缓冲写进去，`Append` 走同一条按字节预算轮转的写入路径，`Close` 关闭分段并把不足 1 秒的报成丢弃。引擎同时产生 `GapRecord`：暂停 / 来电 / 焦点丢失 / 静音缺口 / 停止时未闭合的缺口。

**模型**：`phone/android/app/src/main/assets/silero_vad.onnx`（Silero VAD v5，MIT，2.1 MB，随仓库提交；丢了用 `bash phone/scripts/fetch-vad-model.sh` 重下，脚本会打印 SHA-256）。喂法：每步 576 采样 = 上一窗最后 64 个采样（上下文）+ 本窗 512 个，`state` 是 2×1×128 的 float，`sr` 是标量 int64 16000。单测 `SileroVadTest` 用 2 秒 macOS `say` 合成的语音夹具（`app/src/test/resources/vad-speech-2s.wav`，TTS 合成不是人声）验证静音 < 0.15、语音 > 0.9，以及门控真的会因人声开段。

模拟器麦克风只有静音，所以冒烟里验证的是“静音 60 秒零分段”；真机上的召回率与误触发率还没测。

## 3. 队列与退避（4.1 / 4.5）

表 `segments`（`filesDir/queue.db`，`SqlDatabase` 接缝让 JVM 单测跑真 SQLite）：

| 列 | 含义 |
| --- | --- |
| `segment_id` | 主键，重复入队被 `INSERT OR IGNORE` 忽略 |
| `device_id` / `wav_path` | 上传头与本地 WAV 绝对路径 |
| `started_at_ms` / `duration_ms` / `prev_gap_ms` / `interruption_before` / `trigger_kind` | 上传头字段 |
| `status` | `pending` / `uploading` / `done` / `failed` |
| `attempts` / `next_attempt_at_ms` / `last_error` / `uploaded_at_ms` | 退避与结果 |

`pendingCount()` 统计除 `done` 以外的全部行（有待人工处理的 `failed` 也算），通知与状态页的“待上传 N 段”用它。

退避（`UploadBackoff`，失败次数从 1 数起）：

| 第 n 次失败 | 下次重试等待 |
| --- | --- |
| 1 | 5 s |
| 2 | 10 s |
| 3 | 30 s |
| 4 | 2 min |
| 5 及以后 | 10 min |
| 第 10 次失败 | 标 `failed`，不再自动重试，留给人工 |

`QueueUploader.processDue()` 一轮的行为：

- 2xx / 409 → `done`，记 `uploaded_at_ms`；
- 204 且带 `X-Xpin-Dropped: day-deleted`（用户删掉了这一天，见 [retention.md](retention.md)）→ 行标 `dropped`、删本地 WAV 与 `.meta`，不记 `done`，不进"待上传"；
- 5xx / 其它 4xx / 网络异常 → `attempts+1` 并按上表排下次时间，到 10 次标 `failed`；
- 401 → 立刻停下整轮，回调和 `unauthorized` 置位，相关行恢复成原来的 `pending`（不涨 `attempts`），等重新配对后 `clearUnauthorized()`；
- 413 → 只把这一段标 `failed` 并记 `413 payload too large`，继续下一段；
- 没配地址 → 一轮开始就返回，不写任何行、不消耗尝试次数，也不排下一次唤醒（地址配好或下一段入队再起一轮）；
- 本地 WAV 不见了 → 标 `failed`（`missing wav: <文件名>`），不发请求。

上传成功时 `QueueUploader` 顺手删掉 `.meta` 侧车，侧车只在入队前存在；队列行的 `trigger_kind` 按分段录音路径填 `vad` 或 `continuous`（`SegmentInfo.gated` → `SegmentTrigger`），`.meta` 里也写同一个 `trigger`，`QueueRecovery` 重新入队时沿用它（旧侧车没有该键时读作 `continuous`）。首页的"已上传 N 段"用队列 `done` 行数（`SegmentQueue.doneCount()`），服务未启动时的冷启动计数也读队列，读不出来才退回磁盘文件计数、已上传保持 0。

服务启动（`QueueRecovery.recover`）：`uploading` 复位成 `pending`；磁盘上有 `.meta` 但队列里没有的行补进队列；队列里已经 `done` 但 `.meta` 还在的只删 `.meta`，不会重复上传。网络恢复时 `ConnectivityManager` 默认网络回调调 `acceleratePending(now)`，把还在退避里的行提前到期（`attempts` 不变），所以断网时录的分段在恢复网络后立刻重传而不是等 10 分钟。

## 4. 配对与配置传递（1.4 / 2.3 / 5.2）

电脑端契约：`/pair` 页给 6 位一次性配对码（5 分钟有效），`POST /v1/pair {code}` → 200 `{token, serverVersion}`，码错或过期 401。

手机侧流程：设置页点“配对”进配对页 → 填电脑地址与 6 位码（本地先校验 6 位数字，不合格不发请求）→ “配对”按钮即 `POST /v1/pair`；旁边“测试连通性”用 `GET /v1/status?day=` 试地址，只报连通性不落盘。成功后 token 与地址一起写入设置并通知服务重新排队。

存储：`RecorderSettings.setToken` 走 `SecretCipher`。线上是 `KeystoreCipher`：Android Keystore 里的 AES-256/GCM 密钥，密文 `base64(iv‖ciphertext)` 加 `enc:` 前缀存普通 `SharedPreferences("xpin_recorder")`。v0.1.1 留下的明文 token 仍能读（不静默覆盖用户已有值，G.6）；解不开（换机、恢复备份）时读成空串，状态页因此变成“需要重新配对”。

401 与“需要重新配对”：上传 401 或状态核对 401 都会让 `QueueUploader.unauthorized` 置位、停止上传；`RecorderStatus.needsPairing` 在“填了地址但没配对”或“服务端 401”时为真，首页显示“电脑端拒绝了 token，需要重新配对；上传已暂停”并给重新配对入口。设置页可“解除配对”（只清 token，保留地址）。

扫码没有做：v0.1.2 只做“输入配对码 + 手动地址”。要在 30 分钟内跑通 `react-native-vision-camera` 需要新原生依赖、相机权限和相机预览界面，这一版不做。

## 5. 状态核对与本地清理（4.3 / 5.5 / 5.6）

`StatusClient.fetch(day)` 调 `GET /v1/status?day=YYYY-MM-DD`（带 Bearer），返回 `{day, received, transcribed, segmentIds, deletedAt}`；`deletedAt` 是用户在电脑端删掉这一天的时刻（毫秒，没删过是 `null`，读不成数字也按没删处理），401 单独回 `Unauthorized`。

`RecorderService` 在上传队列空、已配对时触发核对（同一进程里最多每 10 分钟一次，网络恢复时提前），对今天和昨天各做一次。

服务不在录音时由**维护模式**接手（#27 N2）：`RecorderService` 的 intent extra `mode=maintenance`（`ServiceStarts.of` 认它，且它永远不等于一次录音）只跑上传队列与一次核对，不采集、不进前台、不显示录音通知；队列空且核对返回后自己 `stopSelf()`，30 秒（`DRAIN_TIMEOUT_MS`）兜底退出，另有 `Handler` 定时器到点检查。原生模块的 `reconcileNow()` 起这次维护，`react-native` 侧 `RecorderApp` 有两个入口：

- App 回前台（`AppState` 变 `active`）且已配对时调用，60 秒节流（`shouldRequestReconcile`）；打开 App 也算一次（冷启动不发 `AppState` 变化事件）；
- 首页的「立即核对」按钮（只在已配对时显示），不受节流限制，失败在首页显示错误。

维护启动会把 10 分钟窗口清零，所以「停止录音 → 电脑上删掉今天 → 回 App」不必等下一个核对周期，24 小时本地清理也走同一次核对。

`Reconciler.reconcile` 的规则：

| 情况 | 动作 |
| --- | --- |
| 本地 `done` 行、该日期、服务端列表里没有、WAV 还在，且服务端没给 `deletedAt`（或 `startedAtMs >= deletedAt`） | 重新入队（`pending`、`attempts=0`、立即到期） |
| 本地 `done` 行、服务端没列出、且 `startedAtMs < deletedAt`（用户已在电脑端删掉这一天） | 不重新入队，保留 `done`，删本地 WAV，记进 `ReconcileReport.dropped` |
| 同上但 WAV 已被删 | 记进 `missingLocal`，不改状态 |
| 本地 `done` 行、服务端有、`now - uploadedAt ≥ 保留时长` | 删除本地 WAV 并写日志（`reconciler: deleted uploaded wav …`） |
| 服务端有但手机不认识的分段 | 不动 |
| 别的日期、`pending` / `failed` 行 | 不动 |

保留时长来自设置项 `cleanup_after_hours`，默认 24 小时（`Reconciler.DEFAULT_RETENTION_MS`）。

## 5.1 停止时把最后几段传完（#27 N1）

用户点停止（通知的“停止”或首页的停止）时，最后一段只做到“关段入队”。服务不再立刻 `stopSelf()`，而是先留在前台把队列冲干净：

- 通知标题照旧是“已停止”，正文改成“正在上传最后 N 段”，N 是最新一轮 `pendingCount()`；
- 每跑完一轮上传（`UploadLoop` 的 `onStatusChanged`）看一次队列：空了就 `stopForeground(STOP_FOREGROUND_REMOVE)` + `stopSelf()`；
- 上限 30 秒（`RecorderService.DRAIN_TIMEOUT_MS`），到点由 `StopDrain` 放弃并写一条 `Log.w`（"gave up waiting after 30000 ms with N segment(s) still pending"），行留在队列里等下次启动，服务本身照常退出；`pendingCount` 只是退避中的行时不会每轮触发上传，所以期限另有 `Handler` 定时器兜底；
- 这段等待期间 `engine` 不置空，状态快照仍然是 `stopped`（首页显示“已停止”而不是“未录音”）；此时用户再点“开始”会新建引擎并取消这次等待；
- `onDestroy` 的 `stopUploadExecutor()` 改成 `shutdown()` + `awaitTermination(2 s)`，超时才 `shutdownNow()`：原来的 `shutdownNow()` 会打断在途的 PUT，让最后一段变成 `RETRYABLE_FAILURE` 退避，而此刻已经没有存活的组件再来重试。

`StopDrain` 与通知文案（`RecorderNotice`）都是纯 Kotlin，规则由 `StopDrainTest` / `RecorderNoticeTest` 覆盖。

## 6. 缺口记录（6.6）

`GapRecord(startedAtMs, endedAtMs, reason)`，线上值 `pause` / `call` / `focus-loss` / `app-killed` / `silent`，形状与 `docs/04` 的 `Gap` 一致。

- 暂停 → `pause`，来电与焦点丢失 → `call`（v0.1.1 起焦点丢失就按来电暂停处理，通知文案也是“来电暂停”；`focus-loss` 值留给以后单独识别来电的版本）；
- VAD 静音关段 → `silent`，结束时间是下一段开始的时间；
- 服务被杀 → 启动时 `SessionWatch.beginSession` 用心跳补记 `app-killed`；心跳每 5 秒写一次，干净 `stop()` 不产生缺口；
- `GapLog` 存最近 20 条，状态页显示最近 5 条（`RecorderStatus.recentGaps`），RN 显示“最近的缺口”列表按“手动暂停/来电/焦点丢失/进程被杀/安静无语音 + 时长”。

## 7. 方法与验证

```sh
# Kotlin 单测（127 个，JVM，无设备）
cd phone/android && ./gradlew testDebugUnitTest

# RN 单测（35 个，jest + @testing-library/react-native）
cd phone && npx jest --ci

# 本机 CI（docs 校验 + server + phone jest + Android 单测）
bash scripts/ci.sh

# 构建 debug APK
cd phone/android && ./gradlew assembleDebug
```

单测分组：VAD（`VadGateTest` 10、`EnergySpeechDetectorTest` 3、`SileroVadTest` 4、`VadRecorderTest` 6）、队列与退避（`UploadBackoffTest` 4、`SegmentQueueTest` 12、`QueueUploaderTest` 10）、配对与状态（`PairingCodeTest` 2、`PairingClientTest` 7、`StatusClientTest` 3、`PairingStoreTest` 7）、核对与清理（`ReconcilerTest` 6）、缺口（`GapLogTest` 6、`SessionWatchTest` 5）、v0.1.1 回归（引擎 10、上传 5、落盘 6 等）。

### 模拟器冒烟

```sh
bash phone/scripts/smoke-stability.sh
```

脚本做的事：起 `xpin-api36` AVD → 用 `-PxpinSegmentDurationMs=20000` 构建 → 起带 token 校验的 `phone/scripts/mock-server.mjs`（监听 8790）与 Metro → 用 curl 核对 mock 契约（错误配对码 401、正确码 200 拿 token、PUT 不带 token 401）→ 装包授权 → 设置 → 配对页填地址与配对码 → 核对 mock 的 `PAIR 200` 与 prefs 里的 `enc:` 密文（且没有明文 token）→ 开始录音 60 秒，核对静音下零分段（v0.1.1 同样 60 秒会切出 3 段）→ 关 VAD、开飞行模式，等 2 段入队并核对“待上传 N 段” → 关飞行模式，核对 2 分钟内全部上传（通知待上传 0 段 + mock PUT 增长）→ 截图 `/tmp/xpin-pairing.png` 与 `/tmp/xpin-stability.png` → 结束前关掉 mock、Metro 并 `adb emu kill`。

mock 的环境变量：`XPIN_MOCK_PORT`、`XPIN_MOCK_DIR`、`XPIN_MOCK_TOKEN`、`XPIN_MOCK_PAIR_CODE`、`XPIN_MOCK_PERMISSIVE=1`（退回 v0.1.1 的宽松模式，`smoke.sh` 用它）。`POST /_xpin/new-code` 是给冒烟脚本换新配对码用的测试口，不属于电脑端契约。

注意：模拟器麦克风只有静音，VAD 的分段质量和 Silero 在真机噪声下的表现必须在真机验证。

## 8. 已知缺口

- 真机专属：Doze 与厂商省电策略下的长时间存活、锁屏 8 小时电量与稳定性、Wi-Fi 休眠断连后的重传、真实来电与语音助手抢麦克风、真实语音下的 VAD 召回/误触发。模拟器只验证了静音流、断网重传与配对链路。
- `X-Xpin-Prev-Gap-Ms` / `X-Xpin-Interruption-Before` 仍按 v0.1.1 约定逐段上传；缺口只用本地 `GapLog` 记录、在状态页展示，没有单独的上传接口（等电脑端 v0.1.3 的缺口接口）。
- 扫码配对未实现（见第 4 节）。
- 本地清理只删 WAV，`queue.db` 里的 `done` 行保留（去重用）；`failed` 行需要人工处理，暂无 UI 重试按钮。

## 9. 给 v0.1.9 / 后续版本的接入点

- Opus：在 `SegmentSink.onSegmentClosed` 与 `WavWriter` 之间加编码器，`X-Xpin-Format` 改 `opus-webm`，队列行的 `trigger_kind` 与 `wav_path` 已经能表达。
- 缺口上传：`GapLog` 已经持久化 `GapRecord`，电脑端接口出来后直接把 `recent()`/全量发给 `/v1/gaps`。
- 失败段重试 UI：`SegmentQueue.failedEntries()` 已存在，加一个“重试”动作调 `requeue` 即可。
- 心跳与保活：`SessionWatch` 的 5 秒心跳可复用来判断“服务是否被系统杀掉”，配合开机拉起。
