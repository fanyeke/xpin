import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer, type ServerAuth } from '../src/server.ts';
import { makeWav } from './helpers.ts';

const NOW = new Date(2026, 11, 29, 12, 0, 0);
const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const DAY = localDay(RECORDED_AT);

let dataDir: string;
let db: XpinDb;
let pairing: PairingService;
let server: HttpServer;

function auth(over: Partial<ServerAuth> = {}): ServerAuth {
  return { token: pairing.token(), skip: false, lan: false, ...over };
}

async function boot(over: Partial<ServerAuth> = {}): Promise<void> {
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: auth(over),
    transcode: async ({ dest }) => {
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, makeWav({ seconds: 2 }));
      return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
    },
    now: () => NOW,
  });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-health-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  await boot();
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const selfcheck = {
  ts: RECORDED_AT.getTime(),
  deviceId: 'pixel8',
  type: 'selfcheck',
  ok: false,
  checks: { microphone: true, upload: false },
};

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${server.url}/v1/health`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const TOKEN = (): Record<string, string> => ({ authorization: `Bearer ${pairing.token()}` });

describe('POST /v1/health over HTTP (docs/dev/health.md)', () => {
  it('needs the phone token, like /v1/status', async () => {
    const withoutToken = await post(selfcheck);
    expect(withoutToken.status).toBe(401);
    expect(await withoutToken.json()).toEqual({ error: 'unauthorized' });
    expect(db.listHealthEvents()).toEqual([]);

    const accepted = await post(selfcheck, TOKEN());
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ ok: true, stored: 1 });
    expect(db.listHealthEvents()).toHaveLength(1);
  });

  it('stores a selfcheck event on the local day of its timestamp and writes no gap', async () => {
    const response = await post(selfcheck, TOKEN());
    expect(response.status).toBe(200);

    const stored = db.listHealthEvents();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      ts: RECORDED_AT.getTime(),
      day: DAY,
      deviceId: 'pixel8',
      type: 'selfcheck',
      ok: false,
      checks: { microphone: true, upload: false },
    });
    expect(stored[0]!.gap).toBeUndefined();
    expect(db.listDayGaps(DAY)).toEqual([]);
  });

  it('turns the gap of a killed or gap event into a gaps row', async () => {
    const gap = { startedAtMs: RECORDED_AT.getTime() - 600_000, endedAtMs: RECORDED_AT.getTime(), reason: 'app-killed' };
    expect((await post({ ...selfcheck, type: 'killed', ok: true, gap }, TOKEN())).status).toBe(200);
    expect(db.listDayGaps(DAY)).toEqual([
      {
        start: new Date(gap.startedAtMs).toISOString(),
        end: new Date(gap.endedAtMs).toISOString(),
        reason: 'app-killed',
      },
    ]);

    // A boot hole is the other event type that explains a stretch of silence.
    const bootGap = {
      startedAtMs: RECORDED_AT.getTime() - 300_000,
      endedAtMs: RECORDED_AT.getTime() - 240_000,
      reason: 'booted',
    };
    expect((await post({ ...selfcheck, ts: RECORDED_AT.getTime() + 5000, type: 'gap', ok: true, gap: bootGap }, TOKEN())).status).toBe(200);
    expect(db.listDayGaps(DAY).map((row) => row.reason)).toEqual(['app-killed', 'booted']);
    expect(db.listHealthEvents().map((event) => event.type)).toEqual(['gap', 'killed']);
  });

  it('keeps a gap payload on a selfcheck event without inventing a gap row', async () => {
    const gap = { startedAtMs: RECORDED_AT.getTime() - 600_000, endedAtMs: RECORDED_AT.getTime(), reason: 'call' };
    expect((await post({ ...selfcheck, type: 'selfcheck', gap }, TOKEN())).status).toBe(200);

    expect(db.listHealthEvents()[0]?.gap).toEqual(gap);
    expect(db.listDayGaps(DAY)).toEqual([]);
  });

  it('accepts a null gap as "no gap" for a killed event', async () => {
    expect((await post({ ...selfcheck, type: 'killed', gap: null }, TOKEN())).status).toBe(200);
    expect(db.listHealthEvents()[0]?.gap).toBeUndefined();
    expect(db.listDayGaps(DAY)).toEqual([]);
  });

  it('rejects a malformed body with 400 and stores nothing', async () => {
    const notJson = await post('{not json', TOKEN());
    expect(notJson.status).toBe(400);

    const missing = await post({ ...selfcheck, ok: 'yes' }, TOKEN());
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: 'invalid_body' });

    expect(db.listHealthEvents()).toEqual([]);
    expect(db.listDayGaps(DAY)).toEqual([]);
  });

  it.each([
    ['the body is not an object', [1, 2]],
    ['ts is missing', { ts: undefined, deviceId: 'pixel8', type: 'selfcheck', ok: true, checks: {} }],
    ['ts is a float', { ...selfcheck, ts: 1.5 }],
    ['ts is a string', { ...selfcheck, ts: `${RECORDED_AT.getTime()}` }],
    ['deviceId is empty', { ...selfcheck, deviceId: '   ' }],
    ['deviceId is not a string', { ...selfcheck, deviceId: 8 }],
    ['type is outside the enum', { ...selfcheck, type: 'sync' }],
    ['ok is not a boolean', { ...selfcheck, ok: 'yes' }],
    ['checks is missing', { ...selfcheck, checks: undefined }],
    ['checks is an array', { ...selfcheck, checks: ['microphone'] }],
    ['checks holds a non boolean', { ...selfcheck, checks: { microphone: 'ok' } }],
    ['checks holds an empty name', { ...selfcheck, checks: { '': true } }],
    ['gap is not an object', { ...selfcheck, gap: 'app-killed' }],
    ['gap startedAtMs is not an integer', { ...selfcheck, gap: { startedAtMs: 1.5, endedAtMs: 2, reason: 'x' } }],
    ['gap ends before it starts', { ...selfcheck, gap: { startedAtMs: 10, endedAtMs: 5, reason: 'x' } }],
    ['gap reason is empty', { ...selfcheck, gap: { startedAtMs: 1, endedAtMs: 2, reason: '  ' } }],
  ])('answers 400 when %s', async (_label, body) => {
    const response = await post(body, TOKEN());
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_body' });
    expect(db.listHealthEvents()).toEqual([]);
    expect(db.listDayGaps(DAY)).toEqual([]);
  });

  it('keeps the newest 50 events for the admin page, newest first', async () => {
    for (let i = 0; i < 55; i += 1) {
      const response = await post({ ...selfcheck, ts: RECORDED_AT.getTime() + i * 1000, ok: i % 2 === 0 }, TOKEN());
      expect(response.status).toBe(200);
    }

    const recent = db.listHealthEvents(50);
    expect(recent).toHaveLength(50);
    expect(recent[0]!.ts).toBe(RECORDED_AT.getTime() + 54_000);
    expect(recent.at(-1)!.ts).toBe(RECORDED_AT.getTime() + 5000);
    expect(db.listHealthEvents(100)).toHaveLength(55);
  });

  it('lists the recent health events on the admin page, with the failing checks named', async () => {
    await post(selfcheck, TOKEN());

    const html = await fetch(`${server.url}/admin`).then((r) => r.text());

    expect(html).toContain('data-health="1"');
    expect(html).toContain('最近健康事件');
    expect(html).toContain(`data-health-ts="${RECORDED_AT.getTime()}"`);
    expect(html).toContain('data-health-type="selfcheck"');
    expect(html).toContain('data-health-ok="false"');
    expect(html).toContain('data-health-failing="upload"');
    expect(html).toContain('2026-12-29 10:00:00');
  });

  it('says plainly that no health event arrived yet', async () => {
    const html = await fetch(`${server.url}/admin`).then((r) => r.text());
    expect(html).toContain('data-health="1"');
    expect(html).toContain('还没有收到健康事件');
  });

  it('deletes the health events of a day together with the day', async () => {
    await post(selfcheck, TOKEN());
    expect(db.listHealthEvents()).toHaveLength(1);

    const deleted = db.deleteDay(DAY);
    expect(deleted.health_events).toBe(1);
    expect(db.listHealthEvents()).toEqual([]);
  });
});
