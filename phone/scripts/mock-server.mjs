#!/usr/bin/env node
// Local stand-in for the computer side, used by the emulator smoke scripts (never by CI).
//
// Implements the v0.1.2 computer contract:
//   POST /v1/pair {code}       -> 200 {token, serverVersion} for a fresh 6 digit code, else 401
//   GET  /v1/status?day=YYYY-MM-DD -> 200 {day, received, transcribed, segmentIds, deletedAt} (needs the token)
//                                deletedAt is the epoch ms the day was deleted on the computer, null otherwise
//   PUT  /v1/segments/<id>     -> 200 {ok, segmentId, bytes} (needs the token), body saved to disk
//   POST /v1/health            -> 200 {ok, stored} (needs the token), event kept for GET /__health
//
// Test helper (not part of the computer contract):
//   GET  /__health             -> 200 {count, events} every health event received so far
//   POST /_xpin/new-code       -> 200 {code} a fresh pairing code
//   POST /_xpin/day-deleted    -> {day, deletedAt} marks a day as deleted on the computer (deletedAt
//                                 in epoch ms, null to clear), so the phone's reconciliation can be
//                                 checked against a real deletion
//
// v0.1.5 inbox contract (phone smoke-inbox.sh):
//   GET  /v1/inbox/<day>            -> 200 {day, cards[6]} (needs the token)
//   POST /v1/cards/<id>/feedback    -> 200 {card}, body {feedback: useful|not_useful|dont_show_again}
//   DELETE /v1/cards/<id>/feedback  -> 200 {card, feedback: null} (undo, the v0.1.6 contract)
//   POST /v1/inbox/<day>/generate   -> 202 {runId} by default, 200 {cards} with XPIN_MOCK_GENERATE_SYNC=1
//   GET  /v1/runs/<id>              -> {runId, status: running|ok, cards?} (done 3 s after the POST)
//   GET  /v1/audio/<id>             -> 2 s 16 kHz mono WAV, honours `Range: bytes=`
//   GET  /themes/themes.json, /themes/<id>/cover.webp -> the design packs from the repository
//   GET  /__feedback                -> the feedback sequence the phone sent, with its method (POST
//                                      write / DELETE clear), for the smoke to assert on
//
// Any request without `Authorization: Bearer <token>` is answered 401 and logged, so the smoke
// script can prove the phone does not upload while unpaired.
//
// Environment:
//   XPIN_MOCK_PORT (8790), XPIN_MOCK_DIR (/tmp/xpin-mock)
//   XPIN_MOCK_TOKEN       token handed out by /v1/pair (default: generated at startup)
//   XPIN_MOCK_PAIR_CODE   initial pairing code (default: random 6 digits)
//   XPIN_MOCK_PERMISSIVE  set to 1 to accept any bearer token (v0.1.1 smoke.sh behaviour)
import {createServer} from 'node:http';
import {mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, normalize, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomInt} from 'node:crypto';

const port = Number(process.env.XPIN_MOCK_PORT ?? 8790);
const outDir = process.env.XPIN_MOCK_DIR ?? '/tmp/xpin-mock';
const permissive = process.env.XPIN_MOCK_PERMISSIVE === '1';
const generateSync = process.env.XPIN_MOCK_GENERATE_SYNC === '1';
const designThemesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../design/themes');
const token = process.env.XPIN_MOCK_TOKEN ?? `mock-token-${randomInt(1e9)}`;
const PAIR_CODE_TTL_MS = 5 * 60 * 1000;

mkdirSync(outDir, {recursive: true});

const loggedHeaders = [
  'authorization',
  'content-type',
  'x-xpin-device-id',
  'x-xpin-started-at',
  'x-xpin-duration-ms',
  'x-xpin-format',
  'x-xpin-sample-rate',
  'x-xpin-trigger',
  'x-xpin-prev-gap-ms',
  'x-xpin-interruption-before',
];

/** segmentId -> local day it was recorded on (`x-xpin-started-at` date part). */
const segmentsByDay = new Map();
/** Every feedback the phone sent, in order, so the smoke script can assert the sequence. */
const feedbackLog = [];
/** runId -> {startedAtMs, day}; the run turns `ok` three seconds later. */
const runs = new Map();
let nextRunId = 1;
const RUN_MS = 3000;
/** Every POST /v1/health body, in arrival order, readable through GET /__health. */
const healthEvents = [];
/** day -> epoch ms the user deleted that day on the computer (absent = not deleted). */
const deletedAtByDay = new Map();
let pairCode = process.env.XPIN_MOCK_PAIR_CODE ?? String(randomInt(100000, 1000000));
let pairCodeIssuedAtMs = Date.now();

