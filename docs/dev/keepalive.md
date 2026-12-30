# 手机保活加固（v0.1.9）实现说明

写于 2026-12-30，对应 issue [#11](https://github.com/fanyeke/xpin/issues/11)。范围是 [04 文档](../04-架构与技术拆解.md) v0.1.9 的手机侧：L1 1.5（按机型引导）、L3 3.6（15 分钟自查与被杀上报）、L5 9.2 的事件上报。电脑端的事件存储与管理页由另一条线做，这里只负责把事件发到 `POST /v1/health`。录音、队列、缺口的基础见 [recorder.md](recorder.md) 与 [stability.md](stability.md)。

## 1. 模块一览

| 文件 | 职责 |
| --- | --- |
| `BrandGuide.kt` | 纯 Kotlin：解析 `oem-guides.json` 的 `BrandGuide` / `GuideStep` / `StepIntent`，`BrandResolver` 按别名选品牌 |
| `SelfCheck.kt` | 纯 Kotlin：`SelfCheckInput` → 五项 `checks`，`SelfCheckStore` 存最近一次与最近 50 条 |
| `HealthEvent.kt` | 纯 Kotlin：`HealthEvent`（`POST /v1/health` 的 body）、`HealthQueue`（最多 20 条待发）、`HealthEventLog`（最近 10 条展示用） |
| `HealthClient.kt` | `POST /v1/health` 客户端与 `HealthReporter`（先进先出冲队列） |
| `GuideData.kt` | `GuideCatalog`（读 `assets/oem-guides.json`，每进程一次）与 `GuideStore`（已做步骤落盘） |
| `GuideLauncher.kt` | 按 JSON 的 intent 跳系统设置，失败回退应用详情页 |
| `KeepAliveCenter.kt` | 安卓侧接线：采集真实状态 → 自查 → 存结果 → 记事件 → 冲队列 → 低优先级通知（`SelfCheckNotifier`） |
| `SelfCheckWorker.kt` | WorkManager 15 分钟周期任务 |
| `BootReceiver.kt` / `BootPrompt.kt` | `BOOT_COMPLETED` 只发提示通知，不启动麦克风前台服务 |
| `phone/src/keepalive/guide.ts` | RN 侧：按 brandId 取品牌条目、`去设置` / 退化文案 |
| `phone/src/keepalive/format.ts` | 自查摘要、事件文案、失败项中文名 |
| `phone/src/keepalive/SelfCheckCard.tsx` | 状态页的自查摘要与"立即自查" |
| `phone/src/keepalive/screens/GuideScreen.tsx` | 引导页（1.5）；顶部的「预览其他机型」选择器列出 `oem-guides.json` 的 11 个品牌，选中即按该品牌渲染步骤，并显示「当前识别：X」（识别不到时选择器默认展开，见 #27） |
| `phone/scripts/sync-compat.mjs` | 把 `compat/oem-guides.json` 同步到 RN 与安卓两处 assets |

## 2. 品牌判定（1.5）

原生模块的 `getDeviceProfile()` 暴露 `Build.MANUFACTURER` / `Build.BRAND` / `Build.MODEL` / `Build.VERSION.SDK_INT`，同时用 `BrandResolver` 给出 `brandId` / `brandName` / `osNames`。

匹配顺序（`BrandResolver.resolve`）：

1. 归一化：去首尾空白、转小写、去掉中间的空白与制表符；
2. 先比 `brandAliases`（`Build.BRAND` 命中即可）——`MANUFACTURER=OPPO`、`BRAND=OnePlus` 这类组合因此判成一加；
3. 再比 `manufacturerAliases`；
4. 都没命中取 `"fallback": true` 的条目（`google`：Pixel / 原生 Android）；
5. 数据读不出来（JSON 损坏、schemaVersion 不是 1、品牌列表为空）时 `BrandGuides.parse` 返回 `null`，`resolve` 返回 `null`，界面显示"没认出这台机型"并按 Pixel 条目引导，不猜品牌（G.3）。

`vivo` 条目带 `OriginOS` / `Funtouch OS` 两个系统名，`iqoo` 是它的别名，`steps` 比别的品牌多一步"后台高耗电"；华为多一步"休眠时保持网络连接"。

## 3. 引导数据来源与同步

单一来源是仓库根目录的 `compat/oem-guides.json`（来自分支 `docs/oem-compat`，PR #16，尚未合并）。本分支先把它复制进两处消费方：

| 路径 | 谁读 |
| --- | --- |
| `phone/src/assets/oem-guides.json` | RN 的 `guide.ts`（渲染步骤） |
| `phone/android/app/src/main/assets/oem-guides.json` | Kotlin 的 `GuideCatalog`（选品牌） |

同步：`node phone/scripts/sync-compat.mjs`。默认会把 `compat/oem-guides.json` 写进两处；`--check` 只校验不写；`compat/oem-guides.json` 还没进本分支时只校验两份拷贝互相一致。`phone/__tests__/keepalive/compat-sync.test.ts` 守住两份逐字节一致，数据一改就会红。

`compat/README.md` 记了同一件事。

**步骤数**：`docs/04` 1.5 把保活写成"自启动、电池白名单、锁任务卡"三步；JSON 每个品牌实际是 4–5 步（多一条"允许通知"，vivo 多"后台高耗电"，华为多"休眠时保持网络连接"）。本实现按 docs/05 第 8 节的交接约束渲染 `steps` 数组里的全部步骤，"让它一直在"在全部步骤都勾选后出现——三步保活（自启动 / 电池 / 锁定）是它的子集，通知那步与权限流程里的通知授权是同一件事的两处入口。

## 4. 引导页（1.5）

- 每步显示 `title`、`path`、`notes`；`已做` 勾选写 `SharedPreferences("xpin_recorder")` 的 `guide_done_<brandId>`，按品牌隔离，换机不继承。
- 按钮文案：`intent != null` → "去设置"；`intent == null` 且是 `battery` 步骤 → "去电池优化设置"；其余 → "去应用详情"，并附一行说明告诉用户落地在哪。
- 跳转（`GuideLauncher`）：`component` 或 `action` 启动，`data` 与 `extras` 里的 `{packageName}` / `{appLabel}` 运行时替换；任何异常（`ActivityNotFoundException`、`SecurityException`、OEM 组件被改名）都回退到 `ACTION_APPLICATION_DETAILS_SETTINGS`。没有 `intent` 的步骤直接走退化路径。
- 清单新增 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`：JSON 的 `battery` 步骤用 `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` + `package:{packageName}`，没有这个权限系统会拒。
- 入口：首页的"保活引导"按钮；权限流程末尾的"下一步：按机型保活引导"。
- 页面底部写明重启后需要用户自己点开始（文案与原生通知一致，见 `phone/src/keepalive/copy.ts` 与 `BootPrompt.kt`，jest 契约测试对齐）。

## 5. 每 15 分钟自查（3.6）

`SelfCheck.evaluate` 判定五项（Android 17 及以上六项），`ok` 与 `failures` 由 `checks` 派生（不会与事实漂移）：

| check | 事实来源 | 何时算异常 |
| --- | --- | --- |
| `service` | `RecorderRuntime.status().state` | 服务不在 `RECORDING` / `PAUSED` |
| `notification` | `NotificationManager.areNotificationsEnabled()` + `activeNotifications` 里有 3301 | 通知权限被关，或常驻通知不在通知栏 |
| `battery_optimization` | `PowerManager.isIgnoringBatteryOptimizations` | 不在 Doze 白名单 |
| `recent_segment` | `filesDir/segments` 里 `.wav` 的最新 mtime | 服务在录且超过 20 分钟没有新分段（没写过分段不算） |
| `battery` | `BatteryManager.BATTERY_PROPERTY_CAPACITY` | 低于 15%（读不到不算异常） |
| `local_network` | `LocalNetwork.granted(Build.VERSION.SDK_INT, checkSelfPermission)`，只在 `SDK_INT >= 37` 出现 | 未允许 `ACCESS_LOCAL_NETWORK`，手机连不上家里电脑 |

调度：

- `SelfCheckWorker` 是 WorkManager 的 15 分钟周期任务（`MainApplication.onCreate` 登记，`ExistingPeriodicWorkPolicy.KEEP`，重复调用不会重排）。WorkManager 只是兜底：Android 16 起作业配额按 standby bucket 限制，Doze 也会延迟它，所以还有手动入口。
- 状态页的"立即自查"按钮走 `runSelfCheckNow()`，跑的是同一个 `KeepAliveCenter.runSelfCheck()`。

落盘与展示：

- `SelfCheckStore` 写 `selfcheck_latest`（最近一次）与 `selfcheck_history`（最近 50 条）。坏行跳过，不猜。
- 状态页显示 `上次自查 07:12 · 4/5 正常`，有异常时再列"未通过：…"，下面是最近事件与"待上报 N 条"。
- 异常时发低优先级通知（channel `xpin_alerts`，IMPORTANCE_LOW，id 3302），正文是未通过项的中文说法；恢复后 `clearFailure` 清掉。
- RN 侧刷新：`phone/src/keepalive/refresh.ts` 给出 30 秒节流，`RecorderApp` 在挂载、`AppState` 回到 `active`、以及每次 `XpinRecorderStatus` 心跳时重新 `getKeepAliveStatus()`，所以后台 WorkManager 写完的新结果会自己出现在首页卡片上。

已知代价：开着 VAD 时安静房间不写分段，连续 20 分钟没声音会让 `recent_segment` 报异常并弹一条低优先级提醒。这条检查按需求原样实现，真机上如果太吵可以把阈值调大。

## 6. 被杀上报与开机

**被杀检测复用 v0.1.2 的 `SessionWatch`**（`session_open` + `session_alive_ms` 心跳，5 秒一次）：服务启动时 `beginSession` 若发现上次会话没有 `stop()`，返回一段 `app-killed` 缺口。v0.1.9 在这条路径上多做一件事——除了原来的 `GapLog.add`，再由 `KeepAliveCenter.recordKilled` 记一条 `type=killed` 的健康事件并立即上报（在服务的 IO 线程发，不阻塞主线程）。缺口不会重复记：`GapLog` 只写一次，`SessionWatch` 在 `beginSession` 里就把标志改回"本次会话已开"。正常 `stop()` 走 `endSession` 清标志，不产生缺口。

**开机**：`BOOT_COMPLETED` 落在 `BootReceiver`，它只做两件事——发一条"需要你点一下开始"的低优先级通知（channel `xpin_alerts`，id 3303），记一条 `type=booted` 的健康事件并冲队列。它不启动麦克风前台服务：Android 14+ 禁止从开机广播拉起 `microphone` FGS，也没打算绕。清单新增 `RECEIVE_BOOT_COMPLETED` 与 `exported="true"` 的 receiver。

## 7. 上报协议

```
POST /v1/health
Authorization: Bearer <token>
Content-Type: application/json; charset=utf-8

{"ts": 1767040000000, "deviceId": "…", "type": "selfcheck", "ok": true,
 "checks": {"service": true, "notification": true, "battery_optimization": true,
            "recent_segment": true, "battery": true}}
```

`type` 取 `selfcheck` / `killed` / `booted` / `gap`；`killed` 另带 `gap: {startedAtMs, endedAtMs, reason}`，`reason` 是 `app-killed`。`ok` 为 `false` 表示这次自查有未通过项，或这是一条被杀事件。

队列与重试（`HealthQueue` + `HealthReporter`）：

- 事件先入 `health_queue`（持久化，先进先出，最多 20 条，超出丢最旧）；
- 每次自查、被杀、开机都会冲一次队列；2xx 移出队列，401 立刻停整轮（不再空转），未配置地址或网络失败就留在队列里等下次自查重发；
- `health_log` 另存最近 10 条已生成的事件（不管有没有送达），状态页显示最近 5 条。

电脑端只要求「带 token 收下」，存储与管理页展示在另一条线。

## 8. 方法与验证

```sh
# Kotlin 单测（176 个，JVM，无设备）
cd phone/android && ./gradlew testDebugUnitTest

# RN 单测（60 个，jest + @testing-library/react-native）
cd phone && npx jest --ci

# 本机 CI（docs 校验 + phone jest + Android 单测）
bash scripts/ci.sh

# 构建 debug APK
cd phone/android && ./gradlew assembleDebug
```

本次新增的单测分组：品牌判定 `BrandResolverTest` 11，自查 `SelfCheckTest` 8 + `SelfCheckStoreTest` 4，健康事件与队列 `HealthEventTest` 7 + `HealthQueueTest` 5 + `HealthEventLogTest` 3，上报 `HealthClientTest` 3 + `HealthReporterTest` 4，引导进度 `GuideStoreTest` 4；RN 侧 `guide.test.tsx` 13、`status.test.tsx` 8、`copy.test.ts` 2、`compat-sync.test.ts` 2。

### 模拟器冒烟

```sh
bash phone/scripts/smoke-keepalive.sh
```

脚本做的事：起 `xpin-api36` AVD（`-port 5558 -read-only`，`ANDROID_SERIAL` 固定到这一台，不会撞到并行工作区的模拟器） → 构建 debug APK → 起带 token 校验的 `mock-server.mjs`（默认 8791，避开 v0.1.5 那条线的 8790）与 Metro → 装包、授权、走配对页拿 token → 进保活引导页（长页面会滚动查找）核对模拟器（Google）走的是 fallback 的 Pixel 条目（出现"自启动""电池""后台锁定"与"去应用详情"）→ 截图 `/tmp/xpin-keepalive.png` → 首页点"立即自查"，核对 mock 的 `HEALTH 200` 与 `/__health` 里的 `selfcheck` 事件、prefs 里的 `selfcheck_latest` → 点开始让服务跑起来，`adb shell am force-stop com.xpin` 杀进程，重新打开再点开始，核对 `/__health` 多了一条 `type=killed` 且 `gap.reason=app-killed`、prefs 的 `gap_log` 里有同一个缺口 → 截图 `/tmp/xpin-keepalive-status.png` → 结束前关掉 mock、Metro 与模拟器。

`GET /__health` 是冒烟用的测试口，不属于电脑端契约。

## 9. 已知缺口

- 所有 OEM 的 Intent 组件都**没有真机实测**：数据来自社区与涛声源码（见 05 文档），组件名随版本变；实现一律 try/catch 回退应用详情页，不在 UI 上承诺"一定能打开"。
- 真机上的自查频率受系统限制：WorkManager 的 15 分钟在 Doze、省电模式、Android 16 作业配额下会被延迟，模拟器上无法验证真实延迟。
- 模拟器只有 Google / AOSP 品牌，非 Pixel 品牌的**自动识别**仍只用单测覆盖；引导页加了「预览其他机型」选择器后，vivo / OPPO / 小米 的引导页可以在模拟器上手动选出来截图实证（`smoke-keepalive.sh` 出 `/tmp/xpin-guide-{vivo,oppo,xiaomi}.png`），但 ROM 上的真实开关行为仍只能真机验证。
- 开机广播只在模拟器上能手动 `am broadcast` 验证（脚本没做），真机重启后的通知与 Doze 白名单保持性要真机确认。
- `recent_segment` 在 VAD 打开、环境长时间安静时会误报（见第 5 节）。
- 电脑端的管理页展示与事件存储不在本分支。
