# 附录：机型兼容与保活来源清单

调研日期：2026-12-29。对应正文 [docs/05 机型兼容与保活](../05-机型兼容与保活.md)。

标签：

- **官方 Android 文档**：developer.android.com / source.android.com。
- **厂商官方**：品牌官网、官方支持站、官方社区/官方用户手册。
- **DKMA**：dontkillmyapp.com（厂商排名与用户设置汇总）。
- **社区线索 / 开源参考**：只用于补足菜单路径、Intent 组件或别名，不等同于厂商承诺，已逐条标注。
- “检索” = 2026-12-29 抓取时的日期；页面没有标注更新日期。`SPA` = 页面为前端渲染，正文以搜索索引快照核对。

## A. Android 官方文档

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| A1 | Behavior changes: apps targeting Android 12 | https://developer.android.com/about/versions/12/behavior-changes-12 | 更新 2026-12-24 | 后台不能启动 FGS（例外清单）；exact alarm 权限 |
| A2 | Restrictions on starting a foreground service from the background | https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start | 更新 2026-12-24 | while-in-use 权限（麦克风/相机/位置）即使在例外里也不能在后台创建；Android 14+ 该情况抛 `SecurityException` |
| A3 | Notification runtime permission | https://developer.android.com/develop/ui/views/notifications/notification-permission | 更新 2026-12-24 | Android 13+ `POST_NOTIFICATIONS`；FGS 启动不强制权限；拒绝后 FGS 通知只在任务管理器可见 |
| A4 | Foreground service types are required (Android 14) | https://developer.android.com/about/versions/14/changes/fgs-types-required | 更新 2026-09-21 | 必须声明 FGS 类型；`microphone` 需要 `FOREGROUND_SERVICE_MICROPHONE` 与 `RECORD_AUDIO`；类型列表 |
| A5 | Behavior changes: apps targeting Android 15 or higher | https://developer.android.com/about/versions/15/behavior-changes-15 | 更新 2026-12-24 | `BOOT_COMPLETED` 限制类型；dataSync 6h/24h 超时；`SYSTEM_ALERT_WINDOW` 限制；测试用 adb 命令 |
| A6 | Changes to foreground service types (Android 15) | https://developer.android.com/about/versions/15/changes/foreground-service-types | 更新 2026-03-03 | 逐类型说明：Microphone “target Android 14 (API 34) or higher 不能由 BOOT_COMPLETED 启动”；camera / mediaProjection 等自 15 起 |
| A7 | Foreground service types（microphone 小节） | https://developer.android.com/develop/background-work/services/fgs/service-types | 更新 2026-12-24 | `microphone` 类型定义、权限、while-in-use 不能后台创建、不能 BOOT_COMPLETED 启动 |
| A8 | Behavior changes: apps targeting Android 16 or higher | https://developer.android.com/about/versions/16/behavior-changes-16 | 更新 2026-12-24 | 检查页面未发现新的麦克风 FGS 限制；健康权限等其它变更 |
| A9 | Android 16 summary | https://developer.android.com/about/versions/16/summary | 更新 2026-03-03 | 本地网络权限（target 16+ opt-in）；JobScheduler 配额变更 |
| A10 | Behavior changes: apps targeting Android 17 or higher | https://developer.android.com/about/versions/17/behavior-changes-17 | 更新 2026-12-24 | `ACCESS_LOCAL_NETWORK` 强制；后台音频加固摘要；本地网络权限细节 |
| A11 | Android 17 summary | https://developer.android.com/about/versions/17/summary | 更新 2026-11-09 | `BYPASS_CONCURRENT_RECORD_AUDIO_RESTRICTION` 新权限（并发录音）；`ACCESS_LOCAL_NETWORK`；audio hardening |
| A12 | Background audio hardening (Android 17) | https://developer.android.com/about/versions/17/changes/bg-audio | 更新 2026-12-24 | 后台音频加固只点名播放/音频焦点/音量 API；VOIP 录音按既有要求；while-in-use / FGS 能力解释 |
| A13 | Local network permission | https://developer.android.com/privacy-and-security/local-network-permission | 更新 2026-12-04 | target 37+ 强制 `ACCESS_LOCAL_NETWORK`；属于 `NEARBY_DEVICES` 组；TCP/UDP/mDNS 都要；target ≤36 不要声明/请求 |
| A14 | Optimize for Doze and App Standby | https://developer.android.com/training/monitoring-device-state/doze-standby | 更新 2026-10-22 | Doze 停网/忽略 wakelock/延迟 JobScheduler；`isIgnoringBatteryOptimizations()`；`ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS` / `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`；Play 政策 |
| A15 | Optimize power: resource limits / power details | https://developer.android.com/topic/performance/power/power-details | 更新 2026-05-19 | Android 16 起 JobScheduler 配额按 standby bucket 计算，即使 App 正在运行 FGS；WorkManager 受此限制 |
| A16 | App standby buckets | https://developer.android.com/topic/performance/appstandby | 更新 2026-12-04 | 用户显式“无限制”的 App 豁免 restricted bucket |
| A17 | Build reference（`MANUFACTURER`、`BRAND`） | https://developer.android.com/reference/android/os/Build | 更新 2026-12-17 | 字段语义：MANUFACTURER = 厂商，BRAND = 消费品牌；不保证取值 |
| A18 | PowerManager reference | https://developer.android.com/reference/android/os/PowerManager | 更新 2026-12-17 | `isIgnoringBatteryOptimizations()`、`isPowerSaveMode()`、`isDeviceIdleMode()`、`isInteractive()` |
| A19 | ActivityManager reference | https://developer.android.com/reference/android/app/ActivityManager | 更新 2026-12-17 | `isBackgroundRestricted()`、`getHistoricalProcessExitReasons()`、`getMyMemoryState()`、`getRunningServices()` 废弃且只返回调用方自己的服务 |
| A20 | NotificationManager reference | https://developer.android.com/reference/android/app/NotificationManager | 更新 2026-12-17 | `areNotificationsEnabled()`、`getActiveNotifications()` |
| A21 | Settings reference | https://developer.android.com/reference/android/provider/Settings | 更新 2026-12-17 | `ACTION_APP_NOTIFICATION_SETTINGS`、`ACTION_APPLICATION_DETAILS_SETTINGS`、`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`、`ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS` |
| A22 | ConnectivityManager reference | https://developer.android.com/reference/android/net/ConnectivityManager | 更新 2026-12-17 | `getRestrictBackgroundStatus()`：后台数据限制状态 |
| A23 | ActivityManager.RunningAppProcessInfo reference | https://developer.android.com/reference/android/app/ActivityManager.RunningAppProcessInfo | 更新 2026-12-17 | `IMPORTANCE_FOREGROUND_SERVICE`（进程重要性） |
| A24 | Android privacy indicators（AOSP） | https://source.android.com/docs/core/permissions/privacy-indicators | 更新 2026-12-16 | Android 12+ 麦克风/相机使用期间状态栏指示器；用户可点开看哪个 App 在用 |
| A25 | ApplicationExitInfo reference | https://developer.android.com/reference/android/app/ApplicationExitInfo | 更新 2026-12-17 | 进程死亡原因：`REASON_SIGNALED`、`REASON_LOW_MEMORY`、`REASON_EXCESSIVE_RESOURCE_USAGE`、`REASON_OTHER`、`REASON_USER_REQUESTED`、`getImportance()`、`getStatus()`、`getDescription()` |
| A26 | AudioManager reference | https://developer.android.com/reference/android/media/AudioManager | 更新 2026-12-17 | `isMicrophoneMute()`（麦克风被系统静音时自查）；音频焦点与麦克风相关 API |

