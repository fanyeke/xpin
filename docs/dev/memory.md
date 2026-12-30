# 反馈生效、记忆文件与异步生成（server v0.1.6）

v0.1.6 让反馈真的生效：卡片打分写进 `feedback` 表，最近 7 天的打分按模板聚合成"不想要的类型"和"有用的类型"，写进 `PREFERENCES.md` 并注入卡片 prompt；生成之后再确定性过滤一次，不听话的模型也拦得住。同一版建了五个记忆文件，卡片生成后第三次调用模型输出补丁、按段更新并守住字符上限。生成改成异步：`POST /v1/inbox/{day}/generate` 立刻返回 202 和 `runId`，`GET /v1/runs/{id}` 轮询状态与进度。接口与环境变量总表见 [server.md](server.md)。

## 记忆文件（docs/04 §7.5）

五个 Markdown 文件在 `data/memory/`，启动时缺失就建一份带标题的空文件（`read()` 读到缺失文件也会补建）：

| 文件 | 标题 | 字符上限 | 谁能写 | 注入 |
| --- | --- | --- | --- | --- |
| `USER.md` | `# 用户` | 4000 | LLM 补丁 | 每次卡片 prompt |
| `PEOPLE.md` | `# 联系人` | 4000 | LLM 补丁 | 每次卡片 prompt |
| `PROJECTS.md` | `# 在做的事` | 6000 | LLM 补丁 | 每次卡片 prompt |
| `PATTERNS.md` | `# 跨日模式` | 6000 | LLM 补丁 | 每次卡片 prompt |
| `PREFERENCES.md` | `# 偏好` | 3000 | 只由反馈聚合 | 卡片 prompt 的"卡片偏好"块 |

上限是配置项：`MEMORY_LIMITS`（`src/memory/store.ts`）给默认值，`XPIN_MEMORY_LIMIT_USER` / `_PEOPLE` / `_PROJECTS` / `_PATTERNS` / `_PREFERENCES` 可逐项覆盖，值不是正整数就直接报错，不静默退回默认。字符数按 Unicode 码点算（`charCount()`），一个 emoji 算 1。

文件格式：

```
# 标题

## 段名

- 条目一
- 条目二

## 另一个段

一整段文字也算一个条目。
```

- 第一行是标题；第一个 `## ` 之前的内容原样保留；每个 `## 段名` 到下一个 `## ` 之间是段正文。
- 条目是"一行或一段"：空行断条目；`- ` 开头的行各算一条（它自己的续行归它，看到下一个 `- ` 就收尾，所以带续行的 bullet 不会把下一条吞进来）；其他连续行算一段。
- 渲染时全是 `- ` 条目就一行一条，否则段落之间空一行——保证存盘再读回来条目不会粘连。
- 只有 `USER` / `PEOPLE` / `PROJECTS` / `PATTERNS` 和卡片 prompt 的"卡片偏好"块进 prompt；`reviews/`、`days/`、`runs/` 这类原始日志不注入（docs/04 §7.x.3）。

## 补丁协议（docs/04 §7.6）

卡片入库后第三次调用模型（`stage = memory`），输入是 `USER` / `PEOPLE` / `PROJECTS` / `PATTERNS` 当前内容 + 今天的事件 JSON + 今天的卡片（id / template / title / eventIds，不含 HTML）。它输出：

```json
{"patches":[{"file":"USER.md","op":"append","section":"作息","text":"- 早上七点多起床（2026-12-30）"}]}
```

`parseMemoryPatches()` 接受 `{patches:[…]}`、裸数组或单个补丁对象；形状不对的条目按序号记进 `memory.patch_rejected`，不让整天失败。

