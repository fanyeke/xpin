# 转写提供方、配对与状态接口（v0.1.3）

v0.1.3 把转写从"只有 whisper"改成"可插拔的提供方链"，默认本地 SenseVoice，失败回退 whisper.cpp；同一版加了手机要用的配对、状态接口，以及转写质量看板和管理页的基础。整条链路的跑法见 [电脑端服务](server.md)。接口与环境变量总表见 [server.md](server.md)。

## 提供方接口（docs/04 §6.2）

```ts
export type AsrContext = {
  segmentId: string;
  startedAt: string;              // 分段开始时间（ISO 8601，带时区）
  signal?: AbortSignal;           // 链放弃这次尝试时触发，子进程会被杀掉
};

export type AsrProvider = {
  id: string;                     // 写进每句的 Utterance.asrProvider
  transcribe(wavPath: string, ctx: AsrContext): Promise<Utterance[]>;
};
```

- 每个提供方拿到的是 16 kHz 单声道 WAV 的绝对路径，返回**和现有 whisper 输出同形状**的 `Utterance[]`：`id / day / start / end / text / segmentId / offsetMs / asrProvider`。
- 相对偏移换算成绝对时间只在 `src/asr/provider.ts` 的 `utterancesFromSentences` 做一次（docs/04 §6.3）。
- 三家都走同一套断句规则 `foldAtoms`（`src/asr/whisper-json.ts`）：超过 1 秒的停顿、句号问号感叹号、逗号且已有 12 字、或满 60 字 / 20 秒就断句。所以同一段音频、不同提供方，出来的句子粒度和形状一致，质量看板能并排比较。

| 提供方 id | 别名 | 实现 | 说明 |
| --- | --- | --- | --- |
| `sensevoice` | `local` | `src/asr/sensevoice-provider.ts` + `sensevoice_transcribe.py` | 本地默认。sherpa-onnx 的 SenseVoice int8，用 Silero VAD 切子段，子段边界即时间戳 |
| `whisper.cpp` | `whisper` | `src/asr/whisper-provider.ts`（`whisper-cli`） | 基线。token 级时间戳（`-ojf`）合并成句 |
| `cloud-api` | `api` | `src/asr/cloud-api.ts` | OpenAI 兼容 `POST {base}/audio/transcriptions`，读 `verbose_json` 的 `segments` |

### 回退链

`src/asr/chain.ts`：按 `ASR_PROVIDER` 给的顺序逐个试，第一个成功就用它。

- 抛错或者超过 `ASR_TIMEOUT_MS` 就换下一家；每次失败写一行 `asr.provider_failed` 日志（带 provider 与原因），成功写 `asr.transcribed`（带 `provider` 与 `failedProviders`）。
- 超时会把 `AbortSignal` 传给提供方，`exec.ts` 直接 `SIGKILL` 子进程，不留下挂着的 whisper / python。
- **每句的 `asrProvider` 写的是真正产出这句的那家**，回退不会被误记成默认提供方。
- 全部失败 → 分段标 `failed`，时间轴按 `asr_failed` 记缺口。

### 云 API（6.2c）

`POST {ASR_CLOUD_BASE_URL}/audio/transcriptions`，`Authorization: Bearer $ASR_CLOUD_API_KEY`，multipart 字段：`file`（16 kHz 单声道 WAV，文件名 `audio.wav`）、`model`、`response_format=verbose_json`、`language`。

返回按 OpenAI 兼容格式解析：`segments[].start/end` 是秒，换算成毫秒后走同一套断句。只返回整段 `text` 的服务也能用：折成一句，时间跨度取落盘 WAV 自己的时长。本版只实现了客户端并用 mock 服务测过，**没有用真实 key 调用过**。

## 配置项

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ASR_PROVIDER` | `sensevoice,whisper` | 提供方顺序（失败回退次序），逗号分隔。可用 `local` / `api` 别名。不认识的名字直接启动报错 |
| `ASR_TIMEOUT_MS` | `300000` | 单次尝试的上限，超时换下一家 |
| `ASR_SENSEVOICE_PYTHON` | `<server 目录>/.venv/bin/python` | 装了 sherpa-onnx 的解释器 |
| `ASR_SENSEVOICE_MODEL` | `~/.cache/xpin/models/sense-voice` | 模型目录（`model.int8.onnx` + `tokens.txt`） |
| `ASR_SENSEVOICE_VAD` | `~/.cache/xpin/models/silero_vad.onnx` | 切子段用的 Silero VAD |
| `ASR_CLOUD_BASE_URL` | — | 云 API 前缀，例如 `https://dashscope.aliyuncs.com/compatible-mode/v1`（结尾斜杠会被去掉） |
| `ASR_CLOUD_API_KEY` | — | 云 API key |
| `ASR_CLOUD_MODEL` | — | 云 API 模型名 |
| `XPIN_SKIP_AUTH` | 关 | `1` 时跳过 Bearer 校验，只给本机测试与 CI 用；`XPIN_HOST` 不是本机回环地址（`127.0.0.1` / `localhost` / `::1`）时直接启动报错，不会静默全开 |