## B. dontkillmyapp.com（DKMA）

查询方式：`https://dontkillmyapp.com/api/v2/<brand>.json` 与品牌页面，2026-12-29 抓取。award 分数越高越凶。

| 编号 | 品牌 / 页面 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| D1 | vivo | https://dontkillmyapp.com/vivo | 查询 2026-12-29 | award 3 / 第 11；海外路径（More settings > Applications > Autostart；i Manager 旧版；电池 > 后台高耗电 / Background power consumption management；应用电池优化；任务栏/最近任务锁定） |
| D2 | OPPO | https://dontkillmyapp.com/oppo | 查询 2026-12-29 | award 4 / 第 8；ColorOS 启动管理、应用电池用量、电源节省模式、最近任务固定 |
| D3 | OnePlus | https://dontkillmyapp.com/oneplus | 查询 2026-12-29 | award 5 / 第 3；最近任务锁定、电池优化、App Auto-Launch、Advanced optimization、Sleep standby；设置会被固件更新重置 |
| D4 | realme | https://dontkillmyapp.com/realme | 查询 2026-12-29 | award 3 / 第 12；应用电池管理选项（Allow auto-launch / foreground / background / optimize）；省电模式、性能模式、App quick freeze |
| D5 | Xiaomi | https://dontkillmyapp.com/xiaomi | 查询 2026-12-29 | award 5 / 第 2；最近任务锁定；MIUI 14 “Background autostart”；安全中心自启动；安全中心电池“无限制”；MIUI optimization；开发者侧 `XomaDev/MIUI-autostart` 检查方案 |
| D6 | Huawei | https://dontkillmyapp.com/huawei | 查询 2026-12-29 | award 5 / 第 1；App launch 手动管理；Startup manager；电池优化；PowerGenie 白名单与 ADB 卸载线索 |
| D7 | Samsung | https://dontkillmyapp.com/samsung | 查询 2026-12-29 | award 5 / 第 4；后台使用限制、休眠/深度休眠/未使用应用列表；Android 13 起无 Lock Recent App / Optimize battery usage；One UI 6.0 官方承诺引述（2024-07） |
| D8 | Motorola | https://dontkillmyapp.com/motorola | 查询 2026-12-29 | award 3 / 第 13；Improve battery while inactive（`com.motorola.batterycare`）；应用电池用量 → Unrestricted；Adaptive Battery；Background activity restrictions |
| D9 | AOSP / Google（stock_android） | https://dontkillmyapp.com/stock_android | 查询 2026-12-29 | award 0；Pixel / Nexus 最接近原生；Background restrictions 与 Battery optimization 路径；Doze |
| D10 | Honor（404） | https://dontkillmyapp.com/api/v2/honor.json | 查询 2026-12-29（404） | 无荣耀条目；不是 0 分，是没有数据 |
| D11 | Nothing（404） | https://dontkillmyapp.com/api/v2/nothing.json | 查询 2026-12-29（404） | 无 Nothing 条目；不是 0 分，是没有数据 |