- `file`：`USER.md` / `PEOPLE.md` / `PROJECTS.md` / `PATTERNS.md`（大小写、带不带 `.md` 都认，路径跳转和未知名字一律 `unknown_file`）。
- `op = append`：把条目追加到同名段末尾；段不存在就新建。段里已有的原样条目会被跳过（`reason = duplicate`）。
- `op = replace_section`：整段替换同名段的条目；**段不存在时新建该段**，不报错，也不动别的段。
- 标题是存储自己写的，模型只能写条目：`section` 含换行或以 `#` 开头 → `invalid_section`，`text` 里有 `^#{1,6}\s` 开头的行 → `invalid_text`（`parseMemoryPatches()` 按序号拒收、`applyPatch()` 写盘前再拦一次），所以模型没法用换行把 `## 卡片偏好` 塞进 `USER.md`。
- `PREFERENCES.md` 被拒（`reason = preferences_reserved`）：只有反馈聚合能以 `source: 'feedback'` 写它，模型补丁改不了。
- 写盘前按文件上限裁剪：超了就删**最旧的条目**（文档顺序里的第一个条目），一直删到不超；连标题都超上限时截尾，保证 `charCount ≤ 上限` 恒成立（`truncated` 标记在结果和日志里）。
- 日志：每个补丁应用前写 `memory.patch_before`（file / op / section / chars），应用后写 `memory.patch_after`（file / op / section / applied / reason / truncated / charsBefore / charsAfter）；模型回答没有可读 JSON 或调用报错只写 `memory.patch_failed` 警告，卡片照常留下、run 仍是 `done`。

## 反馈写入与聚合（docs/04 §7.7、§8.3）

`POST /v1/cards/{id}/feedback` 保持原样，额外做三件事：写一行 `feedback`（`review_id = run-<runId>`、`category` 就是卡片模板，新命名的模板一样）、记 `card.feedback` 日志、调用 `refreshPreferences()` 重写 `PREFERENCES.md`。行是追加的；同一张卡改了主意留下多行，但聚合只认每张卡 `at` 最新的一行（同一张卡不会被算两次）。升级前只有 `cards.feedback` 的老库在 `openDb()` 时回填一行（`at` 取卡片 `created_at`），已有同卡同值的行就不重复插。

`aggregateFeedback({ feedback, today, windowDays = 7 })` 是纯函数（`src/memory/preferences.ts`）：

- 只算 `day ≤ today` 的行（"今天"取 `localDay(now())`，生成与反馈接口都用它）；窗口是 `today-6 … today` 共 7 天。
- 每个模板给出窗口内的 `useful / not_useful / dont_show_again` 计数与逐日计数。
- **永久抑制**：某张卡最新的打分是 `dont_show_again`（不限日期）→ 该模板抑制，`reason = dont_show_again`。
- **连续两天抑制**：该模板窗口内最后一个有打分的日子 `useful = 0 且 not_useful ≥ 1`，且它的前一天也 `useful = 0 且 not_useful ≥ 1` → 抑制，`reason = two_days_not_useful`。哪天有 `useful` 就打断这条规则；中间缺一天（没打分）不算连续。
- 抑制优先于有用：被抑制的模板不进"有用"列表；`useful` 列表 = 窗口内 `useful ≥ 1` 且未被抑制的模板。
- 解除：`DELETE /v1/cards/{id}/feedback` 删掉该卡的全部打分行并把 `cards.feedback` 置空（管理页以后接这个口），随后重算偏好。

`PREFERENCES.md` 的 `## 卡片偏好` 段（由 `preferencesLines()` 一处渲染，文件和 prompt 不会写歪）：

```
# 偏好

## 卡片偏好

- 用户不想要的卡片类型：pattern（连续 2 天没用）、quote（不再推）
- 用户标记有用的卡片类型：day、event
- 统计窗口：2026-12-24 至 2026-12-30（最近 7 天）
```

没有内容时写 `（无）`。卡片 prompt 的用户消息里有"用户记忆（长期，可能为空）"（四个文件）和"卡片偏好（近 7 天反馈聚合，来自 PREFERENCES.md）"两块，逐字带上这两行，并提示"不想要的类型这次不要写；标为有用的类型可以多写"。

## 确定性后置过滤

模型听不听话都要兜底（`src/agent/pipeline.ts`）：生成并解析完卡片、落库之前，对模板在本次抑制列表里的卡片取它引用事件的最大 `salience`：