`ASR_CLOUD_*` 三项要么都给、要么都不给：只给一部分直接报错；`ASR_PROVIDER` 里写了 `api` 却没配三项也报错。其余变量见 [server.md](server.md)。

## 模型下载

```bash
bash scripts/fetch-models.sh          # 到 ~/.cache/xpin/models/，不进仓库
cd server
uv venv --python 3.14 .venv
uv pip install --python .venv/bin/python sherpa-onnx numpy
```

落地：

```
~/.cache/xpin/models/
  sense-voice/model.int8.onnx      226 MB   sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09
  sense-voice/tokens.txt
  silero_vad.onnx                  632 KB
```

任务里写的模型名 `sherpa-onnx-sense-voice-zh-int-2025-09-09` 在 k2-fsa 的 release 里不存在，实际下载的是 2025-09-09 那版 SenseVoice int8（中英日韩粤）。脚本对已存在的文件跳过，可重复跑；下载失败直接退出，不会留半截文件当模型用。

`sensevoice_transcribe.py` 的约定：`--model-dir --vad-model --wav --language`，stdout 打一行 JSON `{"lines":[{"startMs":…,"endMs":…,"text":"…"}]}`；出错写 stderr 并返回非零（崩溃不会被当成静音）。**没有整段兜底识别**：VAD 一点语音都没切到就输出 `{"lines": []}`——拿整段静音去问 SenseVoice 会幻觉出一个"我"（验收时 20 秒纯静音实测如此），那句话会进时间轴和复盘卡片。空就是空：分段仍然标 `transcribed`、句子数为 0（`test/pipeline.test.ts` 有这条），真静音不会永远卡在待转写。

**没装模型也能跑**：`ASR_PROVIDER` 默认第一项是 `sensevoice`，Python 或模型缺失时它抛错，链自动退到 `whisper.cpp`，时间轴照常出字，`asrProvider` 记 `whisper.cpp`。

## 转写质量看板（6.7）

- 打开 `http://127.0.0.1:8787/admin/asr` 或 `/admin/asr?day=YYYY-MM-DD`（`/admin` 每一行有链接）。
- 页面从当天抽最多 20 句（按时间均匀取，首尾必取，同一页重复刷新不会换题），左边 `whisper.cpp`、右边 `sensevoice`；右边按"时间有重叠"对齐到左边的句子，对不上就写"（没有对应句子）"。
- 每句三个按钮：**左对 / 右对 / 都错**，点完写 `asr_judgements` 表（`day, segment_id, offset_ms, left_provider, right_provider, judgement, judged_at`）；同一句再判会覆盖上一次。页顶显示 `两家各对了多少`、都错多少、已判多少。
- 流水线把胜出的那家文本行另存进 `asr_transcripts`；缺另一家时，用下面这条让它跑一次（对每个分段各跑一遍缺失的提供方，结果存进 `asr_transcripts`）：

```bash
curl -X POST 'http://127.0.0.1:8787/admin/asr/compare?day=2026-12-29'
```

- 接口约定：`POST /admin/asr/judge`（表单：`day / segmentId / offsetMs / judgement`），成功 303 回看板页；`judgement` 不在 `left|right|both-wrong` 里就 400。

真机对照（本机 2026-12-30，10.7 秒 `say -v Tingting` 中文音频）：

| 提供方 | 文本 |
| --- | --- |
| whisper.cpp（large-v3-turbo） | 今天下午3点,我在客厅里整理上周的会议记录,关键词是咖啡和晴空,还有时间轴,最后依据记下来。 |
| sensevoice（int8 2025-09-09） | 今天下午三点我在客厅里整理上周的会议记录关键词是咖啡和晴空还有时间轴最后一句记下来 |

两家都能用，错字各不相同（whisper 把"一句"听成"依据"，SenseVoice 输出不带标点）。

