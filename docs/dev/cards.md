# 卡片 Agent 与收件箱（server v0.1.4）

v0.1.4 电脑端从「看得见」走到「读懂」：一天的转写交给模型，走两步——先抽事件，再写卡片——每张卡片是一个 HTML 模板、带可回听的出处，落在收件箱页里。服务端渲染 + 一小段 JS，没有前端框架。

## 本地跑一次

```bash
cd server
npm install
cp ../.env.local .env.local        # 或在仓库根目录放 .env.local，服务会自动往上找一级
npm start                          # http://127.0.0.1:8787

# 另一侧：把一天的音频丢进去（或用 PUT /v1/segments/{id} 带上不同的 X-Xpin-Started-At）
mkdir -p data/inbox && cp ~/some-talk.wav data/inbox/
# 等转写完成（时间轴页出现文字），然后生成卡片
curl -X POST http://127.0.0.1:8787/v1/inbox/$(date +%F)/generate
open http://127.0.0.1:8787/inbox/$(date +%F)
```

模型网关从 `.env.local` 读（gitignore 内，不进仓库，不写日志）：`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，可选 `LLM_TIMEOUT_MS`（默认 180000）、`LLM_MAX_RETRIES`（默认 3）。三个必填项缺任何一个，服务照常启动，只是 `POST /v1/inbox/{day}/generate` 返回 503 `agent_not_configured`。查找顺序：`XPIN_ENV_FILE` → 当前目录的 `.env.local` → 上一级的 `.env.local`；进程环境变量永远盖过文件。

## 流水线（`src/agent/pipeline.ts`）

```
一天时间轴（segments + utterances + gaps）
   │  按小时分块；当天文字 > 3 万 token 时先写小时摘要（也走 LLM）
   ├─► 调用 1 事件抽取 ──► events[{id,title,what,quotes[],segmentId,offsetMs,salience,kind,utteranceIds[]}]
   └─► 调用 2 卡片生成 ──► cards[{template,title,html,classes[],eventIds[],evidence[]}]
                              │
                       白名单校验 / 降级
                              │
                      cards 表 + runs 表 + data/logs/<day>.log