- `salience < 4` → 丢弃（记进 `result.suppressed.dropped` 与 `agent.run` 日志），剩下的卡片按顺序重新编号 `c-<day>-01…`，不留空号。
- 若因此剩下的卡片数 `< 3`，则**一张都不丢**，而是把这几张标成 `suppressed_kept`（`result.suppressed.kept`，`mark: 'suppressed_kept'`），不把这一天清空。
- 只有被抑制的模板会被过滤；用户没抑制的模板即便 `salience` 很低也原样保留。

## 异步生成与 runs（docs/04 §7.8、§7.9）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/v1/inbox/{day}/generate[?force=1]` | 立刻 202 `{runId, day, status: "queued"}`，后台跑流水线；同一天正在跑 → 409 `generating`；已有卡片且没 `force=1` → 409 `already_generated`；这天没有转写 → 404 `unknown_day`；没配模型 → 503 `agent_not_configured` |
| POST | `/v1/inbox/{day}/generate?sync=1[&force=1]` | 同步老路：200 `{day, cards, run, events, dropped, degraded, suppressed, memoryPatches}`，给测试用；模型失败回 502 `agent_failed` |
| GET | `/v1/runs/{id}` | 200 `{run: {id, day, started, finished, tokens, cost, status, stage, error, calls, durationMs}}`；不是数字 400 `invalid_run_id`；没有 404 `unknown_run` |
| POST | `/v1/cards/{id}/feedback` | 体 `{feedback}`，写卡片 + 追加 `feedback` 行 + 刷新 `PREFERENCES.md` |
| DELETE | `/v1/cards/{id}/feedback` | 清掉这张卡的打分并重算偏好（解除 `dont_show_again`） |

- `status`：`queued`（已入队）→ `running`（后台已接手）→ `done` / `failed`。异步请求里的失败发生在后台，只能从 `GET /v1/runs/{id}` 的 `status` + `error` 读到。
- `error` 除了模型/网络失败的原因文本，还有两个固定码：`day_deleted`（生成期间这一天被删掉了，卡片不写回，免得收件箱读到已删音频的派生文本）、`no_events`（抽取阶段一条事件都没抽到，不再调卡片阶段，当天旧卡片原样保留）。
- `stage`：`queued` / `summary` / `extract` / `cards` / `memory` / `done`。每次模型调用前先写库，所以轮询能看到当前阶段；失败时保留出错时的阶段（例如 `cards`）。
- `calls`：本次 run 每次模型调用的 `stage / model / attempts / durationMs / usage`，`usage` 是提供商报的 tokens（没报就是 `null`，未知不是 0）；只报 `total_tokens` 的响应保留总数（计入 `tokens`），但 prompt/completion 分不开，所以 `cost` 记 `null`、这条 `calls[].usage` 也记 `null`。
- `durationMs`：`finished - started`；还在跑时是 `now - started`，由接口现算，不另存一份。
- `tokens`：各次调用 `usage.totalTokens` 之和；有一次没报就是 `null`。`cost` 没有价目表时同样是 `null`。
- 同一进程里 `startServer` 维护当天任务和 `pendingRuns`：`close()` 会等后台生成跑完再返回，避免往已关闭的库写。
- 收件箱页的"生成"按钮 POST 后拿 `runId` 轮询 `/v1/runs/{id}`，按钮上显示阶段（排队中 / 在写小时摘要 / 在抽事件 / 在写卡片 / 在整理记忆），`done` 后刷新，`failed` 时按钮变成"没写成，再试一次"。页脚有当天成本小计：`这一天生成过 N 次 · 合计 X tokens · 用时 Y 秒`；有 run 没报 token 时写"未知"或"另有 N 次未报 token"，不写 0。（v0.1.3 的 `/admin` 页还没合进这条基线，所以小计先放在收件箱页。）

## 存储

