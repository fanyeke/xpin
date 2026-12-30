import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(AT);
const EVIL = 'http://evil.example';

let dataDir: string;
let db: XpinDb;
let pairing: PairingService;
let server: HttpServer;

const segment: SegmentRecord = {
  id: 'pixel8-20261229-0007',
  day: DAY,
  startedAt: AT.toISOString(),
  durationMs: 1000,
  format: 'wav',
  sampleRate: 16_000,
  trigger: 'upload',
  deviceId: 'pixel8',
  sourceName: 'pixel8-20261229-0007.wav',
  state: 'transcribed',
  path: `audio/${DAY}/pixel8-20261229-0007.wav`,
};

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-csrf-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  db.insertSegment(segment);
  mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
  writeFileSync(join(dataDir, 'audio', DAY, 'pixel8-20261229-0007.wav'), makeWav({ seconds: 1 }));
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    // Loopback with the token check off is the widest open the server gets: CSRF must still hold.
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: async () => {
      throw new Error('these cases never transcode');
    },
    now: () => NOW,
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function post(path: string, extraHeaders: Record<string, string> = {}, body = ''): Promise<Response> {
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...extraHeaders },
    body,
    redirect: 'manual',
  });
}

describe('cross-site writes are refused (H6, docs/04 §8.5)', () => {
  it('refuses a foreign Origin on the pairing endpoint with 403 cross_site_refused', async () => {
    const response = await fetch(`${server.url}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: EVIL },
      body: JSON.stringify({ code: '000000' }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'cross_site_refused' });
  });

  it('refuses a foreign Origin on DELETE /v1/days and deletes nothing', async () => {
    const response = await fetch(`${server.url}/v1/days/${DAY}?confirm=1`, {
      method: 'DELETE',
      headers: { origin: EVIL },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'cross_site_refused' });
    expect(db.listDaySegments(DAY)).toHaveLength(1);
  });

  it('refuses a foreign Origin on the admin forms', async () => {
    const response = await post(`/admin/days/${DAY}/star`, { origin: EVIL }, 'starred=1');

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'cross_site_refused' });
    expect(db.isDayStarred(DAY)).toBe(false);
  });

  it('refuses Sec-Fetch-Site: cross-site even when no Origin header is present', async () => {
    const response = await post(`/admin/days/${DAY}/star`, { 'sec-fetch-site': 'cross-site' }, 'starred=1');

    expect(response.status).toBe(403);
    expect(db.isDayStarred(DAY)).toBe(false);
  });

  it('refuses an Origin it cannot parse, such as null, instead of waving it through', async () => {
    const response = await post(`/admin/days/${DAY}/star`, { origin: 'null' }, 'starred=1');
    expect(response.status).toBe(403);
    expect(db.isDayStarred(DAY)).toBe(false);
  });

  it('lets the same-origin page through: Origin host equals the Host header', async () => {
    const response = await post(`/admin/days/${DAY}/star`, { origin: server.url }, 'starred=1');

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/admin');
    expect(db.isDayStarred(DAY)).toBe(true);
  });

  it('lets requests without an Origin through: curl and the phone send none', async () => {
    const pairingResponse = await post('/v1/pair', {}, JSON.stringify({}));
    expect(pairingResponse.status).toBe(400);

    const deleteResponse = await fetch(`${server.url}/v1/days/${DAY}?confirm=1`, { method: 'DELETE' });
    expect(deleteResponse.status).toBe(200);
  });

  it('leaves reads alone: a GET with a foreign Origin still answers', async () => {
    const response = await fetch(`${server.url}/v1/days`, { headers: { origin: EVIL } });
    expect(response.status).toBe(200);
  });
});
