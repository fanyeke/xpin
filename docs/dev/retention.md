# 控制与保留（按天删除、30 天保留、管理页）

v0.1.8 的手机端清理已由 v0.1.2 完成（服务端确认后，本地 WAV 24 小时后删除），本版只做电脑端：按天删除、保留策略、管理页。接口与环境变量总表见 [server.md](server.md)。

对应 docs/04：§5.5 删除、§5.7 / §9.3 保留策略、§8.4 管理页、接口表 `DELETE /v1/days/{day}?confirm=1`。

## 配置项

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `XPIN_RETENTION_DAYS` | `30` | 原音保留天数；超过它且未标星的天，只删原音 |
| `XPIN_TRANSCRIPT_RETENTION_DAYS` | `365` | 转写与卡片保留天数；超过它且未标星的天整天删除 |
| `XPIN_RETENTION_AT` | `03:30` | 每日清理的本地时间（`HH:MM`） |

非法值直接报错退出，不悄悄退回默认值。`XPIN_TRANSCRIPT_RETENTION_DAYS` 小于 `XPIN_RETENTION_DAYS` 也报错：那样原音会活得比自己的转写还久，"原音 30 天"这条规则等于失效。

`docs/dev/server.md` 的环境变量总表列了这三项，本文只解释它们的取值约束。

## 按天删除

`DELETE /v1/days/{day}?confirm=1`

- 需要 phone token（`Authorization: Bearer <token>`，沿用 v0.1.3 的鉴权；`XPIN_SKIP_AUTH=1` 时跳过）。
- 没有 `confirm=1` → 400 `{ error: "confirm_required" }`，什么都不删。`confirm=0`、`confirm=true` 都不算。
- `day` 不是 `YYYY-MM-DD` → 400 `invalid_day`；这天没有任何数据 → 404 `unknown_day`。
- 删的是标星的天 → 409 `{ error: "day_starred" }`。要么先取消标星，要么带 `?force=1`；强制删除会把标星行一起删掉。
- 成功 → 200，返回 `{ status: "deleted", day, rows, bytes, files, fileErrors, forced }`：`status` 恒为 `deleted`；`rows` 是各表删掉的行数；`bytes` 是删前原音占用的字节数；`files` 是对象 `{ audioDir, inboxFiles[], timelineFile }`——`audioDir` 与 `timelineFile` 是布尔（确实删掉才为 true），`inboxFiles` 是确实删掉的 inbox 源文件名数组。

级联范围（先删库、再删文件）：

1. 数据库：`segments`、`utterances`、`gaps`、`asr_transcripts`、`asr_judgements`、`events`、`reviews`、`days`（标星），以及 `cards`、`feedback`、`runs` 三张表**若存在**——表是否存在查 `sqlite_master`，所以 v0.1.6 那条线的迁移不会和这里打架。整个删库在一个事务里。
2. 文件：`data/audio/<day>/` 整个目录；`data/inbox/` 里归属该天的源文件（按 `segments.source_name` 认，且**别的天还在用的同名文件不动**）；`data/timeline/<day>.json`（时间轴现在是派生的，`GET /v1/days/{day}/timeline` 当天就有 404；这个 rm 只是给以后把时间轴落盘留的）。

为什么文件删除失败不回滚：索引是"这一天还剩什么"的权威，行已经删了而文件删不掉时回滚会让行指向可能已经不在的音频。所以单文件失败只写 `day.file_failed` 警告日志，列进响应的 `fileErrors`，其余照删。删库与文件之间进程被杀同理：留下孤儿文件，下次清理按天目录年龄兜底（见下）。

删除后写一条 `day.deleted` 日志，字段：`day`、`source`（`api` / `admin` / `retention`）、`forced`、`rows`、`bytes`、`files`、`fileErrors`、`deletedAt`。

### 删除墓碑（`deleted_days`）

删掉一天会在 `deleted_days(day TEXT PRIMARY KEY, deleted_at INTEGER)` 留一条墓碑，`deleted_at` 是毫秒时间戳（`deleteDay` 用注入的 `now`，默认是当时时钟）。它解决的是"电脑上删了天，手机 10 分钟内核对又把同一天传回来"。手机 v0.1.9 的 Reconciler 按这个契约读 `GET /v1/status?day=` 的 `deletedAt` 并停手。