function issuePairCode() {
  pairCode = String(randomInt(100000, 1000000));
  pairCodeIssuedAtMs = Date.now();
  return pairCode;
}

function send(res, status, payload) {
  res.writeHead(status, {'content-type': 'application/json'});
  res.end(JSON.stringify(payload));
}

function authorized(req) {
  const header = req.headers.authorization;
  if (permissive) return typeof header === 'string' && header.startsWith('Bearer ');
  return header === `Bearer ${token}`;
}

function redact(name, value) {
  if (name === 'authorization' && typeof value === 'string' && value.startsWith('Bearer ')) {
    return value === `Bearer ${token}` ? 'Bearer <match>' : 'Bearer <redacted>';
  }
  return value;
}

function isoWithOffset(date) {
  const pad = value => String(value).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${String(date.getMilliseconds()).padStart(3, '0')}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** `YYYY-MM-DDTHH:MM:SS<local offset>` for a day and a wall-clock time. */
function isoAt(day, time, milliseconds = 0) {
  const [hours, minutes, seconds] = time.split(':').map(Number);
  const local = new Date(`${day}T${time}`);
  return isoWithOffset(new Date(local.getTime() + milliseconds)).replace(
    /T\d{2}:\d{2}:\d{2}\.\d{3}/,
    `T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`,
  );
}

/** Six cards, one per template; the body markup is the one the agent prompt asks for. */
function buildCards(day) {
  const createdAt = isoAt(day, '07:02:00');
  const base = {day, feedback: null, createdAt, eventIds: [], runId: 1};
  const evidence = (from, to, segmentId, offsetMs) => [
    {start: isoAt(day, from), end: isoAt(day, to), segmentId, offsetMs},
  ];
  return [
    {
      ...base,
      id: `c-${day}-01`,
      template: 'day',
      title: '上午写文档，下午卡在一个 bug',
      html:
        '<h4>上午写文档，下午卡在一个 bug</h4><ol class="tl">' +
        '<li><time>09:40</time><span><b>开始录音</b>，上午安静，写了两个小时文档</span></li>' +
        '<li><time>14:02</time><span>和同事过接口文档，答应周三前给</span></li>' +
        '<li><time>16:10</time><span>改 bug 40 分钟，一个人说了三次“算了”</span></li></ol>',
      evidence: evidence('09:40:00', '09:40:23', 'seg-01', 0),
    },
    {
      ...base,
      id: `c-${day}-02`,
      template: 'pattern',
      title: '连续三天 16 点后效率下降',
      html:
        '<h4>连续三天 16 点后效率下降</h4><div class="bars">' +
        '<span style="height:80%"></span><span style="height:72%"></span><span style="height:85%"></span>' +
        '<span style="height:66%"></span><span class="hot" style="height:22%"></span>' +
        '<span class="hot" style="height:28%"></span></div><small>12-23 到 12-29，16 到 18 点的产出</small>',
      evidence: evidence('16:10:00', '16:50:00', 'seg-02', 0),
    },
    {
      ...base,
      id: `c-${day}-03`,
      template: 'question',
      title: '这个 bug，明天要不要找人一起看？',
      html:
        '<p class="q">这个 bug，明天要不要找人一起看？</p><p class="ctx">卡了 40 分钟，自己说了三次“算了”。不给结论，给个问题。</p>' +
        '<div class="chips"><span>想了想，是</span><span>不是</span><span>先放着</span></div>',
      evidence: evidence('16:50:00', '16:50:20', 'seg-03', 2000),
    },
    {
      ...base,
      id: `c-${day}-04`,
      template: 'event',
      title: '和同事过接口文档',
      html:
        '<h4>和同事过接口文档</h4><blockquote>“文档我周三前给你，领星那边轮询你来对。”</blockquote>' +
        '<p class="ctx">对方问了分页参数，你答 pageNo 从 1 开始。</p>',
      evidence: evidence('14:02:00', '14:02:48', 'seg-04', 0),
    },
    {
      ...base,
      id: `c-${day}-05`,
      template: 'quote',
      title: '算了，明天再说。',
      html: '<blockquote class="big">“算了，明天再说。”</blockquote><p class="ctx">一个人改 bug 的时候</p>',
      evidence: evidence('16:50:00', '16:50:12', 'seg-05', 0),
    },
    {
      ...base,
      id: `c-${day}-06`,
      template: 'suggestion',
      title: '周三的文档，现在定个开始时间？',
      html: '<h4>周三的文档，现在定个开始时间？</h4><p>口头答应了，还没进日历。</p><button class="mini">加到日历</button>',
      evidence: evidence('14:03:00', '14:03:11', 'seg-04', 60000),
    },
  ];
}

/** 2 s of 16 kHz mono PCM16 silence with a correct RIFF header (64044 bytes). */
function buildWav() {
  const samples = 16_000 * 2;
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16_000, 24);
  buffer.writeUInt32LE(32_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples; i += 1) {
    // A quiet 440 Hz tone so a real device has something audible to play.
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / 16_000) * 2000), 44 + i * 2);
  }
  return buffer;
}

