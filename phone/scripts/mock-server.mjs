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
// Any request without `Authorization: Bearer <token>` is answered 401 and logged, so the smoke
// script can prove the phone does not upload while unpaired.
//
// Environment:
//   XPIN_MOCK_PORT (8790), XPIN_MOCK_DIR (/tmp/xpin-mock)
//   XPIN_MOCK_TOKEN       token handed out by /v1/pair (default: generated at startup)
//   XPIN_MOCK_PAIR_CODE   initial pairing code (default: random 6 digits)
//   XPIN_MOCK_PERMISSIVE  set to 1 to accept any bearer token (v0.1.1 smoke.sh behaviour)
import {createServer} from 'node:http';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';

const port = Number(process.env.XPIN_MOCK_PORT ?? 8790);
const outDir = process.env.XPIN_MOCK_DIR ?? '/tmp/xpin-mock';
const permissive = process.env.XPIN_MOCK_PERMISSIVE === '1';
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
      const segmentIds = [...segmentsByDay.entries()]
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
      writeFileSync(join(outDir, `${segmentId}.wav`), body);
      const startedAt = req.headers['x-xpin-started-at'];
      const day = typeof startedAt === 'string' ? startedAt.slice(0, 10) : '';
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