## C. 品牌来源

### C.1 vivo

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| V1 | vivo 官网服务 FAQ：开机速度慢、卡顿怎么办？ | https://www.vivo.com.cn/service/questions/all?categoryId=139&questionId=1016 | 检索 2026-12-29 | i管家 > 应用管理 > 权限管理 > 自启动 |
| V2 | vivo 官网服务 FAQ：如何使用一键加速功能清理后台程序？ | https://m.vivo.com.cn/service/questions/all?categoryId=139&questionId=1127 | 检索 2026-12-29 | i管家 → 应用管理 → 权限管理 → 权限 → 自启动；多任务界面锁定图标、下拉解除锁定 |
| V3 | vivo 客服知识页 | https://kefu.vivo.com.cn/robot/imgmsgData/3dfcdb616d0542b4baa4e9ead6d75c5e/index_1.html | 发布 2023-01-03 | 设置 → 应用与权限 → 权限管理 → 权限 → 自启动；卡片式后台下滑加锁；设置 → 电池 → 后台耗电管理 → 允许后台高耗电 |
| V4 | vivo 使用手册（PD1708 电池页） | https://www.vivo.com.cn/instructions/index?modelName=PD1708&pageId=26652 | 检索 2026-12-29 | 设置 > 电池 > 后台高耗电；耗电管控 |
| V5 | vivo 官方社区：iQOO 手机性能调度与续航优化技巧 | https://bbs.vivo.com.cn/newbbs/thread/38634020 | 发布 2025-07-16 | i管家 → 应用管理 → 自启动管理；后台高耗电 |
| V6 | vivo 俄罗斯官网 FAQ（应用管理） | https://www.vivo.com/ru/support/questionList?categoryId=10027&FAQId=10257 | 检索 2026-12-29 | 海外 Funtouch/OriginOS 路径：设置 > 电池 > 后台高耗电；设置 > 更多设置 > 应用 > 自启动 |
| V7 | vivo 官方社区：vivo X100 怎么强制某个 APP 后台运行 | https://bbs.vivo.com.cn/newbbs/thread/37687293 | 发布 2024-08-16 | 用户报告：自启动、后台、高耗电都开仍可能被杀（不是官方承诺，作为风险线索） |

