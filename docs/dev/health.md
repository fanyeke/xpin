# 手机健康上报（`POST /v1/health`）

手机 v0.1.9 起把自身的运行状况上报给电脑：自查结果（`selfcheck`）、被杀（`killed`）、开机（`booted`）和有记录的缺口（`gap`）。电脑端收下就写库，管理页列出最近 50 条。

## 接口

```
POST /v1/health
Authorization: Bearer <token>
Content-Type: application/json

{
  "ts": 1798500000000,
  "deviceId": "pixel8",
  "type": "selfcheck",
  "ok": false,
  "checks": { "microphone": true, "upload": false },
  "gap": { "startedAtMs": 1798499400000, "endedAtMs": 1798500000000, "reason": "app-killed" }
}
```

- 需要 phone token（和 `GET /v1/status` 同级；`XPIN_SKIP_AUTH=1` 时跳过）。不对或没带 → `401 {"error":"unauthorized"}`，一个字节都不落库。
- 响应 `200 {"ok":true,"stored":1}`：`stored` 是这次写进 `health_events` 的事件条数（每个请求 1 条）。

### 体校验（严格，出错返 `400 {"error":"invalid_body","detail":…}`）

| 字段 | 规则 |
| --- | --- |
| `ts` | 非负整数，毫秒时间戳 |
| `deviceId` | 非空字符串（两端空白会被去掉） |
| `type` | `selfcheck` / `killed` / `booted` / `gap` 之一 |
| `ok` | 布尔值 |
| `checks` | 对象，每个值都是布尔值，键不能为空字符串（可以是 `{}`） |
| `gap` | 可选。`null` 或缺失都当作"没有缺口"；有值时必须是 `{ startedAtMs, endedAtMs, reason }`，两个毫秒值是非负整数且 `endedAtMs >= startedAtMs`，`reason` 非空 |

不认识或不合规的字段直接 400，不修补、不猜默认值。

## 落库

- **每一类事件**都追加到 `health_events(id, ts, day, device_id, type, ok, checks_json, gap_json)`；`id` 是服务端生成的 UUID，`day` 是 `ts` 在电脑时区的日期。`checks` 与 `gap` 原样存 JSON（`checks_json` 读不出来时，管理页显示"读不出"，不会当成"全部正常"）。
- **`type` 是 `killed` 或 `gap` 且带 `gap`** 时，另外写一行 `gaps`：`start`/`end` 由两个毫秒值转成 ISO 8601，`reason` 用上报值，`day` 取 `gap.startedAtMs` 在电脑时区的日期（与分段"跨午夜归开始那天"同一口径）。时间轴的缺口就是这么来的（见 [asr.md](asr.md) 的"缺口记录"）。
- 其他类型即使带了 `gap` 也只写进 `gap_json`，不生成 `gaps` 行：`selfcheck` 的 `gap` 只是附加信息。
- `health_events` 带 `day` 列，所以按天删除（`DELETE /v1/days/{day}` 与保留策略）会把那天的健康事件一起删掉，并在响应的 `rows.health_events` 里计数。

## 管理页

`GET /admin` 底部多了"最近健康事件"（`data-health="1"`）：最近 50 条，按 `ts` 倒序，列是时间（电脑本地时间 `YYYY-MM-DD HH:MM:SS`）、设备、类型、ok、异常项。异常项是 `checks` 里为 `false` 的键名，多个用 `、` 连接；没有异常时显示 `—`。每行带 `data-health-ts` / `data-health-type` / `data-health-ok` / `data-health-failing`，方便测试和以后的前端脚本读取。一条都还没收到时显示"还没有收到健康事件"。

## 日志

收到一条就写一行 `health.received`：`day`、`deviceId`、`type`、`ok`、`failing`（为 false 的 checks 键名数组）。

## 代码位置

| 文件 | 职责 |
| --- | --- |
| `src/health.ts` | 体校验（`parseHealthEvent`）、`HealthBodyError`、`hasReportedGap`、`failingChecks` |
| `src/db.ts` | `health_events` 表、`saveHealthEvent` / `listHealthEvents`、`deleteDay` 级联 |
| `src/server.ts` | `POST /v1/health` 路由、`needsToken` 规则、`/admin` 传入最近 50 条 |
| `src/web/admin-page.ts` | "最近健康事件"表 |
| `test/health.test.ts` | 校验、鉴权、落库、缺口、管理页、按天删除 |
