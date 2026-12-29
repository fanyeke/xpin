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
  tmp/                          上传暂存与 whisper 输出，用完即删
```

- `day` 是本地时区的日期。拖入文件没有录制时间，取文件自身的修改时间；跨午夜的分段归开始时间所在日（docs/04 §5.3）。
- `segmentId` = `inbox-<文件名 slug>-<内容哈希前 8 位>`。同一个文件重复拖入不会产生第二条记录；同名但内容变了是新分段。
- 分段状态：`received → transcribing → transcribed | failed`。进程被杀后，留在 `transcribing` 的行会在下次启动时重新排队。

## 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/` | 时间轴页（服务端渲染，`?day=YYYY-MM-DD` 切天） |
| GET | `/v1/days` | 有音频的日期列表与计数 |
| GET | `/v1/days/{day}/timeline` | 一天的时间轴 JSON（docs/04 §3 的 `DayTimeline`） |
| GET | `/v1/audio/{segmentId}` | 分段 WAV，支持 `Range`（206 + `Content-Range`） |
| POST | `/v1/segments` | 手机上传分段（v0.1.1 准备，最小实现） |

时间轴 JSON 的 `gaps[].reason`：`not_recorded`（两段之间没录到，超过 1 分钟才算）、`asr_failed`（这段没转出来），以及手机以后会报的 `call` / `pause` / `focus-loss` / `app-killed`。缺口是从分段算出来的，不是存的表。

### POST /v1/segments

请求体是原始音频字节，元数据走请求头：

| 头 | 必填 | 说明 |
| --- | --- | --- |
| `Content-Type` | 建议 | `audio/wav`、`audio/webm`、`audio/mp4`、`audio/ogg`、`audio/mpeg`、`audio/flac`；认不出按 `other` 存，ffmpeg 仍会尝试解码 |
| `X-Xpin-Segment-Id` | 是 | 幂等键，`[A-Za-z0-9._-]`，1–64 字符；不合规返回 400（不做修补，因为会进文件路径） |
| `X-Xpin-Started-At` | 是 | ISO 8601 时间，分段开始时间；解析失败返回 400 |
| `X-Xpin-Device-Id` | 否 | 默认 `unknown` |
| `X-Xpin-Trigger` | 否 | `continuous` / `vad`，默认 `continuous` |
| `X-Xpin-Source-Name` | 否 | 原始文件名，只做记录 |
| `X-Xpin-Interruption-Before` | 否 | `call` / `focus-loss` / `pause` / `app-killed` / `none`，用来解释缺口 |
| `X-Xpin-Prev-Gap-Ms` | 否 | 与上一段的间隔毫秒数 |

返回：`201 { segmentId, day, state: "received" }`；`409 { error: "already_received", segmentId }`（手机按 docs/04 §4.2 视为成功）；`400` 头不合规；`413` 超过 200 MB。

请求体先落到 `data/tmp/`，转码成功后再索引，所以中途断开不会留下半截记录。

## 模块

| 文件 | 职责 | docs/04 |
| --- | --- | --- |
| `src/config.ts` | 环境变量配置 | 9.1 |
| `src/log.ts` | JSON Lines 日志，一天一个文件 | 9.1 |
| `src/audio.ts` | WAV 头解析、ffmpeg 转 16 kHz 单声道 | 5.3 |
| `src/ingest.ts` | 落盘 + 建索引（收件箱与上传共用） | 5.1 / 5.3 |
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

夹具：`test/fixtures/whisper-zh-tokens.json` 是 2026-12-30 在本机用 `whisper-cli -l zh -ojf` 录下来的真实输出；`integration/fixtures/say-zh-8s.wav` 是 `say -v Tingting` 生成的 8.3 秒 16 kHz 单声道 WAV。

## 与 docs/04 的差异

- 存储布局按 issue #2：`data/audio/<day>/<segmentId>.wav`，而不是 §5.3 的 `data/YYYY-MM-DD/segments/{id}.opus`。转成 WAV 是为了 v0.1.0 用 ffmpeg 统一解码，并让浏览器直接播。
- 上传端点按 issue #2 做成 `POST /v1/segments`（元数据走头），§4 表里写的是 `PUT /v1/segments/{id}`。v0.1.1 对齐时二选一即可。
- `GET /v1/days` 不在 §4 的表里，是给时间轴页的切天导航加的。
- §6.5 的 `?from=&to=` 没做：浏览器自己用 `Range` 和 `currentTime` 定位，页面已经够用。
- 服务要求 Node ≥ 22.5（`node:sqlite`），项目其它地方写的是 Node ≥ 20。