### C.2 OPPO

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| O1 | OPPO 官方支持（台湾）：应用程式耗电量管理 | https://support.oppo.com/tw/service-news/services-/_/?curPage=1&selModelsId=%E6%89%8B%E6%9C%BA | 检索 2026-12-29（SPA） | ColorOS 12+：设定 > 电池 > 应用程式省电 > 选择 App > 允许前景活动 / 允许背景活动 / 允许自动启动 / 允许此应用启动其他应用或服务；ColorOS 12 前：设定 > 电池 > 应用程式电池管理 |
| O2 | OPPO 官方支持（大陆检索）：耗电异常优化的设置方法 | https://support.oppo.com/cn/answer/?kw=%E8%80%97%E7%94%B5%E5%BC%82%E5%B8%B8%E4%BC%98%E5%8C%96 | 检索 2026-12-29（SPA） | ColorOS：设置 > 电池 > 省电设置 > 应用耗电管理 > 选择应用 > 完全允许后台行为 / 智能优化后台运行 / 限制后台运行；旧版：更多设置 / 高级设置 > 耗电异常优化；氢OS：电池优化 > 智能控制 |
| O3 | CSDN（AirDroid 官方账号）：OPPO 手机让 APP 保持后台运行 | https://blog.csdn.net/AirDroid_cn/article/details/148259243 | 检索 2026-12-29；社区线索 | ColorOS 7：应用信息 > 耗电管理 > 允许后台运行；应用管理 > 自启动管理 |
| O4 | OPPO 官方支持（大陆检索）：应用速冻的介绍 | https://support.oppo.com/cn/answer/?kw=%E5%BA%94%E7%94%A8%E9%80%9F%E5%86%BB | 检索 2026-12-29（SPA） | 应用速冻：允许自启动和允许关联启动都关闭时，后台约 5 分钟未使用的应用被速冻 |

### C.3 OnePlus

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| P1 | OnePlus 7T 用户手册（英文 PDF） | https://service.oneplus.com/content/dam/support/user-manuals/common/OnePlus_7T_User_Manual_EN.pdf | 官方手册；检索 2026-12-29 | OxygenOS Battery optimization / 电池设置存在；作为旧 OxygenOS 路径依据 |
| P2 | 一加社区：更新金标之后 gkd 老是掉后台 | https://bbs.oneplus.com/thread/2131607905755987968 | 检索 2026-12-29（SPA）；社区线索 | 一加 13 ColorOS：耗电管理改成“完全允许后台行为”，最近任务卡片锁定，自启动打开 |
| P3 | 一加社区：关于 c12 | https://bbs.oneplus.com/thread/6290322 | 检索 2026-12-29（SPA）；社区线索 | 设置 > 电池 > 应用耗电管理 > 选择应用 > 允许完全后台行为 / 允许应用自启动 |
| P4 | 华为健康官方支持：Allowing background activities on OnePlus phones | https://consumer.huawei.com/ph/support/content/en-us15848666/ | 检索 2026-12-29 | 设置搜“App battery management”，打开 Allow background activity 与 Allow auto launch |

