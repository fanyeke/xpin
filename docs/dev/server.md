# 电脑端服务（server）

当前状态页：接口、环境变量、目录布局、状态机与鉴权规则在这里。各版本页只写自己那一版的做法：[asr.md](asr.md)、[cards.md](cards.md)、[memory.md](memory.md)、[themes.md](themes.md)、[retention.md](retention.md)。数据形状与版本序列见 [04 文档](../04-架构与技术拆解.md)。

## 怎么跑

```bash
cd server
npm install
npm start                 # http://127.0.0.1:8787，数据目录 ./data

# 另一侧：丢一段音频进去
mkdir -p data/inbox
cp ~/some-talk.wav data/inbox/
# 打开 http://127.0.0.1:8787
```

依赖：Node ≥ 22.5（用内置 `node:sqlite`，没有原生模块）与 `ffmpeg`。转写默认走本地 SenseVoice（sherpa-onnx，`bash scripts/fetch-models.sh` 下载模型），失败回退 `whisper-cli`（`~/.cache/whisper/ggml-large-v3-turbo.bin`）。卡片 Agent 需要 `.env.local` 里的 `LLM_*`，没有它服务照常启动，只有卡片接口回 503。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `XPIN_DATA_DIR` | `<当前目录>/data` | 数据根目录，支持 `~/` |
| `XPIN_HOST` | `127.0.0.1` | 监听地址；不是 loopback 就进入 LAN 模式，见「鉴权」 |
| `XPIN_PORT` | `8787` | 端口 |
| `XPIN_WHISPER_BIN` | `whisper-cli` | whisper.cpp 可执行文件 |
| `XPIN_WHISPER_MODEL` | `~/.cache/whisper/ggml-large-v3-turbo.bin` | whisper 模型路径 |
| `XPIN_FFMPEG_BIN` | `ffmpeg` | ffmpeg 可执行文件 |
| `XPIN_LANG` | `zh` | 转写语言，透给 `whisper-cli -l` 与 SenseVoice |
| `XPIN_POLL_MS` | `2000` | 收件箱与转写队列的轮询间隔 |
| `XPIN_SKIP_AUTH` | 关 | `1` 或 `true` 关掉 token 校验，只给本机测试与 CI |
| `XPIN_RETENTION_DAYS` | `30` | 原音保留天数；超期只删原音 |
| `XPIN_TRANSCRIPT_RETENTION_DAYS` | `365` | 转写与卡片保留天数；超期整天删除，不得小于上一项 |
| `XPIN_RETENTION_AT` | `03:30` | 每日清理的本地时间，`HH:MM` |
| `XPIN_DESIGN_DIR` | `<repo>/design` | 主题包目录，`src/web/theme.ts` 读 |
| `XPIN_ENV_FILE` | 无 | 指定 `.env.local` 的路径；默认从当前目录往上找两级 |
| `XPIN_MEMORY_LIMIT_USER` | `4000` | `USER.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PEOPLE` | `4000` | `PEOPLE.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PROJECTS` | `6000` | `PROJECTS.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PATTERNS` | `6000` | `PATTERNS.md` 字符上限 |
| `XPIN_MEMORY_LIMIT_PREFERENCES` | `3000` | `PREFERENCES.md` 字符上限 |
| `ASR_PROVIDER` | `sensevoice,whisper` | 转写提供方链，逗号分隔，先命中的赢；别名 `local` → `sensevoice`、`whisper` → `whisper.cpp`、`api` → `cloud-api` |
| `ASR_TIMEOUT_MS` | `300000` | 单个分段转写的超时 |
| `ASR_SENSEVOICE_PYTHON` | `<当前目录>/.venv/bin/python` | 装了 sherpa-onnx 的解释器 |
| `ASR_SENSEVOICE_MODEL` | `~/.cache/xpin/models/sense-voice` | 含 `model.int8.onnx` 与 `tokens.txt` |
| `ASR_SENSEVOICE_VAD` | `~/.cache/xpin/models/silero_vad.onnx` | 切 SenseVoice 子段用 |
| `ASR_CLOUD_BASE_URL` | 无 | 云 ASR 网关地址 |
| `ASR_CLOUD_API_KEY` | 无 | 云 ASR 密钥 |
| `ASR_CLOUD_MODEL` | 无 | 云 ASR 模型名 |
| `LLM_BASE_URL` | 无 | 卡片 Agent 的模型网关地址 |
| `LLM_API_KEY` | 无 | 模型密钥 |
| `LLM_MODEL` | 无 | 模型名 |
| `LLM_TIMEOUT_MS` | `180000` | 一次模型调用的超时 |
| `LLM_MAX_RETRIES` | `3` | 一次模型调用的重试次数 |