- `runs` 表加两列：`stage TEXT`、`calls TEXT`（JSON 数组），`status` 取值改为 `queued | running | done | failed`。老库打开时 `ALTER TABLE` 补列，并把旧的 `status = 'ok'` 改成 `done`（`src/db.ts` 的 `addMissingColumns` 与迁移语句）。
- `feedback` 表沿用 docs/04 §5.4 的列：`review_id, card_id, day, value, category, at`，`category` 存模板名，主键 `(review_id, card_id, at)` 允许追加多行。
- 生成时 `cards` 仍然整天替换，所以重新生成会清掉那天的卡片打分，但 `feedback` 表里的历史行保留（打分是事件流，7 天后自然滚出窗口）。

## 配置

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `XPIN_MEMORY_LIMIT_USER` | 4000 | `USER.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PEOPLE` | 4000 | `PEOPLE.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PROJECTS` | 6000 | `PROJECTS.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PATTERNS` | 6000 | `PATTERNS.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PREFERENCES` | 3000 | `PREFERENCES.md` 字符上限 |

## 测试

```bash
cd server
npm run test:unit                                   # 纯单测与 HTTP/HTML 测试，不需要模型
npm test                                            # 加上 integration/
set -a; . ../.env.local; set +a
npx vitest run integration/feedback-memory.test.ts  # 真模型的验收，需要 LLM_API_KEY
```

- `test/memory-store.test.ts`：五个文件与标题、缺文件补建、条目解析、append / replace_section / 同段重复跳过 / 未知段新建、`PREFERENCES.md` 被拒、最旧条目截断、环境变量上限、补丁解析与拒收。
- `test/preferences.test.ts`：7 天窗口多天多模板计数、每卡最新值、连续两天抑制、有 useful 不抑制、不连续不抑制、`dont_show_again` 永久、后续 useful 解除、新命名模板、`shiftDay`、`PREFERENCES.md` 渲染与写入、上限。
- `test/feedback-store.test.ts`：`feedback` 追加与读取、老卡片回填、清空、`runs` 的 stage / calls / 状态机、v0.1.4 老库迁移。
- `test/agent-memory.test.ts`：prompt 里的记忆与偏好块、第三次调用与补丁应用、PREFERENCES 被拒、补丁前后日志、坏 JSON 与调用失败仍保住卡片。
- `test/agent-suppression.test.ts`：后置过滤（低 salience 丢弃、高 salience 保留、多事件取最大、剩不到 3 张标 `suppressed_kept`、非抑制模板不动）。
- `test/runs-api.test.ts`：202 → running → done、失败 run 的错误与阶段、同日并发 409、入队前的 409/404/503、`?sync=1`、`GET /v1/runs/{id}`、反馈行写入与 `PREFERENCES.md` 刷新、`DELETE` 解除。
- `integration/feedback-memory.test.ts`（需要 `LLM_API_KEY`）：拿 `/tmp/xpin-day` 的真实一天（不在时用 `say` 生成约 3 分钟再 PUT）跑一次生成，POST 一张卡 `not_useful` 并伪造前一天同样反馈，再 `?force=1&sync=1` 生成，断言 prompt 里有抑制、模板卡片被过滤或标 `suppressed_kept`、记忆文件不超上限、日志有补丁前后记录。

## 与 docs/04 的差异

- 字符上限按 v0.1.6 工单给的值（4000/4000/6000/6000/3000），比 docs/04 §7.x.3 表里的 2000/1500/1500/2000/500 宽；都是配置项，可由环境变量覆盖。
- 补丁只有 `append` 和 `replace_section`（没有 `delete`）；`replace_section` 写不存在的段时新建该段。
- `PATTERNS.md` 的"被用户否定两次删"和 8.4 管理页没做；解除 `dont_show_again` 目前走 `DELETE /v1/cards/{id}/feedback`。
- 反馈聚合读 `feedback` 表而不是 `feedback.jsonl`；`category` 存的是模板名（v0.1.6 的"类别"就是卡片模板）。
- 卡片失败阶段、每次调用的 tokens 与耗时写进了 `runs` 表的新列，日志 `agent.run` 照旧带一份。