```

- 两次调用分开，质量问题能定位：抽错了还是写歪了。摘要（第 7.2 层）只在超过 3 万 token 时发生，作为第三次调用，摘要只喂给卡片阶段——事件抽取仍然读全天原文，因为事件要引用真实的 segmentId 和 offsetMs（docs/04 §7.2）。
- 卡片阶段看不到时间轴，所以每个事件在 prompt 里带 `clips`（该事件引用的句子解析出的 segmentId / offsetMs / 原文），模型直接抄；`evidence` 写成 `utteranceId` 也能解析。
- token 估算 `字符数 × 0.85`（docs/04 §7.x.1：5–6 万字 ≈ 4–6 万 token），阈值 `SUMMARY_THRESHOLD_TOKENS = 30000`。
- 幂等：当天已有卡片且没带 `force=1` 抛 `AlreadyGenerated`（HTTP 409）；同一个 day 同时在生成时第二个请求返回 409 `generating`（docs/04 §7.8 的锁）。
- 每次 run 一行 `runs` 记录：`started / finished / tokens / cost / status / error`。`tokens` 在提供商没报 usage 时留 `NULL`（未知不是零），`cost` 在没有价目表时留 `NULL`。同一份信息写进 `data/logs/<YYYY-MM-DD>.log` 的 `agent.run`，带每步 `stage / model / attempts / durationMs / usage`，不落任何转写原文和密钥。
- 生成失败时 run 记 `status=failed` + `error`，照样抛出去，接口回 502。

## Prompt 结构（`src/agent/prompts.ts`）

- `EXTRACT_SYSTEM`：只做文本层事实判断；不推情绪、性格、压力、健康；不猜说话人（写「有人说」）；外放标 `playback-suspect`；`title ≤ 20 字`、`what ≤ 80 字`、`quotes ≤ 3` 逐字摘录；salience 1–5 的档位说明。
- `EXTRACT` user：`日期 / 缺口 / 按小时分段的转写`，每行 `[句子 id] 时间 (segmentId +offsetMs) 原文`——句子 id 是后面事件和卡片引用的依据。
- `SUMMARY_SYSTEM`：每小时 ≤ 300 字事实摘要。
- `CARD_SYSTEM`：六种模板的写法（`day / event / pattern / question / suggestion / quote`，取自 `design/index.html` 的 `CARDS` 数组），并明确「可以组合出新版式，`template` 用小写字母和连字符自己命名，类名在 `classes` 里声明」；HTML 与 class 白名单；4–8 张、六种至少各一张（某一种没素材就换角度写同一天的真实事实，不许编）；`evidence` 抄事件的 `clips`。
- `CARDS` user：`日期 / 用户记忆占位 / 小时摘要（若有）/ 事件的 JSON`。记忆文件（docs/04 §7.5）本版是空占位，通过 `createCardPipeline({ memory })` 注入。

## HTML 白名单与降级（`src/agent/sanitize.ts`，docs/04 §7.4a）

| 规则 | 做法 |
| --- | --- |
| 标签 | 只留 `h4 p blockquote ol li time div span small b strong em button`；其他标签去壳留字（`<a>文字</a>` → `文字`） |
| 整块删除 | `script style iframe object embed svg math noscript template title textarea select applet noembed noframes xmp`，连同内容一起删（不然脚本会变成正文） |
| 属性 | 只留 `class` 和 `style`，同名属性合并成一条（浏览器只认第一条，重复的 `style` 会变成畸形输出）；所有 `on*`、`href`、`src` 等一律丢弃，所以 `javascript:` 和外链无处落脚 |
| 文本 | 正文里 `<`、`>`、`&` 都转义（写进去的 `&lt;` 原样显示，不会被浏览器解码成字符） |
| class | 基础集合 `tl bars hot chips q ctx mini big`（`design/index.html` 正文用到的），加上该卡片 `classes` 里声明的名字；不合规、不在集合里或是页面外壳自己的类名（`SHELL_CLASSES`：`cover band card grid-cards fb on stars play` 等）都删掉，删空则去掉属性 |
| style | 只保留 `height` / `width`，值必须是百分比（`/^\d{1,3}(\.\d+)?%$/`）；`url(...)`、`expression(...)`、`calc(...)` 都进不来 |
| 大小 | 输入超过 16 KB，或清洗后仍超过 16 KB → 降级 |
| 解析失败 | 标签畸形、闭合标签找不到开标签、`<script>` / 注释没关掉 → 降级为 `<h4>{title}</h4><p>{纯文本}</p>`，纯文本去标签、去脚本、压空白、截 300 字 |

降级原因记在 `agent.run` 的 `degraded` 里，卡片照样入库，页面上仍是可读的一张卡。

`design/index.html` 的柱状图用 `<i>`，白名单里没有 `i`：页面 CSS 改成 `.bars span` 并同时兼容 `.bars i`，Agent 用 `<span style="height:80%">` 画柱子。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/v1/inbox/{day}/generate[?force=1]` | 同步跑完整条流水线并返回 `{day, cards, run, events, dropped, degraded}`。已有卡片且没 `force=1` → 409 `already_generated`；正在生成 → 409 `generating`；这天没有转写 → 404 `unknown_day`；没配模型 → 503 `agent_not_configured`；模型失败 → 502 `agent_failed` + `detail` |
| GET | `/v1/inbox/{day}` | `{day, cards}`，卡片含 html 与 feedback |
| POST | `/v1/cards/{id}/feedback` | 体 `{feedback: useful\|not_useful\|dont_show_again}`，写入并返回 `{card}`；值不合法 400 `invalid_feedback`，体坏了 400 `invalid_body`，不存在的卡片 404 `unknown_card` |
| GET | `/inbox/{day}` | 网页收件箱（`?filter=feedback`、`?theme=<id>`） |
| GET | `/themes/<path>` | `design/themes/` 下的静态资源（封面、清单）；带 `..` 或绝对路径一律 404 |

鉴权不在本条基线里（docs/04 §8.5 归 v0.1.2 那条线）：`/v1/inbox/*` 在本机 loopback 上不带 token 也开放，跨机（`XPIN_HOST=0.0.0.0`）才要带 token——合上 v0.1.2 的鉴权线之后才是这个行为，本条基线默认只听 `127.0.0.1`，把监听放开到局域网就等于不设防。

## 收件箱页（`src/web/inbox-page.ts`）

- 横幅用当前主题的 `cover.webp`（`design/themes/themes.json`，默认 `hoshizora`），右上角 `N 张 / 全部 / 已反馈 N`。
- 三栏瀑布（`columns:3`，760px 以下单栏）。每张卡片的外壳固定：左上模板标记（六种名，新模板显示自己的名字）、右上时间（取自 evidence）、正文是清洗过的 html、底部「听原音」+ 证据段数 + 三个反馈。
- 「听原音」用 `GET /v1/audio/{segmentId}`（Range 已有），客户端 seek 到 `data-offset`，播到 `data-end` 停；多条 evidence 就有多个播放按钮。
- 反馈 POST 成功后按钮变灰显示「已记下」；`?filter=feedback` 只列已反馈的卡片。
- 没有卡片时显示「这一天还没有卡片」和生成按钮（`POST /v1/inbox/{day}/generate` 后刷新）。
- 卡片标题放在 `article` 的 `aria-label`（转义），正文里不重复输出 title，避免和 `<h4>` 打架。