### C.4 realme

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| R1 | realme 官方支持：耗电异常优化的设置方法 | https://www.realme.com/cn/support/kw/doc/2057590 | 更新 2025-11-17 | realme UI 7/6：设置 > 电池 > 省电设置 > 应用耗电管理 > 选择应用（完全允许后台行为 / 智能优化后台运行 / 限制后台运行）；5/4：更多设置 > 耗电异常优化；3：高级设置；2：更多 |
| R2 | realme 官方支持：允许完全后台行为的设置方法 | https://www.realme.com/cn/support/kw/doc/2057709 | 更新 2025-11-17 | realme UI 各版本“允许完全后台行为”路径 |
| R3 | realme 官方支持：如何保持软件在后台运行 | https://www.realme.com/cn/support/kw/doc/2027177 | 更新 2024-09-02 | 后台应用锁定（最近任务右上角三点）；关闭省电模式；长按桌面应用 > 应用详情 > 耗电管理 > 打开应用自启动 / 允许完全后台行为 |

### C.5 小米 / Redmi / POCO

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| X1 | Xiaomi 官方 FAQ：How to switch on/off the Background autostart for APPs on the Xiaomi 14T Pro? | https://www.mi.com/uk/support/faq/details/KA-507611/ | 检索 2026-12-29 | 设置 → 应用 → 权限 → 后台自动启动 |
| X2 | Xiaomi 官方 FAQ（繁体）：如何開啟/關閉 Xiaomi 14T Pro 上 APP 的後台自動啟動功能？ | https://www.mi.com/hk/support/faq/details/KA-510909/ | 检索 2026-12-29 | 设置 → 应用 → 权限 → 后台自动启动（中文文案） |
| X3 | Xiaomi 官方 FAQ：Why can’t certain APPs access the Internet after unlocking the Xiaomi 15? | https://www.mi.com/my/support/faq/details/KA-538010/ | 检索 2026-12-29 | 后台电池保护策略；设置 → 电池 → 选择应用 → 无限制（No restrictions） |
| X4 | Xiaomi 官方 FAQ：REDMI Watch 6 NFC FAQ（含后台权限步骤） | https://www.mi.com/global/support/faq/details/KA-694584/ | 检索 2026-12-29 | 设置 → 应用 → 找到应用 → Power → No restrictions；加入白名单并锁定后台运行 |
| X5 | SmsForwarder PR #552（红米启动提示） | https://github.com/pppscn/SmsForwarder/pull/552 | 检索 2026-12-29；社区线索 | Redmi Note 11 5G：`Build.BRAND = "Redmi"`、`Build.MANUFACTURER = "Xiaomi"` |

### C.6 华为

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| H1 | 华为官方支持：华为手机/平板应用无法后台运行怎么办？ | https://consumer.huawei.com/cn/support/content/zh-cn00428704/ | 检索 2026-12-29 | 适用版本：EMUI 11–16、HarmonyOS 5.0 以下；多任务下拉加锁；应用启动管理 → 关闭自动管理 → 勾选允许后台活动；电池优化 → 不允许；关闭省电模式；休眠时始终保持网络连接 |
| H2 | 华为官方支持：HarmonyOS 5 及以上版本手机/平板管家相关功能（如应用自启动管理）变更说明 | https://consumer.huawei.com/cn/support/content/zh-cn16056653/ | 检索 2026-12-29 | HarmonyOS 5+ 把应用启动管理等管家功能改为系统自动管控，不再手动设置 |
| H3 | 华为开发者问答：HarmonyOS 升级后部分旧版 APK 无法安装 | https://developer.huawei.com/consumer/cn/forum/topic/0202202686633827516 | 检索 2026-12-29 | HarmonyOS 5（NEXT）移除 AOSP 兼容层，不支持安装/运行 Android APK |
| H4 | 华为开发者论坛：鸿蒙系统，如何跳转至【应用自启动】页面？ | https://developer.huawei.com/consumer/cn/forum/topic/0202587532873160096 | 提问 2021-06-11；回复 2021–2023 | 官方回复“目前不支持此功能”；开发者提到 `com.huawei.systemmanager/.appcontrol.activity.StartupAppControlActivity` 需要 `com.huawei.permission.external_app_settings.USE_COMPONENT`；另有 `StartupNormalAppListActivity` 的社区代码 |