## 配对（5.2、5.6、8.5）

1. 首次启动写 `data/config.json`：`{ "token": "<43 位 base64url>", "createdAt": "…" }`，权限 0600。**已有的 token 不会被覆盖**，所以重启后已配对的手机继续能用；这个文件读不了或没有可用 token 时服务拒绝启动，而不是悄悄换一把新的。
2. 在电脑上打开 `http://<电脑地址>:8787/pair`：页面显示 6 位配对码（5 分钟有效、只能用一次）和当前监听地址。只监听 `127.0.0.1` 时页面会提示用 `XPIN_HOST=0.0.0.0 npm start`。
3. 手机 `POST /v1/pair`，体是 `{"code":"123456"}`：

```bash
curl -X POST http://127.0.0.1:8787/v1/pair -H 'content-type: application/json' -d '{"code":"123456"}'
# 200 {"token":"…","serverVersion":"0.1.3"}
# 401 {"error":"invalid_pairing_code"}   错码、过期、已经用过都走这个
```

4. 之后手机的请求都带 `Authorization: Bearer <token>`。**始终要 token 的接口**：`PUT /v1/segments/{id}`（含 `POST /v1/segments` 别名）、`GET /v1/status`、`DELETE /v1/days`、`POST /v1/health`（v0.1.x 修复中）。其余接口 loopback 开放、LAN 要 token，规则见 [server.md](server.md)。不对或没带 → `401 {"error":"unauthorized"}`，请求体一个字节都不会落盘。
5. 只监听本机（`127.0.0.1` / `localhost` / `::1`）时，页面和读取接口不鉴权，`data/inbox/` 拖文件的流程不需要 token（本机 `/admin`、`/admin/asr` 也不鉴权）。一旦 `XPIN_HOST` 是 `0.0.0.0` 这类局域网地址，除 `/pair` 与 `/v1/pair` 外**所有**接口都要 token，`/pair` 与 `/v1/pair` 保持开放，否则手机没法加入。
6. 测试与 CI 用 `XPIN_SKIP_AUTH=1` 跳过校验；它只在本机回环地址上允许：`XPIN_SKIP_AUTH=1` 配上 `XPIN_HOST=0.0.0.0`（或任何非回环地址）在 `loadConfig` 里就报错退出，不会静默把全部接口打开。真实 token 的路径在 `test/auth-http.test.ts` 里覆盖（配对码、错码、过期、一次性、带 token 200、无 token 401）。

## 状态接口（5.5）

```bash
curl -H 'Authorization: Bearer <token>' 'http://127.0.0.1:8787/v1/status?day=2026-12-29'
# 200 {"day":"2026-12-29","received":3,"transcribed":1,"segmentIds":["…0007","…0008","…0009"],"deletedAt":null}
```

- `received` 是**当天索引里的分段总数**（不是"待转写"），手机用它核对上传是否到达；`transcribed` 是状态为 `transcribed` 的数量；`segmentIds` 是当天的全部分段 id；`deletedAt` 是这一天被按天删除时的时间（毫秒时间戳），没被删过是 `null`——手机据此停止重传（见 [retention.md](retention.md) 的"删除墓碑"）。失败和待转写的分辨留给后续版本。
- `day` 不是 `YYYY-MM-DD` 或没给 → `400 {"error":"invalid_day"}`；这一天没有音频 → 200 且三个计数都是 0 和空数组。
- 按天删除的墓碑上线后，响应多一个 `deletedAt`（毫秒或 null）：手机核对时不得重传墓碑之前的分段。v0.1.x 修复中，服务端还没这个字段。

## 缺口记录（6.6、5.4）

`PUT /v1/segments/{id}` 带下面任一情况就写一行 `gaps(day, start, end, reason, segment_id)`：

- `X-Xpin-Prev-Gap-Ms` > 15000 → `reason` 是 `X-Xpin-Interruption-Before` 给的值，没给就是 `not_recorded`；
- `X-Xpin-Interruption-Before` 不是 `none`（`call` / `focus-loss` / `pause`）→ 即便没给毫秒数也记一行，长度未知时 `start == end`（标在分段开始时间上）。

**语义**：`X-Xpin-Prev-Gap-Ms` 是"这一段开始前那段静音的毫秒数"，所以 `start = 开始时间 − prevGapMs`，`end = 开始时间`。手机端要按这个口径上报。