## 存储

`cards` 表（`id, day, template, title, html, evidence, event_ids, feedback, created_at, run_id`，索引 `(day, id)`；`id` 形如 `c-2026-12-30-01`，两位数补零保证字典序即展示序）与 `runs` 表（`id, day, started, finished, tokens, cost, status, error`，`id INTEGER PRIMARY KEY` 复用 rowid，不引入 `sqlite_sequence`）。重新生成整天替换（同一事务先删后插），旧卡片上的反馈随之清掉。

事件只存在于本次 run 的返回值与日志里，没有落 `events` 表。docs/04 §5.4 的 `events` 表列里没有 `quotes` 列，加列要迁移老库；记忆更新（7.6）与反馈聚合（7.7）才真正需要它，留给后续版本。

## 测试

```bash
cd server
npm run test:unit           # 纯单测与 HTTP/HTML 测试，不需要模型
npm test                    # 加上 integration/
set -a; . ../.env.local; set +a
npx vitest run integration/card-agent.test.ts   # 真模型的验收，需要 LLM_API_KEY
```

- `test/sanitize.test.ts`：白名单矩阵（脚本、事件属性、外链、类名、样式、16 KB、四种解析失败、合法输入原样通过）；mXSS 向量回归（`<math><mtext><table><mglyph><style><!--` 套嵌、`</script/>`、`</script x>`、`<!-->`、`<svg onload>` 闭合与未闭合、`<p/>…</p>` 自闭合后再闭合、`<scr<script>ipt>`、属性值／属性名里的换行）——都只允许降级或丢弃，不放过执行面。
- `test/llm.test.ts`：请求形状、usage、429 退避与 Retry-After、5xx 耗尽、超时、密钥脱敏、JSON 提取（含未转义引号修复）。
- `test/cards.test.ts`：模板名规则、证据解析（segment 与句子两种引法）、丢弃规则、salience/kind 归一。
- `test/agent-pipeline.test.ts`：两段调用、六模板说明在 prompt 里、落库、run 与日志、409/force、小时摘要路径。
- `test/card-store.test.ts`、`test/inbox-api.test.ts`、`test/inbox-page.test.ts`、`test/agent-config.test.ts`、`test/app-cards.test.ts`。
- `integration/card-agent.test.ts`：真实一天（`fixtures/day-2026-12-30.timeline.json`，26 分钟汉字词条 + 两段脚本对话的 whisper 输出）跑生成，断言 4–12 张、六种模板齐全、每张 evidence 的 segmentId 都在时间轴上；另有一段 `<script>` 注入假 LLM 的降级用例（不需要模型）。

## 与 docs/04 的差异

- 卡片表多了 `event_ids`：docs/04 §3 的 Card 有 `eventIds`，接口要能回查，所以单独一列（JSON 数组）。
- `runs` 表多了自增 `id`，供 `cards.run_id` 引用。
- 卡片正文在入库时就清洗（docs/04 §7.4a 说的是校验与降级；在写入时做，页面就不用再信任库里的东西）。
- 事件抽取的 prompt 用句子 id 而不是只给时间，卡片阶段再用 `clips` 把句子换算成 segmentId/offsetMs。
- Agent 层是 Node 内置 fetch 的两段确定性调用，没有用 `@earendil-works/pi-agent-core`（AGENTS.md 里写的是 pi-agent-core）。这是一个可逆决定：换过去只动 `src/agent/llm.ts` 与 `pipeline.ts` 的调用处。

## 已知缺口

- 记忆文件（USER/PEOPLE/PROJECTS/PATTERNS/PREFERENCES.md）没建，prompt 里的「用户记忆」目前是空占位。
- 记忆更新（7.6）与反馈聚合（7.7）没做；`feedback` 表（docs/04 §5.4）还没有写入方。
- 卡片质量靠 prompt 约束，没有二次校验（例如「一句话卡」是否真的引用原话）。真实一天的 6 张卡里，`day`、`pattern` 信息密度高，`quote` 的原话被 ASR 断句粘连、需要人工读一遍；模型偶尔把不存在的类别当模板名，已在白名单环节丢弃并记进日志。
- 模型返回的 JSON 有真实失败案例：一次在中文文本里用了未转义的 ASCII 引号，一次把句子 id 写进了 `segmentId`。前者由 `extractJson` 的引号修复兜住，后者在证据解析时按句子 id 反查。
- 生成一张卡的真实耗时是 100 秒量级（DeepSeek V4.1 Flash 经本机网关），接口同步返回；页面按钮会等十几秒到两分钟。v0.1.5 的管理页要显示 run 与耗时。