const wav = buildWav();

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);

    if (req.method === 'POST' && url.pathname === '/v1/pair') {
      let code = '';
      try {
        code = String(JSON.parse(body.toString('utf8')).code ?? '');
      } catch {
        code = '';
      }
      const fresh = Date.now() - pairCodeIssuedAtMs <= PAIR_CODE_TTL_MS;
      if (code === pairCode && fresh) {
        issuePairCode(); // one-shot: a used code is gone
        console.log(JSON.stringify({result: 'PAIR 200', hint: 'new code issued for the next pair'}));
        send(res, 200, {token, serverVersion: '0.1.3-mock'});
        return;
      }
      console.log(JSON.stringify({result: 'PAIR 401', code_length: code.length, fresh}));
      send(res, 401, {error: 'invalid or expired pairing code'});
      return;
    }

    // Test helper: hand out a fresh pairing code without touching the pair endpoint.
    if (req.method === 'POST' && url.pathname === '/_xpin/new-code') {
      send(res, 200, {code: issuePairCode()});
      return;
    }

    // Test helper: mark a day as deleted on the computer, the way the computer's UI does.
    if (req.method === 'POST' && url.pathname === '/_xpin/day-deleted') {
      let payload = {};
      try {
        payload = JSON.parse(body.toString('utf8') || '{}');
      } catch {
        payload = {};
      }
      const day = String(payload.day ?? url.searchParams.get('day') ?? '');
      const raw = payload.deletedAt ?? url.searchParams.get('deletedAt');
      const deletedAt = raw === null || raw === undefined || raw === '' ? null : Number(raw);
      if (!day) {
        send(res, 400, {error: 'day is required'});
        return;
      }
      if (deletedAt === null) deletedAtByDay.delete(day);
      else deletedAtByDay.set(day, deletedAt);
      console.log(JSON.stringify({result: 'DAY DELETED', day, deletedAt}));
      send(res, 200, {ok: true, day, deletedAt});
      return;
    }

    if (req.method === 'GET' && url.pathname === '/v1/status') {
      if (!authorized(req)) {
        console.log(JSON.stringify({result: 'STATUS 401'}));
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const day = url.searchParams.get('day') ?? '';
      // A deleted day has no rows left on the computer: DELETE /v1/days drops them, and the
      // tombstone is all that remains (docs/dev/retention.md).
      const deleted = deletedAtByDay.has(day);
      const segmentIds = deleted
        ? []
        : [...segmentsByDay.entries()]
            .filter(([, segmentDay]) => segmentDay === day)
            .map(([id]) => id)
            .sort();
      const deletedAt = deletedAtByDay.get(day) ?? null;
      console.log(
        JSON.stringify({result: 'STATUS 200', day, received: segmentIds.length, deletedAt}),
      );
      send(res, 200, {
        day,
        received: segmentIds.length,
        transcribed: 0,
        segmentIds,
        deletedAt,
      });
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/v1/inbox/')) {
      if (!authorized(req)) {
        console.log(JSON.stringify({result: 'INBOX 401'}));
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const day = decodeURIComponent(url.pathname.slice('/v1/inbox/'.length));
      const cards = buildCards(day);
      console.log(JSON.stringify({result: 'INBOX 200', day, cards: cards.length}));
      send(res, 200, {day, cards});
      return;
    }

    if (req.method === 'POST' && /^\/v1\/inbox\/[^/]+\/generate$/.test(url.pathname)) {
      if (!authorized(req)) {
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const day = decodeURIComponent(url.pathname.split('/')[3] ?? '');
      const cards = buildCards(day);
      if (generateSync) {
        console.log(JSON.stringify({result: 'GENERATE 200 sync', day, cards: cards.length}));
        send(res, 200, {day, cards, events: 4, dropped: [], degraded: [], degradedReasons: []});
        return;
      }
      const runId = nextRunId++;
      runs.set(runId, {day, startedAtMs: Date.now(), cards});
      console.log(JSON.stringify({result: 'GENERATE 202 async', day, runId, readyInMs: RUN_MS}));
      send(res, 202, {runId, day, status: 'running'});
      return;
    }

    if (req.method === 'GET' && /^\/v1\/runs\/[^/]+$/.test(url.pathname)) {
      const runId = Number(url.pathname.split('/')[3]);
      const run = runs.get(runId);
      if (run === undefined) {
        send(res, 404, {error: 'unknown_run'});
        return;
      }
      const done = Date.now() - run.startedAtMs >= RUN_MS;
      console.log(JSON.stringify({result: 'RUN 200', runId, status: done ? 'ok' : 'running'}));
      send(
        res,
        200,
        done
          ? {runId, status: 'ok', stage: 'done', cards: run.cards}
          : {runId, status: 'running', stage: '电脑端正在读这一天的转写'},
      );
      return;
    }

    if (req.method === 'POST' && /^\/v1\/cards\/[^/]+\/feedback$/.test(url.pathname)) {
      if (!authorized(req)) {
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const cardId = decodeURIComponent(url.pathname.split('/')[3] ?? '');
      let feedback = null;
      try {
        feedback = JSON.parse(body.toString('utf8')).feedback ?? null;
      } catch {
        feedback = null;
      }
      // The real computer (v0.1.4 and v0.1.6 alike) answers 400 to `{feedback: null}`; clearing
      // goes through DELETE. Keeping the mock strict is what makes the smoke catch a phone that
      // still tries to undo over POST.
      const allowed = ['useful', 'not_useful', 'dont_show_again'];
      if (!allowed.includes(feedback)) {
        console.log(JSON.stringify({result: 'FEEDBACK 400', cardId, feedback, method: 'POST'}));
        send(res, 400, {error: 'invalid_feedback', detail: 'feedback must be useful|not_useful|dont_show_again'});
        return;
      }
      feedbackLog.push({cardId, feedback, method: 'POST', at: Date.now()});
      console.log(JSON.stringify({result: 'FEEDBACK 200', cardId, feedback, method: 'POST'}));
      send(res, 200, {card: {id: cardId, feedback}});
      return;
    }

    // Undo: the v0.1.6 computer clears feedback with DELETE. `/__feedback` records the method so
    // the smoke can tell a real clear apart from a null POST.
    if (req.method === 'DELETE' && /^\/v1\/cards\/[^/]+\/feedback$/.test(url.pathname)) {
      if (!authorized(req)) {
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const cardId = decodeURIComponent(url.pathname.split('/')[3] ?? '');
      feedbackLog.push({cardId, feedback: null, method: 'DELETE', at: Date.now()});
      console.log(JSON.stringify({result: 'FEEDBACK 200', cardId, feedback: null, method: 'DELETE'}));
      send(res, 200, {card: {id: cardId, feedback: null}});
      return;
    }

    if (req.method === 'GET' && url.pathname === '/__feedback') {
      send(res, 200, {feedback: feedbackLog});
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/v1/audio/')) {
      if (!authorized(req)) {
        console.log(JSON.stringify({result: 'AUDIO 401'}));
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const segmentId = decodeURIComponent(url.pathname.slice('/v1/audio/'.length));
      const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
      if (range === null) {
        console.log(JSON.stringify({result: 'AUDIO 200', segmentId, bytes: wav.length}));
        res.writeHead(200, {
          'content-type': 'audio/wav',
          'accept-ranges': 'bytes',
          'content-length': wav.length,
        });
        res.end(wav);
        return;
      }
      const start = Number(range[1]);
      const end = Math.min(range[2] === '' ? wav.length - 1 : Number(range[2]), wav.length - 1);
      if (start > end || start >= wav.length) {
        res.writeHead(416, {'content-range': `bytes */${wav.length}`});
        res.end();
        return;
      }
      const slice = wav.subarray(start, end + 1);
      console.log(JSON.stringify({result: 'AUDIO 206', segmentId, start, end, bytes: slice.length}));
      res.writeHead(206, {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        'content-length': slice.length,
        'content-range': `bytes ${start}-${end}/${wav.length}`,
      });
      res.end(slice);
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/themes/')) {
      const rel = decodeURIComponent(url.pathname.slice('/themes/'.length));
      const target = normalize(join(designThemesDir, rel));
      if (!target.startsWith(`${designThemesDir}${'/'}`)) {
        send(res, 404, {error: 'not_found'});
        return;
      }
      try {
        const payload = readFileSync(target);
        const type = target.endsWith('.webp')
          ? 'image/webp'
          : target.endsWith('.json')
            ? 'application/json; charset=utf-8'
            : 'application/octet-stream';
        console.log(JSON.stringify({result: 'THEME 200', file: rel, bytes: payload.length}));
        res.writeHead(200, {'content-type': type, 'content-length': payload.length});
        res.end(payload);
      } catch {
        console.log(JSON.stringify({result: 'THEME 404', file: rel}));
        send(res, 404, {error: 'not_found'});
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/v1/health') {
      if (!authorized(req)) {
        console.log(JSON.stringify({result: 'HEALTH 401'}));
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      let event = null;
      try {
        event = JSON.parse(body.toString('utf8'));
      } catch {
        event = null;
      }
      if (!event || typeof event !== 'object') {
        console.log(JSON.stringify({result: 'HEALTH 400'}));
        send(res, 400, {error: 'body must be the health event json'});
        return;
      }
      healthEvents.push(event);
      console.log(JSON.stringify({result: 'HEALTH 200', type: event.type, ok: event.ok}));
      send(res, 200, {ok: true, stored: healthEvents.length});
      return;
    }

    if (req.method === 'GET' && url.pathname === '/__health') {
      send(res, 200, {count: healthEvents.length, events: healthEvents});
      return;
    }

    const prefix = '/v1/segments/';
    if (req.method === 'PUT' && url.pathname.startsWith(prefix)) {
      const segmentId = decodeURIComponent(url.pathname.slice(prefix.length));
      if (!authorized(req)) {
        console.log(JSON.stringify({result: 'PUT 401', segmentId, bytes: body.length}));
        send(res, 401, {error: 'unauthorized'});
        return;
      }
      const startedAt = req.headers['x-xpin-started-at'];
      const day = typeof startedAt === 'string' ? startedAt.slice(0, 10) : '';
      const droppedAt = deletedAtByDay.get(day);
      const startedAtMs = typeof startedAt === 'string' ? Date.parse(startedAt) : NaN;
      if (droppedAt !== undefined && Number.isFinite(startedAtMs) && startedAtMs <= droppedAt) {
        // Recorded before the day was deleted: nothing is stored and the phone is told it was a
        // drop, not a delivery (server.ts, issue #27 O1).
        console.log(JSON.stringify({result: 'PUT 204 dropped', segmentId, day}));
        res.writeHead(204, {'x-xpin-dropped': 'day-deleted'});
        res.end();
        return;
      }
      writeFileSync(join(outDir, `${segmentId}.wav`), body);
      segmentsByDay.set(segmentId, day);
      const headers = {};
      for (const name of loggedHeaders) {
        const value = req.headers[name];
        if (value !== undefined) headers[name] = redact(name, value);
      }
      console.log(JSON.stringify({result: 'PUT 200', segmentId, bytes: body.length, headers}));
      send(res, 200, {ok: true, segmentId, bytes: body.length});
      return;
    }

    console.log(`unexpected ${req.method} ${req.url ?? url.pathname}`);
    send(res, 404, {error: 'not found'});
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`xpin mock server listening on ${port} -> ${outDir}`);
  console.log(`pair_code=${pairCode} strict=${permissive ? 'no' : 'yes'}`);
});