- 非法数字（例如 `XPIN_PORT=http`）、不在枚举里的取值直接报错退出，不悄悄退回默认值。
- `XPIN_TRANSCRIPT_RETENTION_DAYS` 小于 `XPIN_RETENTION_DAYS` 报错：原音不能活得比自己转写更久。
- `ASR_CLOUD_*` 三项要么全给要么全不给；只给一半报错，`ASR_PROVIDER` 要 `cloud-api` 而三项没给齐也报错。
- `LLM_*` 三项缺任何一项就不启用卡片 Agent，服务照常启动。
- `.env.local` 在仓库根目录（gitignore 内，不进仓库、不写日志）；进程环境变量永远盖过文件。

## 数据目录

```
data/
  inbox/                                 拖入目录；原始文件留在原地不动
  audio/<day>/<segmentId>.wav            16 kHz / 单声道 / 16-bit PCM，唯一的存储格式
  db/xpin.sqlite                         索引（node:sqlite，WAL）
  memory/USER.md PEOPLE.md PROJECTS.md PATTERNS.md PREFERENCES.md
  logs/<YYYY-MM-DD>.log                  JSON Lines，一天一个文件
  tmp/                                   转码与 whisper 输出，用完即删
  config.json                            配对 token，权限 0600
```

- `day` 是本地时区的日期。拖入文件没有录制时间，取文件自身的修改时间；上传分段取 `X-Xpin-Started-At` 在电脑时区的日期。跨午夜的分段归开始时间所在日（docs/04 §5.3）。
- `segmentId` = `inbox-<文件名 slug>-<内容哈希前 8 位>`（拖入），或手机给的 id（上传）。同一个文件重复拖入不会产生第二条记录；同名但内容变了是新分段。
- 时间轴不落盘：`GET /v1/days/{day}/timeline` 与时间轴页都按请求从 SQLite 重建（docs/04 §6.4）。
- 上传体先落在 `audio/<day>/<segmentId>.wav.tmp`，成功后改名（或被 ffmpeg 的 `.part` 替代），用完即删；只有进程中途被杀才可能留下。

### 分段状态机

```
received → transcribing → transcribed
                       ↘ failed →（重新上传同一 id）→ received
transcribed / failed → purged
```

- `received`：文件与索引行已写入，等转写。进程被杀后，留在 `transcribing` 的行会在下次启动时重新排队。
- `failed`：转写失败，`error` 记原因；时间轴写一条 `asr_failed` 缺口。
- `purged`：保留策略删了原音（docs/04 §9.3）。转写保留，回听 `GET /v1/audio/{id}` 返回 410 `audio_purged`，时间轴的分段带 `audioPurged: true`。