- `GET /v1/status?day=YYYY-MM-DD` 多返回一个 `deletedAt`：有墓碑就是那一天的毫秒时间戳，没有就是 `null`。
- 新分段到达时（上传或 inbox 落库，`storeSegment`），先同步读这一天在转码完成后是否已有墓碑：
  - 分段的 `startedAt` **不晚于** `deletedAt`（录制于删除之前）：**不落库**，删掉刚转码出的音频，写 `ingest.dropped_deleted_day`；走 HTTP 上传时回 `204` 并带响应头 `X-Xpin-Dropped: day-deleted`，墓碑保留。转码期间这一天被删也是同一条规则，所以 inbox 转码中删天不会把那天重新 insert 回来。
  - 手机按响应头而不是状态码认这件事：普通 `204` 是幂等重传（分段已在电脑上），带 `X-Xpin-Dropped: day-deleted` 的 `204` 才把行标 `dropped` 并删本地 WAV，不记 `done`（#27 O1）。手机端 `Reconciler` 比较的字段也换成 `startedAt`，与服务端一致——按上传时间判会让"离线积压、删除后才传上来"的段每 10 分钟重传一次。
  - 分段的 `startedAt` **晚于** `deletedAt`（删除之后录的新数据）：正常落库，并清掉墓碑。
- 一条墓碑不随重启丢失（在 sqlite 里），也不随"删除没删到东西"（`404 unknown_day`）写入。
- 删除一天本身（`DELETE /v1/days/{day}` 或保留策略的整天删除）照旧级联删行与文件，`deleted_days` 不在 `DAY_TABLES` 里，不会被自己删掉。

## 保留策略

每天 `XPIN_RETENTION_AT`（默认 03:30，本地时间）跑一次清理：

1. `retention.started` 先记下这一趟要动的天（`audioPurge`、`dayDelete`、`starred`），再做任何删除。
2. **整天删除**：超过 `XPIN_TRANSCRIPT_RETENTION_DAYS` 且未标星的天，走与 `DELETE /v1/days/{day}` 同一套代码（`source: "retention"`）。
3. **只删原音**：超过 `XPIN_RETENTION_DAYS` 且未标星的天，`segments.state = 'purged'`，删掉 `data/audio/<day>/`。`utterances` 保留，时间轴的该分段多一个 `audioPurged: true`，回听 `GET /v1/audio/{id}` 返回 410 `{ error: "audio_purged" }`（不是 404，音频是有意删掉的）。
4. `retention.finished` 记下结果：`deletedDays`、`purgedDays`、`deferred`、`bytesFreed`、`errors`。

**转写在途的天先留着**：某天只要还有分段处于 `transcribing`，这一趟就跳过它的原音清理，记进 `deferred`（预览、`retention.started` / `retention.finished` 日志和管理页的预览行都会写出来），等那一趟转写落了库，下一趟再清。`markDayAudioPurged` 自己也不会把 `transcribing` 的行标成 `purged`。否则在 provider 还在读 WAV 的时候删目录并改了状态，转写结果会落在一个"已清理"的行上。

### 转写在途时的写回一致性

`pipeline.runOnce` 在 `await chain.transcribe()` 之后、写库之前**同步**重读那一行：`state` 已经不是 `transcribing` 就丢弃结果并写 `asr.dropped`（字段 `segmentId`、`state`，失败时还有 `reason`），不写 `utterances`、不写 `asr_transcripts`、不改状态；失败路径同理，只把仍是 `transcribing` 的行标成 `failed`。sqlite 是同步 API，检查与随后的写入之间没有 `await`，所以不会被插队。这样按天删除、重传覆盖（`received`）与保留清理（`purged`）都不会被在途的转写结果覆盖：删掉的天不会复活出一句，重传后的新音频不会被旧文本标成 `transcribed`，已清理的段回听仍然是 410。