### C.7 荣耀

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| HN1 | 荣耀官方支持：荣耀手机/平板应用后台运行一段时间再次进入时会重新启动 | https://www.honor.com/cn/support/content/zh-cn00406916/ | 检索 2026-12-29 | 设置搜索“启动管理 / 应用启动管理” → 关闭自动管理 → 勾选允许后台活动；电池优化 → 小三角 → 所有应用 → 不允许；多任务界面下拉卡片加锁 |
| HN2 | 荣耀俱乐部：叮叮门锁（荣耀答答团回复） | https://club.honor.com/cn/thread-30102973-1-1.html | 发布 2026-03-18 | 长按应用图标 → 应用信息 → 耗电详情 → 启动管理 → 关闭自动管理 → 手动管理打开“允许自启动、允许关联启动、允许后台活动”三个开关；多任务下滑加锁 |
| HN3 | 荣耀俱乐部：应用自启动是设置手动好还是自动管理好呢？（荣耀答答团回复） | https://club.honor.com/cn/thread-29510754-1-1.html | 发布 2025-06-22 | 设置中搜索并进入应用启动管理，关闭自动管理，手动选择允许自启动 / 允许关联启动 / 允许后台活动 |

### C.8 三星

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| S1 | 三星官方支持：优化 Galaxy 电池 | https://www.samsung.com.cn/support/galaxy-battery/optimization/ | 检索 2026-12-29 | 设置 → 智能管理器 → 电池 → 后台控制 → 选择应用 → 开启后台运行 → 点不受限制；受限制 / 深度休眠说明；关闭自适应电池等提示 |
| S2 | 三星官方支持：当您的三星 Galaxy 设备电池耗电过快时该怎么办 | https://www.samsung.com.cn/support/mobile-devices/what-to-do-when-your-samsung-galaxy-device-battery-drains-faster/ | 最后更新 2025-12-30 | 设置 → 电池 → 后台控制 → 选择应用 → 深度休眠；休眠 / 深度休眠区别；智能管理器立即优化 |

### C.9 摩托罗拉

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| M1 | Motorola 官方帮助：Extend battery life（英文） | https://help.motorola.com/hc/7173/16/global/en-us/CGd0e521.html | 检索 2026-12-29 | 设置 > 电池 > 管理背景应用程序 → 打开；背景使用 > 智慧使用 > 选择应用 > 一律允许（Always allow）；Smart use / Always allow / Don't allow 三档 |
| M2 | Motorola 官方帮助：延長電池使用時間（繁体中文） | https://help.motorola.com/hc/3667/15/global/zh-tw/CGd0e521.html | 检索 2026-12-29 | 中文路径：設定 > 電池 > 管理背景應用程式 → 在背景使用 > 智慧使用 → 選取應用 → 一律允許 |
| M3 | Motorola 官方帮助：Adjust special app access | https://help.motorola.com/hc/5508/16/global/en-us/T1809172408sS3.html | 检索 2026-12-29 | 特殊应用权限中存在 Battery optimization；一般无需调整 |
| M4 | Motorola 官方帮助：Extend battery life（moto 机型页） | https://help.motorola.com/hc/3747/16/global/en-us/CGd0e521.html | 检索 2026-12-29 | “管理背景应用程序”仅在内存大于 4GB 的机型上可用 |

