# 隔夜执行报告：v0.1.x（2026-12-29 夜 → 12-30 晨）

授权：用户 2026-12-29 23:54 交给我隔夜自主执行 v0.1.x；GitHub 建仓、按 dev-flow 走、严格 TDD、CI 只在本机跑、素材可自取。PR 一律不合并，等早上验收。

## 一页结论

| 项 | 状态 |
|---|---|
| 仓库与 tracker | 私有 `fanyeke/xpin`，GitHub Issues，绑定 `.agents/dev-flow.json`；父 issue #1，子 #2–#13 |
| 本机 CI | `scripts/ci.sh`：verify-docs、server typecheck/test、phone jest、Android 单测 |
| 电脑端 v0.1.0 | 完成，PR #15，99 个测试，26 分钟真实音频 86 秒转完 |
| 手机端 v0.1.1 | 完成，PR #17，Kotlin 47 + jest 26 个测试，模拟器冒烟含来电恢复 |
| 机型兼容调研 | 完成，PR #16，11 品牌 46 步 88 来源 |
| 安卓环境 | 完成，PR #14，RN 0.89.1，API 36 模拟器可启动 |
| v0.1.2 稳定性（手机） | 完成，PR #20，Kotlin 127 + jest 35 个测试；静音 60 秒 0 段，断网入队恢复补传 |
| v0.1.3 转写提供方 | 完成，PR #19，196 个测试；SenseVoice 26 分钟 32.9 秒，默认 sensevoice → whisper 回退 |
| v0.1.4 卡片 Agent | 完成，PR #18，242 个测试；真实一天 6 张卡六模板各一，白名单 28 例矩阵 |
| v0.1.5 / v0.1.6 / v0.1.8 / v0.1.9 | 进行中 |

## PR 与合并顺序

堆叠 PR 要按顺序合并，每合一个把下一个的 base 改到 main：

1. 手机线：#14 `chore/phone-scaffold` → #17 `feat/v0.1.1-recorder` → #20 `feat/v0.1.2-stability` → v0.1.5 与 v0.1.9 两个 PR（base 都指向 #20 的分支）
2. 电脑线：#15 `feat/v0.1.0-server-skeleton` → #19 `feat/v0.1.3-asr-providers` → v0.1.8 PR（base 指向 #19 的分支）；#15 → #18 `feat/v0.1.4-card-agent` → v0.1.6 PR（base 指向 #18 的分支）
3. 文档线：#16 `docs/oem-compat`，独立，可随时合

## 怎么验收（约 15 分钟）

1. 电脑端：合并 #15 后在 `server/` 执行 `npm install && npm run start`，浏览器打开 `http://127.0.0.1:8787/`，拖一段 WAV 到 `data/inbox/`，一分钟内时间轴出现，点一句能播。
2. 手机端：合并 #14、#17 后 `cd phone/android && ./gradlew assembleDebug`，启动模拟器 `emulator -avd xpin-api36`，`cd phone && npx react-native run-android`；点"开始"，通知栏出现"录音中"；20 秒后 `adb shell ls /data/data/com.xpin/files/segments` 有 WAV。
3. CI：仓库根目录 `bash scripts/ci.sh`，末行应为 `CI: PASS`。

## 过夜里的决定（可逆，早上可改）

- 分段格式：v0.1.1 手机直录 PCM16 WAV（每 5 分钟 9.6 MB），Opus 压缩放 v0.1.2 之后，因为 VAD 要原始 PCM。
- 上传接口：按契约定为 `PUT /v1/segments/{id}`，元数据走 `X-Xpin-*` 头；`POST` 作兼容别名，v0.1.2 删除。
- 卡片流水线：用内置 fetch 两段调用，没上 `@earendil-works/pi-agent-core`；等需要工具循环（v0.1.6 记忆、Skill）再评估。
- 卡片模板：六种为起点库，Agent 可在白名单内组合新模板并命名。
- 配对：先做 6 位配对码 + 手动地址，扫码作为可选。
- Node 门槛提到 22.5（`node:sqlite`）。

## 已知缺口（真机才能验）

- OEM 保活、锁屏 8 小时、Doze、Wi-Fi 休眠、真实来电、电量与发热：模拟器只能验流程。
- 机型兼容全部为"资料"，0 条实测；用户手机品牌未知。
- 云 ASR 未真实调用；SenseVoice 时间戳为子段粒度。

## 更新记录

- 01:50 #14、#15、#16、#17 开出；v0.1.2、v0.1.3、v0.1.4 派出。
- 02:10 #18 卡片 Agent 完成；02:35 #19 转写提供方完成；02:50 #20 手机稳定性完成。v0.1.5、v0.1.6、v0.1.8、v0.1.9 派出。
- 02:40 v0.1.2 的代理被模型连接断开一次，从断点恢复后完成；冒烟脚本最后一行修复后未整条重跑（结论由 mock 日志与通知佐证）。