## 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/` | 时间轴页（`?day=YYYY-MM-DD` 切天，`?theme=<id>` 切主题） |
| GET | `/inbox/{day}` | 收件箱页（`?filter=feedback`、`?theme=<id>`） |
| GET | `/admin` | 管理页：按天列表、占用、卡片数、标星、删除、保留策略 |
| GET | `/admin/asr` | 转写质量看板（`?day=`） |
| POST | `/admin/asr/judge` | 记一条判词（表单：`day`、`segmentId`、`offsetMs`、`judgement`），303 回看板 |
| POST | `/admin/asr/compare?day=` | 让看板的两个提供方各转一遍这一天，303 回看板 |
| POST | `/admin/days/{day}/star` | 标星切换（表单 `starred=1\|0`），303 回 `/admin` |
| POST | `/admin/days/{day}/delete` | 管理页删除（表单 `confirmDay` 必须写对日期），303 回 `/admin` |
| GET | `/admin/retention/preview` | 保留预览 JSON，只读 |
| POST | `/admin/retention/run` | 同步跑一次清理，返回结果 |
| GET | `/pair` | 配对页：6 位配对码与监听地址 |
| GET | `/theme/{id}?next=<path>` | 切换器链接：写 `xpin_theme` cookie 后 303 |
| GET | `/themes/<path>` | `design/themes/` 下的静态资源（封面、清单） |
| GET | `/v1/days` | 有音频的日期列表与计数 |
| GET | `/v1/themes` | 主题清单 JSON（与 `themes.json` 同形） |
| POST | `/v1/theme` | 体 `{id}`：写 cookie 并返回 `{theme}` |
| POST | `/v1/pair` | 体 `{"code":"123456"}`，换 token |
| GET | `/v1/status?day=` | 手机核对已收/已转写数 |
| PUT | `/v1/segments/{segmentId}` | 手机上传分段：元数据走请求头，体是音频字节 |
| POST | `/v1/segments` | 同一处理函数的兼容别名，id 放 `X-Xpin-Segment-Id`，仍然可用 |
| GET | `/v1/days/{day}/timeline` | 一天的时间轴 JSON（docs/04 §3 的 `DayTimeline`） |
| GET | `/v1/audio/{segmentId}` | 分段 WAV，支持 `Range`（206 + `Content-Range`）；已清理 410 |
| DELETE | `/v1/days/{day}?confirm=1` | 删除某天的全部数据；标星的天要带 `?force=1` |
| POST | `/v1/inbox/{day}/generate` | 生成卡片：默认 202 + `runId`，`?sync=1` 同步返回，`?force=1` 重新生成 |
| GET | `/v1/runs/{id}` | 一次生成的 run：状态、阶段、token、每次模型调用 |
| GET | `/v1/inbox/{day}` | 卡片列表 JSON |
| POST | `/v1/cards/{id}/feedback` | 写反馈 |
| DELETE | `/v1/cards/{id}/feedback` | 清除这张卡的反馈，撤销用 |

`POST /v1/health`（手机上报健康事件）是 v0.1.x 修复中的缺口：手机端已按 [keepalive.md](keepalive.md) 的协议发，服务端还没有这个路由。

时间轴 JSON 的 `gaps[].reason`：`not_recorded`（两段之间没录到，超过 1 分钟才算）、`asr_failed`（这段没转出来），以及手机上报的 `call` / `pause` / `focus-loss`。缺口从分段与 `gaps` 表合并出来，表里存的是手机报的那部分。

### 鉴权

`XPIN_HOST` 是 loopback（`127.0.0.1` / `localhost` / `::1`）时服务判定为本机模式，否则是 LAN 模式。`XPIN_SKIP_AUTH=1` 时一律不校验。

| 请求 | 本机模式 | LAN 模式 |
| --- | --- | --- |
| `PUT /v1/segments/{id}`、`POST /v1/segments` | 要 token | 要 token |
| `GET /v1/status` | 要 token | 要 token |
| `DELETE /v1/days/{day}` | 要 token | 要 token |
| `POST /v1/health` | 要 token | 要 token（v0.1.x 修复中，路由未实现） |
| `GET /pair`、`POST /v1/pair` | 开放 | 开放 |
| 其余页面与读取接口（`/`、`/inbox/*`、`/admin*`、`/v1/inbox/*`、`/v1/audio/*`、`/v1/themes`、`/themes/*` 等） | 开放 | 要 token |

不对或没带 → `401 {"error":"unauthorized"}`，请求体一个字节都不会落盘。页面带 token 查询参数或 Cookie **没有实现**：LAN 模式下网页在浏览器里拿不到 token，所以不可用，列为 v0.2 待办。本机模式开放页面与读取接口，是为了让 `data/inbox/` 拖文件的流程不需要 token。

### PUT /v1/segments/{segmentId}

路径里的 `segmentId` 是幂等键，`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`。它会进文件路径，所以不合规直接 400，不做修补。元数据只从请求头读，体是音频字节：

