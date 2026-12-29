# 隔夜执行报告：v0.1.x（2026-12-29 夜 → 12-30 晨）

授权：用户 2026-12-29 23:54 交给我隔夜自主执行 v0.1.x；GitHub 建仓、按 dev-flow 走、严格 TDD、CI 只在本机跑、素材可自取。PR 一律不合并，等早上验收。

## 一页结论

十个版本全部有 PR，全部未合并，等早上验收。合计测试：server 521、jest 191、Kotlin 194；12 个分支合在一起 CI PASS。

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
| v0.1.5 手机收件箱 | 完成，PR #24，jest 166 + Kotlin 141；模拟器冒烟 24 条全过，撤销改走 DELETE |
| v0.1.6 反馈生效与记忆 | 完成，PR #21，319 个测试；真实数据上两天滑没用 → 第三天 day 卡 1→0，记忆文件补丁写入在上限内 |
| v0.1.7 主题与动效（网页） | 完成，PR #23，381 个测试；三主题截图核过，reduce-motion 停动效 |
| v0.1.8 控制与保留 | 完成，PR #22，239 个测试；真实删除后回听 410，30 天清原音、365 天整天删 |
| v0.1.9 保活加固 | 完成，PR #25，Kotlin 180 + jest 60；自查上报与被杀事件在模拟器拍到 |
| 集成试合并 | 完成：`integration/v0.1.x-stack` @ 5c2a6d7，整树 CI PASS（server 521、jest 191、Kotlin 194） |

## PR 与合并顺序

堆叠 PR 要按顺序合并，每合一个把下一个的 base 改到 main：

12 个分支已按下面顺序合进 `integration/v0.1.x-stack`（5c2a6d7），整树 `scripts/ci.sh` 输出 `CI: PASS`。早上按同一顺序逐个合，每合一个把下一个 PR 的 base 改成 main。**会冲突的五个 PR 与解法**：#18、#21、#22（`server/src/app.ts`、`db.ts`、`server.ts`、`db.test.ts`，两边都是新增，取并集；`db.ts` 后半段交错，直接用集成分支上该文件）、#23（只有 `server.ts`）、#25（`phone/scripts/mock-server.mjs`、`RecorderApp.tsx` 两个 `type Screen` 合成一个、`HomeScreen.tsx` 两套 props 并集）。集成分支上对应的提交就是解好的版本。

1. #14 `chore/phone-scaffold`
2. #15 `feat/v0.1.0-server-skeleton`
3. #16 `docs/oem-compat`（独立）
4. #17 `feat/v0.1.1-recorder`
5. #20 `feat/v0.1.2-stability`
6. #19 `feat/v0.1.3-asr-providers`
7. #18 `feat/v0.1.4-card-agent`
8. #24 `feat/v0.1.5-phone-inbox`
9. #21 `feat/v0.1.6-feedback-memory`
10. #23 `feat/v0.1.7-themes-motion`
11. #22 `feat/v0.1.8-retention`
12. #25 `feat/v0.1.9-keepalive`

## 怎么验收（约 15 分钟）

1. 电脑端：合并 #15 后在 `server/` 执行 `npm install && npm run start`，浏览器打开 `http://127.0.0.1:8787/`，拖一段 WAV 到 `data/inbox/`，一分钟内时间轴出现，点一句能播。
2. 手机端：合并 #14、#17 后 `cd phone/android && ./gradlew assembleDebug`，启动模拟器 `emulator -avd xpin-api36`，`cd phone && npx react-native run-android`；点"开始"，通知栏出现"录音中"；20 秒后 `adb shell ls /data/data/com.xpin/files/segments` 有 WAV。
3. CI：仓库根目录 `bash scripts/ci.sh`，末行应为 `CI: PASS`。

## 过夜里的决定（可逆，早上可改）

