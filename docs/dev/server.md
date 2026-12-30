# 电脑端服务（server）

v0.1.0 电脑端链路骨架：把音频放进 `data/inbox/`，转成 16 kHz 单声道，用 whisper.cpp 转写，时间轴页出现带时间戳的文字，点一句播对应原音。不需要手机。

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

依赖：Node ≥ 22.5（用内置 `node:sqlite`，没有原生模块）、`ffmpeg`、`whisper-cli` 与 `~/.cache/whisper/ggml-large-v3-turbo.bin`。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `XPIN_DATA_DIR` | `<当前目录>/data` | 数据根目录，支持 `~/` |
| `XPIN_HOST` | `127.0.0.1` | 监听地址；v0.1.0 没有 token 鉴权（docs/04 §8.5 是 v0.1.2），所以默认只听本机，给手机上传时再改成 `0.0.0.0` |
| `XPIN_PORT` | `8787` | 端口 |
| `XPIN_WHISPER_BIN` | `whisper-cli` | whisper.cpp 可执行文件 |
| `XPIN_WHISPER_MODEL` | `~/.cache/whisper/ggml-large-v3-turbo.bin` | 模型路径 |
| `XPIN_FFMPEG_BIN` | `ffmpeg` | ffmpeg 可执行文件 |
| `XPIN_LANG` | `zh` | `whisper-cli -l` |
| `XPIN_POLL_MS` | `2000` | 收件箱与转写队列的轮询间隔 |

非法数字（例如 `XPIN_PORT=http`）直接报错退出，不会悄悄退回默认值。

## 数据目录

```
data/
  inbox/                        拖入目录；原始文件留在原地不动
  audio/<day>/<segmentId>.wav   16 kHz / 单声道 / 16-bit PCM，唯一的存储格式
  db/xpin.sqlite                索引（node:sqlite，WAL）
  logs/<YYYY-MM-DD>.log         JSON Lines，一天一个文件
  tmp/                          whisper 输出，用完即删
```

- `day` 是本地时区的日期。拖入文件没有录制时间，取文件自身的修改时间；上传分段取 `X-Xpin-Started-At` 在电脑时区的日期。跨午夜的分段归开始时间所在日（docs/04 §5.3）。
- `segmentId` = `inbox-<文件名 slug>-<内容哈希前 8 位>`（拖入），或手机给的 id（上传）。同一个文件重复拖入不会产生第二条记录；同名但内容变了是新分段。
- 分段状态：`received → transcribing → transcribed | failed`。进程被杀后，留在 `transcribing` 的行会在下次启动时重新排队。
- 上传体先落在 `audio/<day>/<segmentId>.wav.<uuid>.tmp`（每个请求一个 uuid，两个并发的同 id 上传不会共用同一个临时文件），成功后改名（或被 ffmpeg 的 `.part` 替代），用完即删；只有进程中途被杀才可能留下。

## 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/` | 时间轴页（服务端渲染，`?day=YYYY-MM-DD` 切天） |
| GET | `/v1/days` | 有音频的日期列表与计数 |
| GET | `/v1/days/{day}/timeline` | 一天的时间轴 JSON（docs/04 §3 的 `DayTimeline`） |
| GET | `/v1/audio/{segmentId}` | 分段 WAV，支持 `Range`（206 + `Content-Range`） |
| PUT | `/v1/segments/{segmentId}` | 手机上传分段：元数据走请求头，体是音频字节（docs/04 §4、§5.1） |
| POST | `/v1/segments` | 同一处理函数的兼容别名，id 放在 `X-Xpin-Segment-Id`。**兼容，v0.1.2 删除** |

### 跨站写入（CSRF）

所有非 GET/HEAD 请求先过一道来源检查，命中就 `403 {"error":"cross_site_refused"}`，什么都不改（在 token 校验之前，所以有没有 token 都拦）：

- `Sec-Fetch-Site: cross-site`；或
- 带了 `Origin`，且它的 host 与 `Host` 头不一致；解析不出的 `Origin`（例如 `null`）、没有 `Host` 头也算不一致，一律拒绝而不是放行。