| 头 | 必填 | 说明 |
| --- | --- | --- |
| `Authorization` | 是 | `Bearer <token>`，见「鉴权」。token 本身不落到任何地方，日志只记 `auth: bearer` |
| `Content-Type` | 否 | `audio/wav`（别名 `audio/x-wav`、`audio/wave`）或 `application/octet-stream`，缺省按 octet-stream；其他值 415 |
| `X-Xpin-Device-Id` | **是** | 设备标识 |
| `X-Xpin-Started-At` | **是** | ISO 8601 且必须带时区（`Z` 或 `±HH:MM`），例如 `2026-12-30T02:15:04.000Z`。不带时区的 `2026-12-30T02:15:04`、`2026-02-30` 这种不存在的日期都返回 400 |
| `X-Xpin-Format` | **是** | v0.1.x 只接受 `wav`；其他值 415 |
| `X-Xpin-Sample-Rate` | 否 | 正整数，默认 `16000`。只记录，存下来的永远是 16 kHz |
| `X-Xpin-Trigger` | 否 | `continuous` / `vad`，默认 `continuous` |
| `X-Xpin-Duration-Ms` | 否 | 非负整数，手机量到的时长。只记录，索引里存的是落盘文件自己的时长 |
| `X-Xpin-Prev-Gap-Ms` | 否 | 非负整数，与上一段的间隔毫秒数 |
| `X-Xpin-Interruption-Before` | 否 | `none` / `call` / `focus-loss` / `pause`，用来解释缺口 |

可选头缺省就用默认值；给了但不合规（不是整数、不在枚举里）也是 400，不会悄悄丢掉。

落盘：请求体先写到 `data/audio/<day>/<segmentId>.wav.tmp`（和目标同目录，改名才是原子的），上限 200 MB，超出 413 并删掉半截文件。`day` 按 `X-Xpin-Started-At` 在电脑时区的日期。体已经是 16 kHz 单声道 16-bit WAV 就原子改名到 `.wav`，跳过 ffmpeg；否则和拖入目录一样经 ffmpeg 转码（写 `.part` 再改名）。然后写入索引 `state=received`、叫醒转写队列（和拖入目录同一条流水线），`.tmp` 用完即删。

返回：

| 码 | 含义 | 手机该怎么做 |
| --- | --- | --- |
| 201 | `{ segmentId, day, state: "received" }`，首次收到 | 记为成功 |
| 204 | 同一 id 再次 PUT：文件和索引行已覆盖，旧的转写结果清掉，重新排队转写 | 记为成功 |
| 400 | `{ error: "invalid_segment_id", detail }` 或 `{ error: "invalid_header", header, detail }` | 报文有 bug，别重试，记事件 |
| 401 | `{ error: "unauthorized" }` | 停止上传并重新配对 |
| 413 | `{ error: "upload_too_large" }`，超过 200 MB | 切小重传 |
| 415 | `{ error: "unsupported_media_type", header, detail }` | v0.1.x 只收 wav |
| 5xx | `{ error: "internal" }` | 退避重试 |

```bash
curl -X PUT http://<mac>:8787/v1/segments/pixel8-20261230-0007 \
  -H 'Authorization: Bearer <token>' \
  -H 'Content-Type: audio/wav' \
  -H 'X-Xpin-Device-Id: pixel8' \
  -H 'X-Xpin-Started-At: 2026-12-30T02:15:04.000Z' \
  -H 'X-Xpin-Format: wav' \
  -H 'X-Xpin-Sample-Rate: 16000' \
  -H 'X-Xpin-Duration-Ms: 2000' \
  -H 'X-Xpin-Trigger: vad' \
  -H 'X-Xpin-Prev-Gap-Ms: 1140000' \
  -H 'X-Xpin-Interruption-Before: call' \
  --data-binary @0007.wav
```

`POST /v1/segments` 是兼容别名：同一个处理函数，只是 `segmentId` 放在 `X-Xpin-Segment-Id` 头里，其余头与返回码完全相同。旧的 409 `already_received` 不再返回，重复上传统一是 204。

## 表

`db.ts` 建十一张表（docs/04 §5.4）：