边界按整点本地日算：`cutoffDay(now, N)` 是今天往前 N 天的那一天，`day < cutoff` 才算"超过 N 天"。所以 N=30、今天 2026-12-31 时，2026-12-01 还在窗口内，2026-11-30 才会被清。

标星（`days.starred`）的天两个阶段都不动；再老也不删。

`data/audio/` 下**索引里没有的**天目录也按目录名（即日期）同样处理：上传中途被杀可能留下只有 `.tmp` 的目录，否则它会一直躺在那里。

调度：`RetentionService.tick()` 每个本地日只跑一次，时钟过了 `runAt` 且当天还没跑就立刻补跑——机器 03:30 在睡觉时，醒来第一次检查就补上。`start()` 起定时器（默认每 60 秒看一眼），`stop()` 停掉。

### 手动触发与预览

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/admin/retention/preview` | 预览：现在跑一次会清哪些原音、整天删哪些天、哪些天因标星保留。只读，不动任何东西 |
| `POST` | `/admin/retention/run` | 同步跑一次清理，返回结果（和定时任务同一个函数） |

服务器没有配置 retention 时这两个端点返回 503 `retention_not_configured`，管理页也不显示保留那一块。

## 管理页（§8.4）

`GET /admin` 在原来的按天表上加了：

- 每天的**已清理**（purged 分段数）、**反馈**数（`feedback` 表按天计数）、**标星**状态。
- **标星切换**：`POST /admin/days/{day}/star`，表单字段 `starred=1|0`，303 回到 `/admin`；没有分段的天下标星返回 404。日志写 `day.starred` / `day.unstarred`。
- **删除**：`POST /admin/days/{day}/delete`，表单字段 `confirmDay` 必须与这一天的日期完全一致，否则 400 `confirm_mismatch` 且不删；成功 303 回 `/admin`。标星的天在页面上不显示删除表单，只提示"先取消标星再删"；即使直接 POST 也会被 409 挡下（`force=1` 跳过）。
- **保留策略**：显示两个保留天数与每日清理时间，和"此刻预览"（会清几天原音、整天删几天、标星保留几天）。
- **立即清理**（`POST /admin/retention/run`，页面上用 fetch 触发后刷新）与**预览清理**（链接到 `/admin/retention/preview` 的 JSON）。

卡片数优先数 `cards` 表（v0.1.6 那条线的写法），没有这张表时退回 `reviews.cards` 的 JSON 数组，读不出来照旧记 `unknown`，不猜 0。

## 时间轴页

被清掉原音的分段在时间轴页上仍然显示文字，带 `data-purged="1"` 和"原音已清理"标记，点了不会去播放（`GET /v1/audio/{id}` 那边是 410）。

## 模块

| 文件 | 职责 |
| --- | --- |
| `src/day-delete.ts` | 按天删除：行（事务）+ 文件 + `day.deleted` 日志 |
| `src/retention.ts` | 保留计划（preview）、执行（run）、每日调度（tick/start/stop）、`cutoffDay`、`parseRunAt` |
| `src/storage.ts` | `dayAudioBytes`、`listAudioDayDirs` |
| `src/db.ts` | `days` 表、`deleteDay`（若存在则删）、`setDayStarred` / `isDayStarred` / `listStarredDays`、`markDayAudioPurged`、`listInboxSources` |
| `src/web/admin-page.ts` | 管理页的保留策略区、标星与删除表单 |
| `src/server.ts` | `DELETE /v1/days/{day}`、`/admin/days/{day}/star|delete`、`/admin/retention/preview|run`、回听 410 |
| `src/timeline/day-timeline.ts` | `audioPurged: true` 的派生 |

## 已知缺口

- 手机端按天删除：`DELETE /v1/days/{day}` 已就位，但手机 App 还没有调用它的按钮（v0.1.2 只做了"服务端确认后删本地 WAV"）。
- `data/inbox` 的源文件按 `segments.source_name` 认；手机上传的分段 `source_name` 是 `<id>.wav`，不在 inbox 里，所以不会被误删。
- 没有 `?dryRun` 之类的删除演练；要看会删什么用 `/admin/retention/preview`。
- 删除不可撤销：没有回收站、没有导出。标星是唯一的长期保留手段。