### C.10 Nothing / CMF

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| N1 | Nothing 官方支持：My apps won't run. What can I do? | https://support.nothing.tech/hc/en-us/articles/22754437093009-My-apps-won-t-run-What-can-I-do | 更新 2026-12-26 | 长按应用图标 → App information → App battery usage → Manage battery usage → Optimise；另有 2026-12-25 版“What do I do if apps won't run?”（App Info > Battery > Manage Battery Usage > Optimised） |
| N2 | Nothing 官方支持：How do I restrict apps from using network data in the background? | https://support.nothing.tech/hc/en-us/articles/43227891422737-How-do-I-restrict-apps-from-using-network-data-in-the-background | 更新 2026-12-22 | 长按应用图标 → App info > Mobile data & WiFi → 关闭后台数据（确认 App info 入口） |
| N3 | Nothing 官方支持：How do I enable battery saver on my Phone? | https://support.nothing.tech/hc/en-us/articles/36457173051537-How-do-I-enable-battery-saver-on-my-Phone | 更新 2026-12-21 | 省电模式通过快捷设置开启；电量低于 20% 提示 |
| N4 | Nothing Community：Background Apps Pausing on Nothing Phone 3 | https://nothing.community/d/46952-background-apps-pausing-on-nothing-phone-3-anyone-else/15 | 检索 2026-12-29；社区线索 | 用户路径：app info > app battery usage > allow background usage > unrestricted；adb 设 WHITELIST/EXEMPTED；仍有 App 被系统关闭 |
| N5 | dev.to：Why Does My Nothing Phone Stop the Camera App With the Screen Off? | https://dev.to/superfunicular/why-does-my-nothing-phone-stop-the-camera-app-with-the-screen-off-unrestricted-battery-adaptive-5a8 | 文末标注 Checked 2026-12-13；社区分析 | Nothing OS 三档电池模式、Adaptive Battery、Sleep Standby Optimisation（明确标用户报告）、锁定最近任务、引用 Nothing 官方支持文章 |

### C.11 Pixel / 原生 Android

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| G1 | Google Pixel 帮助：Keep Adaptive Battery & battery optimization on | https://support.google.com/pixelphone/answer/7015477 | 页面未标更新日期；检索 2026-12-29 | Settings → Apps → See all apps → app → App battery usage → Allow background usage → Optimized；Adaptive Battery 路径（Battery → Battery Saver → Adaptive Battery） |
| G2 | Google Pixel 支持社区线程：Am/fm radio shuts down when screen goes to sleep | https://support.google.com/pixelphone/thread/309501163/am-fm-radio-shuts-down-when-screen-goes-to-sleep | 检索 2026-12-29；社区线索 | 用户回复提到 Settings > Apps > See all apps > app 允许 unrestricted battery；说明 Pixel 也有“不受限制” |

## D. 开源参考与社区线索