| 表 | 内容 | 写入方 |
| --- | --- | --- |
| `segments` | 分段与状态 | 入库（拖入与上传）、转写、保留策略 |
| `utterances` | 句子与绝对时间 | 转写流水线 |
| `gaps` | 手机上报的缺口 | 入库（`X-Xpin-Prev-Gap-Ms` 与 `X-Xpin-Interruption-Before`） |
| `events` | 事件 | 还没有写入方（事件只在当次 run 的返回值与日志里） |
| `asr_transcripts` | 两个提供方的转写行 | 质量看板的 `compare` |
| `asr_judgements` | 每对句子的判词 | 质量看板的 `judge` |
| `reviews` | 复盘 | 没有写入方，v0.2 复用 |
| `feedback` | 反馈追加行，`category` 存模板名 | 卡片反馈 |
| `cards` | 卡片与正文 HTML | 卡片生成 |
| `runs` | 每次 run 的 token、耗时、状态、阶段、调用明细 | 卡片生成 |
| `days` | 标星 | 管理页 |

`runs` 的 `stage` 与 `calls` 两列是后加的：老库在 `openDb()` 时由 `addMissingColumns` 补列，旧的 `status = 'ok'` 迁成 `done`。

## 模块

| 文件 | 职责 | docs/04 |
| --- | --- | --- |
| `src/config.ts` | 环境变量配置（端口、数据目录、保留、ASR 链） | 9.1 |
| `src/agent/config.ts` | 模型网关配置与 `.env.local` 查找 | 9.1 |
| `src/log.ts` | JSON Lines 日志，一天一个文件 | 9.1 |
| `src/audio.ts` | WAV 头解析、ffmpeg 转 16 kHz 单声道 | 5.3 |
| `src/ingest.ts` | 落盘 + 建索引（收件箱与上传共用） | 5.1 / 5.3 |
| `src/upload.ts` | 上传请求头契约：必填、枚举、带时区的 ISO 8601 | 4.2 / 5.1 |
| `src/inbox.ts` | 轮询 `data/inbox/` | 6.1 |
| `src/db.ts` | SQLite 索引，十一张表 | 5.4 |
| `src/pipeline.ts` | 串行转写队列与崩溃续跑 | 6.1 |
| `src/server.ts` | HTTP 路由、鉴权、Range、生成接口 | 5.1 / 6.5 / 8.5 |
| `src/asr/*` | 提供方链、whisper、SenseVoice、云 API、质量抽样 | 6.2 |
| `src/timeline/*` | 时间轴组装与按小时分组 | 6.4 / 8.1 |
| `src/agent/*` | 卡片流水线、模型客户端、提示词、HTML 白名单 | 7.1–7.9 |
| `src/memory/*` | 记忆文件与偏好聚合 | 7.5–7.7 |
| `src/retention.ts` / `src/day-delete.ts` | 保留计划与按天删除 | 5.5 / 9.3 |
| `src/storage.ts` | 按天统计原音字节数、列音频目录 | 9.3 |
| `src/pairing.ts` | 配对 token 与配对码 | 5.6 |
| `src/web/*` | 时间轴页、收件箱页、管理页、看板、配对页、主题外壳 | 8.1–8.5 |
| `src/app.ts` / `src/main.ts` | 装配与进程入口 | — |

## 测试

```bash
cd server
npm test                  # 全部（含集成）
npm run test:unit         # test/ 下的纯单元与 HTTP 测试，不需要 whisper
npm run test:integration  # integration/，真跑 ffmpeg 与 whisper-cli
npm run typecheck
```

集成测试需要 `~/.cache/whisper/ggml-large-v3-turbo.bin`；模型不在就直接报错，不会静默跳过。所有测试把 `data/` 指到系统临时目录，不碰仓库里的 `data/`。

夹具：`test/fixtures/whisper-zh-tokens.json` 是 2026-12-30 在本机用 `whisper-cli -l zh -ojf` 录下来的真实输出；`integration/fixtures/say-zh-8s.wav` 是 `say -v Tingting` 生成的 8.3 秒 16 kHz 单声道 WAV（拖入目录的验收）；`integration/fixtures/say-zh-2s.wav` 是同样方法生成的 2.0 秒 WAV（`PUT /v1/segments/{id}` 的集成测试）。上传接口的契约测试在 `test/upload.test.ts`，注入的是假 ffmpeg，不依赖模型。