同源页面（`Origin` 的 host 等于 `Host`）、不带 `Origin` 的请求（curl、手机 App）照旧。只监听 `127.0.0.1` 时页面和写接口本来就不鉴权，这道检查防的是"随便哪个网页都能向 `http://127.0.0.1:8787/admin/days/...` 提交删除"（H6）。读接口（GET/HEAD）不受影响。

时间轴 JSON 的 `gaps[].reason`：`not_recorded`（两段之间没录到，超过 1 分钟才算）、`asr_failed`（这段没转出来），以及手机以后会报的 `call` / `pause` / `focus-loss` / `app-killed`。缺口是从分段算出来的，不是存的表。

### PUT /v1/segments/{segmentId}

路径里的 `segmentId` 是幂等键，`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`。它会进文件路径，所以不合规直接 400，不做修补。元数据只从请求头读，体是音频字节：

| 头 | 必填 | 说明 |
| --- | --- | --- |
| `Authorization` | 否 | `Bearer <token>`。本版不校验（docs/04 §8.5 是 v0.1.2），只在日志 `upload.accepted` 里记 `auth: bearer`；token 本身不落到任何地方 |
| `Content-Type` | 否 | `audio/wav`（别名 `audio/x-wav`、`audio/wave`）或 `application/octet-stream`，缺省按 octet-stream；其他值 415 |
| `X-Xpin-Device-Id` | **是** | 设备标识 |
| `X-Xpin-Started-At` | **是** | ISO 8601 且必须带时区（`Z` 或 `±HH:MM`），例如 `2026-12-30T02:15:04.000Z`。不带时区的 `2026-12-30T02:15:04`、`2026-02-30` 这种不存在的日期都返回 400 |
| `X-Xpin-Format` | **是** | 本版只接受 `wav`；其他值 415 |
| `X-Xpin-Sample-Rate` | 否 | 正整数，默认 `16000`。只记录，存下来的永远是 16 kHz |
| `X-Xpin-Trigger` | 否 | `continuous` / `vad`，默认 `continuous` |
| `X-Xpin-Duration-Ms` | 否 | 非负整数，手机量到的时长。只记录，索引里存的是落盘文件自己的时长 |
| `X-Xpin-Prev-Gap-Ms` | 否 | 非负整数，与上一段的间隔毫秒数 |
| `X-Xpin-Interruption-Before` | 否 | `none` / `call` / `focus-loss` / `pause`，用来解释缺口 |

可选头缺省就用默认值；给了但不合规（不是整数、不在枚举里）也是 400，不会悄悄丢掉。

落盘：请求体先写到 `data/audio/<day>/<segmentId>.wav.<uuid>.tmp`（和目标同目录，改名才是原子的；uuid 每个请求一个，所以并发的同 id 上传各写各的临时文件），上限 200 MB，超出 413 并删掉半截文件。`day` 按 `X-Xpin-Started-At` 在电脑时区的日期。体已经是 16 kHz 单声道 16-bit WAV 就原子改名到 `.wav`，跳过 ffmpeg；否则和拖入目录一样经 ffmpeg 转码（写 `.part` 再改名）。然后写入索引 `state=received`、叫醒转写队列（和拖入目录同一条流水线），`.tmp` 用完即删。

返回：

| 码 | 含义 | 手机该怎么做（docs/04 §4.2） |
| --- | --- | --- |
| 201 | `{ segmentId, day, state: "received" }`，首次收到 | 记为成功 |
| 204 | 同一 id 再次 PUT：文件和索引行已覆盖，旧的转写结果清掉，重新排队转写（两个并发同 id 上传里后到的那个也是 204；这一天刚被按天删除且分段录制于删除之前时同样回 204 但不落库，见 [retention.md](retention.md)） | 记为成功 |
| 400 | `{ error: "invalid_segment_id", detail }` 或 `{ error: "invalid_header", header, detail }` | 报文有 bug，别重试，记事件 |
| 413 | `{ error: "upload_too_large" }`，超过 200 MB | 切小重传 |
| 415 | `{ error: "unsupported_media_type", header, detail }` | 本版只收 wav |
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