- 分段格式：v0.1.1 手机直录 PCM16 WAV（每 5 分钟 9.6 MB），Opus 压缩放 v0.1.2 之后，因为 VAD 要原始 PCM。
- 上传接口：按契约定为 `PUT /v1/segments/{id}`，元数据走 `X-Xpin-*` 头；`POST` 作兼容别名，v0.1.2 删除。
- 卡片流水线：用内置 fetch 三段调用（抽事件 → 写卡片 → 记忆补丁），没上 `@earendil-works/pi-agent-core`；等需要工具循环（Skill）再评估。
- 卡片模板：六种为起点库，Agent 可在白名单内组合新模板并命名。
- 配对：先做 6 位配对码 + 手动地址，扫码未做（v0.1.2 时间花在 VAD 与队列上）。
- 生成改为异步：`POST /v1/inbox/{day}/generate` 立即 202，`GET /v1/runs/{id}` 轮询；实测 70–134 秒一次。
- 转写默认 sensevoice → whisper 回退；SenseVoice 26 分钟 32.9 秒，whisper 81 秒。
- 保留：原音 30 天，转写与卡片 365 天，标星永久；删除要先 `confirm=1`，标星天还要 `force=1`。
- 机型引导按 `compat/oem-guides.json` 的全部步骤渲染（4–5 步），不是严格三步；要三步只需在 GuideScreen 过滤。
- Node 门槛提到 22.5（`node:sqlite`）。

## 分支本身的问题（集成时发现并已在集成分支修正，PR 分支未改）

- v0.1.4 的测试还用 v0.1.0 的旧接口（`runWhisper`、手工拼 Config），合入 v0.1.3 后要改成 `providers` / `loadConfig` / `XPIN_SKIP_AUTH`。
- v0.1.3 有一条测试预判 `/v1/inbox` 带 token 返回 404；合入 v0.1.4 后变 200。已在 #19 分支改成"loopback 开放、LAN 要 token"，并修掉真缺陷：收件箱页的浏览器 fetch 不带 token，原来点"生成"会 401（#19 @ 5bc8518）。
- v0.1.6、v0.1.7 的 `startServer` 缺 v0.1.3 的 `pairing`/`auth` 字段。
- v0.1.8 的 `day-delete.test.ts` 自建 `cards`/`runs` 替身表，合入 v0.1.4 后 `table already exists`，10 个测试失败；已改为按真实 schema 写入。
- v0.1.8 的 `timeline-page.test.ts` 直调 `renderTimelinePage`，缺 v0.1.7 的 `theme/themes` 参数。

合并时这些会以"测试失败"出现，不是功能坏了：按集成分支上的版本改测试即可。

## 已知缺口（真机才能验）

- OEM 保活、锁屏 8 小时、Doze、Wi-Fi 休眠、真实来电、电量与发热：模拟器只能验流程。
- 机型兼容全部为"资料"，0 条实测；用户手机品牌未知。
- 云 ASR 未真实调用；SenseVoice 时间戳为子段粒度。
- 所有 OEM Intent 未真机实测，一律 try/catch 回退应用详情页；机型引导渲染全部 4–5 步，不是严格三步。
- 手机侧"听原音"只核到 Range 请求正确，模拟器无麦克风听不到；`offsetMs` 起播对齐要真机。
- 退回 `POST {feedback: null}` 的兼容分支只有单测；v0.1.4 的 POST 对 null 回 400，v0.1.6 起有 DELETE。
- WorkManager 15 分钟的真实延迟、VAD 在真实环境下的召回与 20 分钟断流阈值都要真机调。
- v0.1.2 冒烟脚本最后一行修复后未整条重跑；结论由 mock 日志与通知佐证。

## 更新记录

- 01:50 #14、#15、#16、#17 开出；v0.1.2、v0.1.3、v0.1.4 派出。
- 02:10 #18 卡片 Agent 完成；02:35 #19 转写提供方完成；02:50 #20 手机稳定性完成。v0.1.5、v0.1.6、v0.1.8、v0.1.9 派出。
- 02:40 v0.1.2 的代理被模型连接断开一次，从断点恢复后完成。
- 03:05 #21 反馈与记忆完成；03:22 #23 主题动效完成；03:05 #22 保留完成。
- 03:46 #24 手机收件箱、#25 保活加固代码完成；两条线抢同一台模拟器，UI 冒烟各缺一段，03:50 起单独补跑，同时撤销接口改为 DELETE。
- 04:09 集成试合并完成，5 个 PR 冲突已解；发现 `/v1/inbox` 鉴权让"生成"按钮 401，04:25 在 #19 分支修掉并重新合入。
- 04:48 两条手机冒烟补跑全过；#24 @ 119ced0、#25 @ 3738d60。
- 04:55 集成分支最终头 5c2a6d7，整树 CI: PASS。