`gaps` 表是手机上报缺口的权威，`segment_id` 记住是哪一段报的（v0.1.8 之前建的库在打开时自动加这一列，老行的 `segment_id` 是 NULL）。时间轴 JSON 的 `gaps` = **表里的行** + 从分段推导的缺口（`not_recorded` / `asr_failed`）：同一段静音两边都有时只留表里那行（推导那份丢掉，所以既不会把来电说成"没录到"，也不会把同一个缺口列两遍），`asr_failed` 则总是保留。被重传覆盖的分段（同 id 再 PUT，204）连它的 `gaps` 行一起清掉。

重传同 id（204）会在同一个事务里清掉旧的 `utterances`、`asr_transcripts`（两家提供方的行）、`asr_judgements` 和归属这个分段的 `gaps` 行：旧音频的转写不会再和新音频并排出现在 `/admin/asr`，也不会留下幽灵缺口。

## 管理页（8.5 基础）

`GET /admin` 按天列：收到、已转写、失败、卡片数、占用（`data/audio/<day>/` 的字节数）。占用或复盘读不出来时显示"读不出 / unknown"，不显示 0。卡片数来自 `reviews` 表，v0.1.4 之前一直是 0。

## 代码地图

| 文件 | 职责 |
| --- | --- |
| `src/asr/provider.ts` | 提供方契约 + 句子→Utterance 的唯一换算 |
| `src/asr/chain.ts` | 按顺序试、超时、回退、失败日志 |
| `src/asr/whisper-provider.ts` / `whisper-cli.ts` / `whisper-json.ts` | whisper.cpp 提供方、调用、token 断句（`foldAtoms` 也在这里） |
| `src/asr/sensevoice-provider.ts` / `sensevoice-json.ts` / `sensevoice_transcribe.py` | SenseVoice 提供方、输出解析、Python 侧识别 |
| `src/asr/cloud-api.ts` | OpenAI 兼容云 API |
| `src/asr/providers.ts` | 提供方 id 表与按配置装配 |
| `src/asr/quality.ts` | 抽样、按时间对齐、判据统计 |
| `src/pairing.ts` | token 与配对码 |
| `src/gaps.ts` | 手机上报的缺口 → `gaps` 行 |
| `src/storage.ts` | 一天的音频占用 |
| `src/web/pair-page.ts` / `admin-page.ts` / `asr-page.ts` | 三个服务端渲染页 |
| `scripts/fetch-models.sh` | 下载 SenseVoice int8 与 Silero VAD |

## 测试

```bash
cd server
npm run test:unit         # 含提供方契约、回退链、SenseVoice 解析、云 API(对 mock)、配对、状态、缺口、管理页、质量看板
npm run test:integration  # 真 whisper-cli、真 SenseVoice（模型与 .venv 在时）
```

- 提供方契约与回退：`test/asr-provider.test.ts`、`test/asr-chain.test.ts`、`test/pipeline.test.ts`。
- SenseVoice 输出解析（夹具文本）：`test/sensevoice.test.ts`；真实模型：`integration/asr-providers.test.ts`。
- 云 API 客户端对 mock 服务（断言 multipart 含 `file`、`model`、`language`）：`test/cloud-api.test.ts`。
- 配对与鉴权：`test/auth.test.ts`（服务层）、`test/auth-http.test.ts`（HTTP 真 token）。
- 缺口、状态、管理页、质量看板：`test/gaps.test.ts`、`test/auth-http.test.ts`、`test/admin-page.test.ts`、`test/asr-quality.test.ts`。

## 已知缺口

- 云 API 只用 mock 服务验证过，没有真实 key 跑过；`segments` 是否逐句、是否带说话人，要看各家实现。
- SenseVoice 没有词级时间戳：句子的起止时间来自 Silero VAD 子段边界，误差在零点几秒；一个子段内部的停顿看不出来。
- 没有停顿的连续语音（例如循环拼接的测试音频）上，VAD 切不出句界，SenseVoice 的句子会比 whisper 粗得多，看板左右两侧就只能按时间重叠勉强配对。真实录音在中途停顿处切开，粒度通常对得上；这也是看板要人判的原因之一。
- 配对码只在内存里，重启后旧码作废（token 不变）；没有二维码，也没有可信设备列表。
- 时间轴未做 `?from=&to=`（沿用 v0.1.0 的做法：浏览器用 `Range` 定位）。
- `/admin` 的删除按钮、标星保留、模型用量属于 v0.1.5 及以后。