`POST /v1/segments` 是兼容别名（**v0.1.2 删除**）：同一个处理函数，只是 `segmentId` 放在 `X-Xpin-Segment-Id` 头里，其余头与返回码完全相同。旧的 409 `already_received` 不再返回，重复上传统一是 204。

## 模块

| 文件 | 职责 | docs/04 |
| --- | --- | --- |
| `src/config.ts` | 环境变量配置 | 9.1 |
| `src/log.ts` | JSON Lines 日志，一天一个文件 | 9.1 |
| `src/audio.ts` | WAV 头解析、ffmpeg 转 16 kHz 单声道 | 5.3 |
| `src/ingest.ts` | 落盘 + 建索引（收件箱与上传共用） | 5.1 / 5.3 |
| `src/upload.ts` | 上传请求头契约：必填、枚举、带时区的 ISO 8601 | 4.2 / 5.1 |
| `src/inbox.ts` | 轮询 `data/inbox/` | 6.1 |
| `src/db.ts` | SQLite 索引，六张表 | 5.4 |
| `src/asr/whisper-cli.ts` | 调 `whisper-cli`（`-ojf`，带 token 时间戳） | 6.2a |
| `src/asr/whisper-json.ts` | token 时间戳合并成句子 | 6.3 |
| `src/timeline/utterances.ts` | 相对偏移换成绝对时间 | 6.3 |
| `src/timeline/day-timeline.ts` | 一天的时间轴：缺口、统计、按小时分组 | 6.4 / 8.1 |
| `src/pipeline.ts` | 串行转写队列与崩溃续跑 | 6.1 |
| `src/server.ts` | HTTP 路由与 Range | 5.1 / 6.5 |
| `src/web/timeline-page.ts` | 时间轴页 HTML + 点击播放 | 8.1 |
| `src/app.ts` / `src/main.ts` | 装配与进程入口 | — |

`db.ts` 建了六张表（docs/04 §5.4），v0.1.0 只写 `segments` 和 `utterances`；`gaps`、`events`、`reviews`、`feedback` 留给后续版本的手机事件与复盘 Agent。

## 测试

```bash
cd server
npm test                  # 全部（含集成）
npm run test:unit         # test/ 下的纯单元与 HTTP 测试，不需要 whisper
npm run test:integration  # integration/，真跑 ffmpeg 与 whisper-cli
npm run typecheck
```

集成测试需要 `~/.cache/whisper/ggml-large-v3-turbo.bin`；模型不在就直接报错，不会静默跳过。所有测试把 `data/` 指到系统临时目录，不碰仓库里的 `data/`。

夹具：`test/fixtures/whisper-zh-tokens.json` 是 2026-12-30 在本机用 `whisper-cli -l zh -ojf` 录下来的真实输出；`integration/fixtures/say-zh-8s.wav` 是 `say -v Tingting` 生成的 8.3 秒 16 kHz 单声道 WAV（拖入目录的验收）；`integration/fixtures/say-zh-2s.wav` 是同样方法生成的 2.0 秒 WAV，内容是"上传第二段音频"（`PUT /v1/segments/{id}` 的集成测试）。上传接口的契约测试在 `test/upload.test.ts`，注入的是假 ffmpeg，不依赖模型。

## 与 docs/04 的差异

- 存储布局按 issue #2：`data/audio/<day>/<segmentId>.wav`，而不是 §5.3 的 `data/YYYY-MM-DD/segments/{id}.opus`。转成 WAV 是为了 v0.1.0 用 ffmpeg 统一解码，并让浏览器直接播。
- 上传端点已对齐 §4 表的 `PUT /v1/segments/{id}`（元数据走头）。与 §5.2 的"同 id 已存在 → 409"不同：本版是幂等覆盖，重复 PUT 返回 204 并覆盖文件与索引行。`POST /v1/segments` 只是兼容别名，v0.1.2 删除。
- `GET /v1/days` 不在 §4 的表里，是给时间轴页的切天导航加的。
- §6.5 的 `?from=&to=` 没做：浏览器自己用 `Range` 和 `currentTime` 定位，页面已经够用。
- 服务要求 Node ≥ 22.5（`node:sqlite`），项目其它地方写的是 Node ≥ 20。
