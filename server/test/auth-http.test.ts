import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer, type ServerAuth } from '../src/server.ts';
import { makeWav, writeStoredWav } from './helpers.ts';

const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(RECORDED_AT);
const PACKAGE_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
  .version;

let dataDir: string;
let db: XpinDb;
let server: HttpServer;
let pairing: PairingService;

function auth(over: Partial<ServerAuth> = {}): ServerAuth {
  return { token: pairing.token(), skip: false, lan: false, ...over };
}

async function boot(over: Partial<ServerAuth> = {}): Promise<void> {
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    transcode: async ({ dest }) => {
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, makeWav({ seconds: 2 }));
      return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
    },
    pairing,
    auth: auth(over),
    now: () => NOW,
  });
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-auth-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
});

afterEach(async () => {
  await server?.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function put(segmentId: string, token?: string): Promise<Response> {
  const body = makeWav({ seconds: 2 });
  return fetch(`${server.url}/v1/segments/${segmentId}`, {
    method: 'PUT',
    headers: {
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      'content-type': 'audio/wav',
      'x-xpin-device-id': 'pixel8',
      'x-xpin-started-at': RECORDED_AT.toISOString(),
      'x-xpin-format': 'wav',
      'x-xpin-trigger': 'vad',
    },
    body,
  });
}

async function pair(): Promise<{ status: number; body: { token?: string; serverVersion?: string; error?: string } }> {
  const page = await fetch(`${server.url}/pair`).then((r) => r.text());
  const code = /data-code="([0-9]{6})"/.exec(page)?.[1];
  expect(code, 'the pairing page shows a six digit code').toBeDefined();
  const response = await fetch(`${server.url}/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return { status: response.status, body: (await response.json()) as { token?: string } };
}

describe('pairing over HTTP (docs/04 §5.2, §5.6, §8.5)', () => {
  it('shows the six digit code and the server address on GET /pair', async () => {
    await boot();
    const response = await fetch(`${server.url}/pair`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html; charset=utf-8');
    expect(html).toContain(`data-code="${pairing.code()}"`);
    expect(html).toContain(server.url);
    expect(html).toContain('5 分钟');
  });

  it('trades the code for the server token at POST /v1/pair', async () => {
    await boot();
    const { status, body } = await pair();

    expect(status).toBe(200);
    expect(body).toEqual({ token: pairing.token(), serverVersion: PACKAGE_VERSION });

    const status200 = await fetch(`${server.url}/v1/status?day=${DAY}`, {
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(status200.status).toBe(200);
  });

  it('answers 401 for a wrong code and for a code that was already used', async () => {
    await boot();
    const page = await fetch(`${server.url}/pair`).then((r) => r.text());
    const code = /data-code="([0-9]{6})"/.exec(page)![1]!;
    const post = (candidate: string): Promise<Response> =>
      fetch(`${server.url}/v1/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: candidate }),
      });

    const wrong = await post(code === '000000' ? '000001' : '000000');
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: 'invalid_pairing_code' });

    expect((await post(code)).status).toBe(200);
    const replay = await post(code);
    expect(replay.status).toBe(401);
    expect(await replay.json()).toEqual({ error: 'invalid_pairing_code' });
  });

  it('refuses a body without a code instead of treating it as a wrong guess', async () => {
    await boot();
    const response = await fetch(`${server.url}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_body' });
  });
});

describe('bearer token on the phone endpoints (docs/04 §4.2, §8.5)', () => {
  it('refuses an upload without a token and stores nothing', async () => {
    await boot();
    const response = await put('pixel8-20261229-0007');

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(db.getSegment('pixel8-20261229-0007')).toBeUndefined();
  });

  it('refuses an upload with the wrong token', async () => {
    await boot();
    expect((await put('pixel8-20261229-0007', 'not-the-token')).status).toBe(401);
  });

  it('accepts an upload with the paired token and counts it in /v1/status', async () => {
    await boot();
    const { body } = await pair();

    expect((await put('pixel8-20261229-0007', body.token)).status).toBe(201);
    db.updateSegmentState('pixel8-20261229-0007', 'transcribed');

    const status = await fetch(`${server.url}/v1/status?day=${DAY}`, {
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(await status.json()).toEqual({
      day: DAY,
      received: 1,
      transcribed: 1,
      segmentIds: ['pixel8-20261229-0007'],
      deletedAt: null,
    });
  });

  it('protects /v1/status and keeps /v1/inbox open on loopback, where the page fetches it', async () => {
    await boot();
    expect((await fetch(`${server.url}/v1/status?day=${DAY}`)).status).toBe(401);
    // No token needed on loopback: the inbox page's browser fetch carries none.
    const inbox = await fetch(`${server.url}/v1/inbox/${DAY}`);
    expect(inbox.status).toBe(200);
    expect(await inbox.json()).toEqual({ day: DAY, cards: [] });
    expect((await fetch(`${server.url}/v1/inbox/${DAY}/generate`, { method: 'POST' })).status).not.toBe(401);

    const headers = { authorization: `Bearer ${pairing.token()}` };
    expect((await fetch(`${server.url}/v1/status?day=${DAY}`, { headers })).status).toBe(200);
  });

  it('keeps the local page and read API open when the server is on loopback only', async () => {
    await boot({ lan: false });
    expect((await fetch(`${server.url}/`)).status).toBe(200);
    expect((await fetch(`${server.url}/v1/days`)).status).toBe(200);
    // The inbox page fetches /v1/inbox from the browser without a token; loopback must not 401 it.
    expect((await fetch(`${server.url}/v1/inbox/${DAY}`)).status).not.toBe(401);
  });

  it('needs the token for pages and reads once the server is reachable from the LAN', async () => {
    await boot({ lan: true });
    expect((await fetch(`${server.url}/`)).status).toBe(401);
    expect((await fetch(`${server.url}/v1/days`)).status).toBe(401);
    expect((await fetch(`${server.url}/v1/audio/whatever`)).status).toBe(401);
    expect((await fetch(`${server.url}/v1/inbox/${DAY}`)).status).toBe(401);
    // The inbox routes follow the default rule: open on loopback, token on the LAN.
    expect((await fetch(`${server.url}/v1/inbox/${DAY}`)).status).toBe(401);

    const headers = { authorization: `Bearer ${pairing.token()}` };
    const page = await fetch(`${server.url}/`, { headers });
    expect(page.status).toBe(200);

    // Pairing stays reachable without a token so a phone can join: it answers the page, not a 401.
    const pair = await fetch(`${server.url}/pair`);
    expect(pair.status).toBe(200);
    expect(await pair.text()).toContain('data-code=');
  });

  it('lets XPIN_SKIP_AUTH skip the token for local tests and CI', async () => {
    await boot({ skip: true });

    expect((await put('pixel8-20261229-0007')).status).toBe(201);
    expect((await fetch(`${server.url}/v1/status?day=${DAY}`)).status).toBe(200);
  });
});

describe('GET /v1/status (docs/04 §4, §5.5)', () => {
  it('counts what the phone sent for one day', async () => {
    await boot({ skip: true });
    const stored = {
      id: 'pixel8-20261229-0007',
      day: DAY,
      startedAt: RECORDED_AT.toISOString(),
      durationMs: 2000,
      format: 'wav' as const,
      sampleRate: 16_000,
      trigger: 'vad' as const,
      deviceId: 'pixel8',
      sourceName: 'seg.wav',
      state: 'transcribed' as const,
      path: `audio/${DAY}/pixel8-20261229-0007.wav`,
    };
    db.insertSegment(stored);
    writeStoredWav(dataDir, stored.path);
    db.insertSegment({ ...stored, id: 'pixel8-20261229-0008', state: 'received', startedAt: new Date(RECORDED_AT.getTime() + 60_000).toISOString() });
    db.insertSegment({ ...stored, id: 'pixel8-20261229-0009', state: 'failed', startedAt: new Date(RECORDED_AT.getTime() + 120_000).toISOString() });

    const response = await fetch(`${server.url}/v1/status?day=${DAY}`);

    expect(await response.json()).toEqual({
      day: DAY,
      received: 3,
      transcribed: 1,
      segmentIds: ['pixel8-20261229-0007', 'pixel8-20261229-0008', 'pixel8-20261229-0009'],
      deletedAt: null,
    });
  });

  it('answers an empty day with zeros and a malformed day with 400', async () => {
    await boot({ skip: true });

    const empty = await fetch(`${server.url}/v1/status?day=2026-01-01`);
    expect(await empty.json()).toEqual({ day: '2026-01-01', received: 0, transcribed: 0, segmentIds: [], deletedAt: null });

    const bad = await fetch(`${server.url}/v1/status?day=yesterday`);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });

    expect((await fetch(`${server.url}/v1/status`)).status).toBe(400);
  });
});
