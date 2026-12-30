# 手机收件箱（v0.1.5）实现说明

写于 2026-12-30，对应 issue [#7](https://github.com/fanyeke/xpin/issues/7)。范围是 [04 文档第 5 节](../04-架构与技术拆解.md) v0.1.5 的 L1 1.7 / 1.8 / 1.9、L8 8.2 手机版与「主题包清单读取」。打卡、录音、上传仍然照 [recorder.md](recorder.md) 与 [stability.md](stability.md) 走；这里只写收件箱新增的部分。

## 1. 模块一览

RN 源码在 `phone/src/inbox/`，纯逻辑与界面分开，界面不自己算状态。

| 文件 | 职责 |
| --- | --- |
| `types.ts` | 领域类型 `Card` / `Evidence` / `CardTemplate` / `FeedbackValue` / `SwipeDirection`（与 docs/04 §3 一致） |
| `api.ts` | 收件箱 HTTP 客户端：`fetchInbox`、`sendFeedback`、`generate`（同步 200 与 202 + 轮询都支持）、`fetchThemes`、`coverUrl`，以及 `dayKey` / `yesterdayKey` / `deliveredAt`；单次请求带 15 秒超时（`generate` 的 POST 用整段生成预算），卡片声明的 `classes` 跟着卡片走 |
| `inboxReducer.ts` | 纯 reducer：加载、滑动（`swipe`）、列表里改反馈（`decide`）、按卡片撤销（`undo` 带 `cardId`）、失败回滚（`swipe/failed`）、撤销窗口过期、翻完、列表筛选；派生函数 `deckCards` / `feedCards` / `effectiveFeedback` / `isFinished` / `remainingCount` |
| `swipe.ts` | 滑动阈值判定 `swipeDecision(dx, vx, dy)`（120 px 或 0.5 px/ms；纵向超过 80 px 一律回弹） |
| `sanitize.ts` | 手机侧 HTML 白名单（第二层校验，规则对齐电脑端） |
| `oklch.ts` | `oklch()` → sRGB（`#rrggbb` / `rgba()`），读不懂返回 `null` |
| `themeVars.ts` | 主题包清单 → CSS 变量与 RN 调色板 |
| `cardHtml.ts` | 把白名单后的正文装进带变量的完整 HTML 文档 |
| `format.ts` | 外壳文案：模板中文名、模板强调色、右上角时间、证据时长与 `片段 id · 0:0`（片段 id 只留前 8 位加省略号） |
| `player.ts` | `AudioPlayer` 接缝（原生播放 / 测试假播放器） |
| `CardHtml.tsx` | `react-native-webview` 渲染卡片文档，按内容高度自撑，禁止跳转与滚动；只量 `.card` 元素（`getBoundingClientRect().height`），首帧给最小高度，`ResizeObserver` 回传变化（#27 N3） |
| `CardShell.tsx` | 原生卡片外壳：模板标记、时间、正文、底部「听原音」+ 证据 + 三个反馈 |
| `Deck.tsx` | 卡片堆叠：顶层完整（`CardShell` 带 `fill` 撑满容器，正文按 WebView 实测高度撑开）、后两张露边微旋压暗、显式 responder 拖拽跟手、飞出期间锁住 responder、飞出结束后才派发 `onSwipe`，否则回弹 |
| `FeedList.tsx` | 信息流：全部卡片纵向，已反馈标灰并写「已记下 · 没用/有用/不再推」 |
| `InboxScreen.tsx` | 收件箱页：分段控件「卡片 / 列表」、撤销条、翻完与空态、反馈与播放接线 |
| `InboxEntry.tsx` | 首页「今早的收件箱」入口：三张扇形预览、张数 + 送到时间、打开 / 生成 |

原生部分（`phone/android/app/src/main/java/com/xpin/recording/`）：

| 文件 | 职责 |
| --- | --- |
| `AudioRange.kt` | 证据窗口 → `Range: bytes=start-end`（16 kHz 单声道 PCM16，44 字节头，1 ms = 32 字节） |
| `AudioSliceClient.kt` | 用 OkHttp 下载 `GET /v1/audio/{segmentId}` 的指定字节段（带 Bearer token）；响应体不是 `RIFF` 开头时用 `WavWriter` 补 44 字节 RIFF/WAVE 头（16 kHz 单声道 PCM16，data 长度 = 切片字节数），整文件就原样落盘；空响应删文件报失败 |
| `AudioPlayer.kt` | `MediaPlayer` 播放本地切片，向上报 `playing/stopped/error` |
| `RecorderSettings.kt` | 新增 `theme()` / `setTheme()`（键 `theme`，默认空 = 用清单里的默认主题包） |
| `XpinRecordingModule.kt` | 新增 `setTheme`、`playEvidence`、`stopAudio`，设置负载多一个 `theme`，事件 `XpinAudioState` |

RN 桥（`phone/src/recorder/`）：`spec/NativeXpinRecording.ts` 加 `setTheme` / `playEvidence` / `stopAudio` 与 `theme` 字段；`native.ts` 的 `RecorderBridge` 现在同时满足 `AudioBridge`；`types.ts` 的 `RecorderSettings` 多一个 `theme`。

## 2. 页面结构

- **首页（`screens/HomeScreen.tsx`）**：状态车票卡 → **今早的收件箱**（`InboxEntry`）→ 提示与缺口 → 控制按钮 → 权限 / 设置。封面换成当前主题包的 `cover.webp`（`Screen` 的 `coverUri`），纸面仍然从底部翻上来（`radii.sheet` 28）。
- **首页入口的三种状态**：有卡片 → 「昨天的复盘 · N 张 · H:MM 送到」（标题仍是「今早的收件箱」）+ 三张扇形预览（不渲染正文 HTML；只有最前一张写标题，后两张只露标记行，露出的边高 26 px 不压字）+「打开收件箱」；没有卡片 →「还没生成」+「生成昨天的卡片」；生成中 → 显示电脑端报的阶段文字（缺省「正在生成…」）。401 → 回到首页并提示「电脑端拒绝了 token，需要重新配对」。
- **收件箱页（`InboxScreen`）**：顶部铺当前主题的 cover 图（`inbox-cover`）并压一层 ink 遮罩（`inbox-cover-mask`，opacity 0.28；没有主题包时两样都不画），上面是「收件箱」与「昨天 N 张，还剩 M 张」，下面是分段控件「卡片 / 列表」。卡片模式：堆叠 + 底部「没用 / 左滑没用，右滑有用 / 有用」；翻完显示「都看完了」。列表模式：右上「全部 / 已反馈」筛选，卡片纵向排开，已反馈的整块 `opacity 0.55` 并写「已记下 · …」。
- **撤销**：滑出后底部出现「已记下 · 撤销」，5 秒后消失（`UNDO_WINDOW_MS`）；撤销发 `feedback: null` 并把卡片放回堆顶。
- **反馈入口**：手势（左 = `not_useful`，右 = `useful`）与底部两个大按钮走 `swipe` 动作（只作用于堆叠里的卡片）；卡片底部反馈行与列表里的三个链接走 `decide`（只写 `decisions`，卡片还在堆叠里就顺带移出并记下撤销）。发送失败时按卡片回滚到上一版反馈（`swipe/failed`，不依赖撤销窗口），仍可撤销的卡片才回到堆顶。
- **设置页（`screens/SettingsScreen.tsx`）**：新增「主题」卡，列出 `{server}/themes/themes.json` 里的主题包，选中写本地（`bridge.setTheme`）；清单拉不到时说明原因，卡片用内置色值。

## 3. 卡片渲染器与白名单

外壳是原生的，只有正文进 WebView（`CardShell` + `CardHtml`）。`cardDocumentHtml(card, theme)` 做三件事：

1. `sanitizeCardHtml({html, title})` 过手机侧白名单；
2. 把当前主题包的变量写进 `:root{}`，再接上六种模板的卡片样式（`design/index.html` 的 `.card` 规则）；
3. 输出 `<article class="card <template>">正文</article>`，模板名不合规则时退回 `card`。

手机侧白名单（`sanitize.ts`，与电脑端 `server/src/agent/sanitize.ts` 同规则）：

| 维度 | 规则 |
| --- | --- |
| 标签 | 仅 `h4 p blockquote ol li time div span small b strong em button`；其余标签剥掉但保留正文 |
| 整段删除 | `script style iframe object embed svg math noscript template title textarea select applet noembed noframes xmp`，连内容一起删 |
| 属性 | 仅 `class` 与 `style`；`on*`、`href`、`src` 等一律不写进输出 |
| class | `big bars chips ctx hot mini q tl`，加上卡片声明的 `classes`；名字要匹配 `^[A-Za-z][A-Za-z0-9_-]{0,39}$` |
| style | 仅 `height` / `width`，值必须是百分比（`80%`）；`url()`、`expression()` 之类直接丢 |
| 体积 | 超过 16 KB 降级为 `<h4>标题</h4><p>纯文本</p>` |
| 兜底 | 输出里再扫一遍标签：出现 `on*=`、`javascript:`、`href=`、`src=`、`url(`、`expression(` 就整张降级（`degraded: 'blocked'`） |
| 读不出 | 标签属性写坏了（未闭合引号等）按 `blocked` 降级，绝不原样放行 |

WebView 侧再加一层：`originWhitelist={['about:blank']}`、`onShouldStartLoadWithRequest` 只放 `about:blank`、`domStorageEnabled=false`、`allowFileAccess=false`、`mixedContentMode="never"`；文档里没有 `<script>`，高度上报走 `injectedJavaScript` 的 `ReactNativeWebView.postMessage`：只量 `.card` 元素自身的 `getBoundingClientRect().height`（`documentElement.scrollHeight` 在内容不足一屏时等于视口高度，量它会把列表卡自锁成整屏高，见 #27 N3），内容因字体或图片变高时由 `ResizeObserver` 再报一次。

## 4. 主题变量映射

`themeCssVars(theme)` 把 `theme.json` 的 OKLCH 值换算成 CSS 变量：

| 变量 | 来源 | 星夜列车 |
| --- | --- | --- |
| `--paper` | `paper` | `#faf6ee` |
| `--paper2` | `paper2` | `#f2ece1` |
| `--card` | `paper` 与白 55% 混合 | `#fdfaf5` |
| `--ink` | `ink` | `#151a29` |
| `--muted` | `muted` | `#62687b` |
| `--line` | `line` | `#dad4c6` |
| `--accent` / `--accent2` / `--accent3` | `accent` / `accent2` / `accent3` | `#c74b47` / `#3b8f93` / `#d19f77` |
| `--onCover` | `onCover` | `#fbf8f1` |
| `--glow` | `glow`（带透明度 → `rgba()`） | `rgba(...)` |
| `--serif` / `--sans` / `--mono` | 固定字体栈（含 `serif` / `sans-serif` / `monospace` 兜底） | 同左 |

换算口径与 `src/recorder/theme.ts` 里手写的 token 一致（单测用它们做对照）。解析不出的颜色不写变量，由 `cardHtml.ts` 里的基础 `:root` 兜底，不猜色值。主题包清单拉不到时 `theme` 为 `null`，卡片直接用内置默认值。

## 5. 接口用法

| 调用 | 请求 | 处理 |
| --- | --- | --- |
| 读昨天的卡片 | `GET {server}/v1/inbox/{day}` | `{day, cards}`；没有 `cards` 数组按读取失败处理（不当成空收件箱）；坏卡片（无 `id`）丢弃 |
| 写反馈 | `POST {server}/v1/cards/{id}/feedback` | body `{feedback}`；值取 `useful` / `not_useful` / `dont_show_again` / `null`（撤销清反馈）；404 让调用方回滚 |
| 生成卡片 | `POST {server}/v1/inbox/{day}/generate` | 200 直接带 `cards`；202 带 `runId` 时轮询 `GET /v1/runs/{id}`（1 秒一次，默认 120 秒超时），`status` 为 `ok/done/finished` 时取 `cards`，没有就再读一次收件箱；`running` 阶段文字来自 `stage`；`failed/error` 抛原因；409（不论 `error` 写的是 `already_generated` 还是 `generating`）当作已生成，直接读卡片；202 既没有 `cards` 也没有 `runId` 时抛错（不静默读回空收件箱） |
| 主题清单 | `GET {server}/themes/themes.json` | 缺 `paper`/`ink`/`accent`/`cover` 的条目丢弃；清单为空或读不出则抛错（设置页据此提示） |
| 封面 | `GET {server}/themes/<cover>` | `coverUrl(theme)` 拼出地址，首页 `Screen` 的 `coverUri` 直接加载 |
| 听原音 | `GET {server}/v1/audio/{segmentId}` + `Range: bytes=start-end` | 原生侧下载切片再播放；`start = 44 + offsetMs×32`，长度 `durationMs×32` |

对接续约定：所有请求沿用 v0.1.2 的方式带 `Authorization: Bearer <token>`；**401 单独抛 `UnauthorizedError`**，界面提示「需要重新配对」并回到首页，不当成空数据；没填电脑地址时不发请求（`还没配置电脑地址`）；单次请求超过 15 秒（`timeoutMs`）中止并报「请求超时」，`generate` 的 POST 用整段生成预算。原生播原音收到 401 时，`createNativePlayer` 把 `E_UNAUTHORIZED` 换成 `UnauthorizedError`，和 HTTP 的 401 同一条路。

电脑端（v0.1.4 分支）`POST /v1/cards/{id}/feedback` 只接受三个非空值，撤销用的 `null` 是与电脑端约定的新值；电脑端尚未接受时，撤销会得到 400 并显示提示，本地状态仍然回滚。

## 6. 听原音

`player.ts` 只描述「播哪一段」；真正的工作在 Kotlin：`AudioSliceClient` 带 `Range` 与 token 拉回字节段写进 `cacheDir/xpin-audio/<segmentId>.wav`，`AudioPlayer`（`MediaPlayer`）播放本地文件。`XpinRecordingModule.playEvidence` 完成后通过 `XpinAudioState` 事件报 `playing / stopped / error`。

- 播放中卡片底部的按钮文字变「停止」，再点一次调 `stopAudio`；离开收件箱（unmount）时调 `player.stop()`，证据窗口不会接着外放。
- 播完（`stopped`）或出错（`error`）时按钮自己回到「听原音」；出错同时在页面上提示（页面只有一处错误提示，不会重复挂 `inbox-error`）。
- 选片字节数依赖「16 kHz 单声道 PCM16 + 44 字节头」这个分段格式（docs/04 §3）；换 Opus 后 `AudioRange` 需要同步改。

## 7. 方法与验证

```sh
# RN 单测（213 个，jest + @testing-library/react-native）
cd phone && npx jest --ci

# Kotlin 单测（144 个，JVM，无设备）
cd phone/android && ./gradlew testDebugUnitTest

# 构建 debug APK
cd phone/android && ./gradlew assembleDebug

# 本机 CI（docs 校验 + server + phone jest + Android 单测）
bash scripts/ci.sh
```

单测分组（v0.1.5 新增 60 个 RN 单测）：

| 组 | 文件 | 数量 | 覆盖 |
| --- | --- | --- | --- |
| 白名单 | `__tests__/inbox/sanitize.test.ts` | 15 | 合法模板原样通过、script 连内容删、大小写混写、未闭合 script、`on*`、`javascript:`、外链整段移除、class 白名单、style 百分比、裸尖括号转义、16 KB 降级、声明类名、兜底自检 |
| 主题变量 | `__tests__/inbox/themeVars.test.ts` | 17 | OKLCH → hex（对照 `theme.ts` 的 token）、透明度 rgba、解析失败返回 null、主题变量映射、换主题变量跟着换、`--card`、读不出的颜色不写变量 |
| reducer | `__tests__/inbox/reducer.test.ts` | 20 | 加载（已反馈不进堆叠）、左滑 not_useful + 移除 + 撤销信息、右滑、不再推、撤销回堆顶 + 清反馈、连续撤销只退最后一张、撤销过期、翻完、撤销后不翻完、列表模式、列表筛选 |
| 接口 | `__tests__/inbox/api.test.ts` | 24 | token 头、401、读不出卡片报错、坏卡片丢弃、无地址不发请求、反馈（含 `null` 与 URL 编码）、409/404/503、同步生成、202 + 轮询、完成无卡片回读、失败、超时、主题清单、封面地址、昨天日期、送到时间 |
| 卡片渲染 | `__tests__/inbox/cardHtml.test.tsx` | 12 | 文档含变量与正文、换主题重渲染、无主题用默认、恶意正文被剥、文档无 `<script>`、模板类名、外壳文案（模板名/强调色/时间/时长/证据）、WebView 属性 |
| 收件箱页 | `__tests__/inbox/inbox-screen.test.tsx` | 19 | 副标题张数、顶层正文与后两张露边、没用/有用/不再推写反馈、撤销发 null 回堆顶、撤销条过期、失败回滚、翻完、空态、401、列表模式、标灰、筛选、列表内播放与反馈、听原音按钮三态 |
| 首页入口 | `__tests__/inbox/inbox-entry.test.tsx` | 9 | 有卡片（预览 + 张数 + 送到时间 + 打开）、预览只放标记与标题、无卡片、生成中阶段文字、生成完成换预览、同步返回、失败、401、未配地址 |
| 接线 | `__tests__/inbox/inbox-wiring.test.tsx` | 7 | 配对后首页入口与封面、进收件箱、未配对不请求、401 回首页、设置页主题清单、切主题后封面与卡片变量跟着换、清单拉不到 |
| 滑动阈值 | `__tests__/inbox/swipe.test.ts` | 4 | 距离阈值、速度阈值、回弹、坏输入 |

Kotlin 新增 14 个：`AudioRangeTest` 3、`AudioSliceClientTest` 7（Range 头、token 头、206/200/401/404/500、未配置、path 编码）、`ThemeSettingTest` 4。

### 模拟器冒烟

```sh
bash phone/scripts/smoke-inbox.sh
```

脚本做的事：起 `xpin-api36` AVD → 构建 release APK（bundle 烘进包）→ 起 `phone/scripts/mock-server.mjs`（挑空闲端口，收件箱契约在原有基础上扩展）→ 用 curl 核对 mock 契约（6 张卡片、主题清单、封面 200、音频切片 `Range` 返回 `206 64000`、生成返回 202）→ 装包授权 → 设置 → 配对页填地址与配对码 → 首页核对「打开收件箱」与「昨天的复盘 · 6 张」、mock 收到 `INBOX 200` 与当前主题封面 → 进收件箱核对「还剩 6 张」→ **卡片正文实证**：`uiautomator dump` 里 WebView 节点数 ≥ 1、WebView 有真实高度、截图裁到 WebView bounds 的墨迹占比 ≥ 0.005（截图 `/tmp/xpin-inbox-deck-fixed.png`）→ **真手势** `adb shell input swipe` 左滑一张，核对 mock 收到 `not_useful` → 点「撤销」核对 mock 收到 `DELETE` 且回到「还剩 6 张」→ 点「有用」后切「列表」，核对「已记下 · 有用」→ **同一卡片状态**下切主题前后各进一次收件箱截图，md5 必须不同 → 点「听原音」核对 mock 收到带 Range 的音频请求 → `logcat -s XpinAudio` 无 prepare/播放错误 → `adb root` 读出切片文件，头 4 字节是 `RIFF` 且长度 = 44 + mock 这一片给出的字节数 → 打印反馈序列 → 结束前关掉 mock、Metro 并 `adb emu kill`。

截图：`/tmp/xpin-inbox-home.png`、`/tmp/xpin-inbox-deck-fixed.png`、`/tmp/xpin-inbox-deck.png`、`/tmp/xpin-inbox-list.png`、`/tmp/xpin-inbox-theme-before.png`、`/tmp/xpin-inbox-theme.png`。

mock 的环境变量：`XPIN_MOCK_PORT`、`XPIN_MOCK_DIR`、`XPIN_MOCK_TOKEN`、`XPIN_MOCK_PAIR_CODE`、`XPIN_MOCK_PERMISSIVE`（沿用），新增 `XPIN_MOCK_GENERATE_SYNC=1` 让 `/generate` 走同步 200 分支。测试口：`GET /__feedback` 读回反馈序列，`POST /_xpin/new-code` 换配对码。

## 8. 已知缺口

- **真机手势手感**：`Deck` 用 RN 自带的 `PanResponder` + `Animated`（没有引入 gesture-handler / reanimated），拖拽跟手与回弹在模拟器上能跑，真机的跟手感、边缘误触、快速连滑没有验证过。
- **WebView 性能**：堆叠只渲染顶层一张 WebView，后两张是精简外壳；列表模式每张卡各一个 WebView，卡片多（十几张）时真机上的滚动帧率与内存未测。
- **原生播放**：模拟器用 `-no-audio`，只能验证「切片请求到达 mock」「模块报了 playing」「按钮变停止」，听感与真实音频区间对齐（`offsetMs` 起播）必须在真机核对；`AudioRange` 假定 16 kHz 单声道 PCM16。
- **撤销与电脑端**：`feedback: null` 是与电脑端约定的新值，v0.1.4 电脑端目前会 400；本版手机侧状态照常回滚，等电脑端支持后自动通。
- **主题切换的封面**：`Image` 加载 `{server}/themes/<id>/cover.webp` 依赖电脑端 `/themes/` 静态暴露（电脑端 v0.1.4 已有）；取不到图时退回内置渐变封面。
