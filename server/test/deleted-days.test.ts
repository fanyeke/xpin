import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createInboxWatcher } from '../src/inbox.ts';
import type { Transcode } from '../src/ingest.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const NOW = new Date(2026, 11, 29, 12, 0, 0);
const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const DAY = localDay(RECORDED_AT);

let dataDir: string;
let db: XpinDb;
let pairing: PairingService;
let server: HttpServer;

/** Stands in for ffmpeg; the inbox race test swaps in a gated one. */
const fakeTranscode: Transcode = async ({ dest }) => {
  mkdirSync(join(dest, '..'), { recursive: true });
  writeFileSync(dest, makeWav({ seconds: 2 }));
  return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
};

async function boot(transcode: Transcode = fakeTranscode): Promise<void> {
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode,
    now: () => NOW,
  });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-deleted-days-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  mkdirSync(join(dataDir, 'inbox'), { recursive: true });
  // A day that exists: deleting it is what records the tombstone.
  mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
  writeFileSync(join(dataDir, 'audio', DAY, 'leftover.wav'), makeWav({ seconds: 1 }));
  await boot();
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function status(day = DAY): Promise<{ day: string; received: number; segmentIds: string[]; deletedAt: number | null }> {
  const response = await fetch(`${server.url}/v1/status?day=${day}`);
  expect(response.status).toBe(200);
  return (await response.json()) as { day: string; received: number; segmentIds: string[]; deletedAt: number | null };
}

function deleteDay(day = DAY): Promise<Response> {
  return fetch(`${server.url}/v1/days/${day}?confirm=1`, { method: 'DELETE' });
}

function put(id: string, startedAt: Date): Promise<Response> {
  return fetch(`${server.url}/v1/segments/${id}`, {
    method: 'PUT',
    headers: {
      'content-type': 'audio/wav',
      'x-xpin-format': 'wav',
      'x-xpin-device-id': 'pixel8',
      'x-xpin-started-at': startedAt.toISOString(),
    },
    body: makeWav({ seconds: 2 }),
  });
}

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'pixel8-20261229-0007',
    day: DAY,
    startedAt: RECORDED_AT.toISOString(),
    durationMs: 1000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'upload',
    deviceId: 'pixel8',
    sourceName: 'pixel8-20261229-0007.wav',
    state: 'transcribed',
    path: `audio/${DAY}/pixel8-20261229-0007.wav`,
    ...over,
  };
}

describe('deleted days keep a tombstone for the phone reconciler (docs/dev/retention.md)', () => {
  it('reports deletedAt: null for a day that was never deleted', async () => {
    expect(await status()).toMatchObject({ day: DAY, deletedAt: null });
  });

  it('reports deletedAt after DELETE /v1/days/{day} so the phone stops re-uploading the day', async () => {
    const response = await deleteDay();
    expect(response.status).toBe(200);

    expect(await status()).toEqual({
      day: DAY,
      received: 0,
      transcribed: 0,
      segmentIds: [],
      deletedAt: NOW.getTime(),
    });
    // The tombstone survives a restart: it lives in the database, not in memory.
    expect(db.getDeletedDay(DAY)).toBe(NOW.getTime());
    expect(db.getDeletedDay('2026-12-28')).toBeUndefined();
  });

  it('does not resurrect the day with a segment recorded before the delete', async () => {
    expect((await deleteDay()).status).toBe(200);

    const before = new Date(NOW.getTime() - 60_000);
    const response = await put('pixel8-20261229-0007', before);
    // Recorded before the delete: nothing to keep, and the phone is told "success" so it stops retrying.
    expect(response.status).toBe(204);
    // 204 alone cannot be told apart from an idempotent re-upload, so the phone would file the
    // segment as delivered and its reconciler would push it up again every ten minutes (issue #27 O1).
    expect(response.headers.get('x-xpin-dropped')).toBe('day-deleted');

    expect(db.listDaySegments(DAY)).toEqual([]);
    expect(await status()).toEqual({
      day: DAY,
      received: 0,
      transcribed: 0,
      segmentIds: [],
      deletedAt: NOW.getTime(),
    });
    expect((await fetch(`${server.url}/v1/days/${DAY}/timeline`)).status).toBe(404);
    expect(readFileSync(join(dataDir, 'logs', `${DAY}.log`), 'utf8')).toContain('"event":"upload.dropped_deleted_day"');
  });

  it('keeps an upload that was recorded after the delete and clears the tombstone', async () => {
    expect((await deleteDay()).status).toBe(200);

    const after = new Date(NOW.getTime() + 60_000);
    const response = await put('pixel8-20261229-0009', after);

    expect(response.status).toBe(201);
    expect(db.listDaySegments(DAY).map((row) => row.id)).toEqual(['pixel8-20261229-0009']);
    expect(db.getDeletedDay(DAY)).toBeUndefined();
    expect(await status()).toMatchObject({ received: 1, deletedAt: null });
  });

  it('drops an inbox file whose transcode finished after its day was deleted (H2)', async () => {
    const inboxFile = join(dataDir, 'inbox', 'talk.wav');
    writeFileSync(inboxFile, 'raw audio bytes');
    // The file's own timestamp is the recording time the watcher uses: settled before NOW, and
    // before the delete that happens while it is being transcoded.
    utimesSync(inboxFile, RECORDED_AT, RECORDED_AT);

    let release!: () => void;
    let transcoding!: () => void;
    const started = new Promise<void>((resolve) => {
      transcoding = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gatedTranscode: Transcode = async (input) => {
      transcoding();
      await gate;
      return fakeTranscode(input);
    };
    await server.close();
    await boot(gatedTranscode);

    const watcher = createInboxWatcher({
      dataDir,
      db,
      transcode: gatedTranscode,
      log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
      now: () => NOW,
      pollIntervalMs: 5,
    });
    const scanning = watcher.scanOnce();
    // On a broken build the scan can finish before the transcoder is ever called: fail loudly
    // instead of waiting on a promise that will never settle.
    await Promise.race([
      started,
      scanning.then(() => {
        throw new Error('the scan finished before the transcoder was called');
      }),
    ]);

    // The day is deleted while ffmpeg is still converting the dropped file.
    expect((await deleteDay()).status).toBe(200);
    release();
    expect(await scanning).toEqual([]);

    expect(db.listDaySegments(DAY)).toEqual([]);
    expect(db.getDeletedDay(DAY)).toBe(NOW.getTime());
    expect(readFileSync(join(dataDir, 'logs', `${DAY}.log`), 'utf8')).toContain('"event":"ingest.dropped_deleted_day"');
  });

  it('lets a new recording of a previously deleted day arrive normally', async () => {
    db.insertSegment(segment());
    expect((await deleteDay()).status).toBe(200);
    expect(db.getDeletedDay(DAY)).toBe(NOW.getTime());

    const later = new Date(NOW.getTime() + 3_600_000);
    expect((await put('pixel8-20261229-0010', later)).status).toBe(201);

    expect(db.listDaySegments(DAY).map((row) => row.id)).toEqual(['pixel8-20261229-0010']);
    expect(db.getDeletedDay(DAY)).toBeUndefined();
  });
});