| 编号 | 标题 | URL | 日期 | 用到哪些结论 |
|---|---|---|---|---|
| C1 | 涛声 TaoSheng（0xCoach/TaoSheng），commit `24153279a37131ca236f44aa6882256d07069ae6`（2026-12-29 16:15 UTC） | https://github.com/0xCoach/TaoSheng/tree/24153279a37131ca236f44aa6882256d07069ae6 | 检索 2026-12-29 | `capture/AndroidSetupGuide.kt`：小米自启动与省电策略组件、华为/荣耀启动管理组件、OPPO/vivo 只跳应用详情页；`capture/PhoneVendor.kt`：厂商别名表；`scheduling/BackgroundSystem.kt` 与 `transcribe/BackgroundSystemInfo.kt`：华为/荣耀/鸿蒙/卓易通判定；`capture/CaptureWatchdog.kt`：15 分钟 WorkManager 巡检与心跳告警；`capture/CaptureTuning.kt`：`HEARTBEAT_MS = 60_000`。FSL-1.1-MIT；只读参考，未复制代码 |
| C2 | Mozilla android-components：ManufacturerCodes.kt | https://raw.githubusercontent.com/mozilla-firefox/firefox/main/mobile/android/android-components/components/support/utils/src/main/java/mozilla/components/support/utils/ManufacturerCodes.kt | 检索 2026-12-29 | 常用 `Build.MANUFACTURER` 常量：Huawei、Samsung、Xiaomi、OnePlus、OPPO、realme 等；来源注明 Google zero-touch 厂商名 |
| C3 | @wahibimoh/capacitor-dont-kill-my-app 7.25.0（源码包） | https://www.npmjs.com/package/@wahibimoh/capacitor-dont-kill-my-app/v/7.25.0 | 检索 2026-12-29；社区库 | 各品牌自启动组件链：Xiaomi `AutoStartManagementActivity`；Huawei `StartupNormalAppListActivity`；Honor `ProtectActivity`；OPPO / realme `com.coloros.safecenter...StartupAppListActivity`（3 个候选）；vivo `AddWhiteListActivity` / `BgStartUpManagerActivity`；Samsung `com.samsung.android.sm.ui.battery.BatteryActivity`；OnePlus `ChainLaunchAppListActivity` |
| C4 | junksidetm/Autostart-Manager README | https://github.com/junksidetm/Autostart-Manager | 检索 2026-12-29；社区开源 | 组件签名：ColorOS `com.coloros.safecenter.permission.startup.StartupAppListActivity`、`com.oplus.battery.settings.AppBatteryManagerActivity`；Xiaomi；Huawei/Honor；vivo `com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity`；Samsung `com.samsung.android.sm.battery.ui.BatteryActivity` |
| C5 | StackOverflow: How to open MIUI system Activity programmatically | https://stackoverflow.com/questions/45138266/how-to-open-miui-system-activity-programmatically | 检索 2026-12-29；社区线索 | `com.miui.powerkeeper/.ui.HiddenAppsConfigActivity` 与 `package_name` / `package_label` extra |
| C6 | StackOverflow: How to enable autostart option programmatically in Samsung devices? | https://stackoverflow.com/questions/59607933/how-to-enable-autostart-option-programmatically-in-samsung-devices | 检索 2026-12-29；社区线索 | Samsung `com.samsung.android.lool` 的电池 Activity 候选与版本差异 |
| C7 | 火山引擎开发者文章：OPPO 设备后台服务权限问题——缺失 `oppo.permission.OPPO_COMPONENT_SAFE` | https://www.volcengine.com/article/709412 | 检索 2026-12-29；社区线索 | 第三方跳转 ColorOS 自启动页会因私有权限被拒（SecurityException）；建议回退应用设置页 |
| C8 | Android_CN_OAID PR #120：荣耀判断逻辑优化 | https://github.com/gzu-liyujiang/Android_CN_OAID/pull/120 | 检索 2026-12-29；社区线索 | 荣耀识别需同时检查 `Build.MANUFACTURER` 与 `Build.BRAND`，只看 BRAND 会漏判 |

## E. 统计与说明

- 来源条目：A 26 条，B 11 条，C（品牌）43 条，D（开源 / 社区）8 条，共 88 条（其中 D10、D11 为 DKMA 404 负证据）。
- 构成：Android 官方 26 条；DKMA 11 条；厂商官方页面 / 手册 / 官方社区 35 条；社区线索 / 开源参考 16 条。
- 所有 URL 在 2026-12-29 抓取；SPA 页面（OPPO 支持站）与 403 页面（Nothing 支持站直接 curl）用搜索索引 / 支持中心 API 核对正文。
- 社区来源只用于补足路径、Intent 组件与别名；不得当作厂商承诺。所有品牌路径与 Intent 均为**资料**，本轮没有真机验证。
