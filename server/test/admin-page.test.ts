import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import { dayAudioBytes } from '../src/storage.ts';
import type { SegmentRecord } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(AT);

let dataDir: string;
let db: XpinDb;
let server: HttpServer;

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'pixel8-20261229-0007',
    day: DAY,
    startedAt: AT.toISOString(),
    durationMs: 60_000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'vad',
    deviceId: 'pixel8',
    sourceName: 'seg.wav',
    state: 'transcribed',
    path: `audio/${DAY}/pixel8-20261229-0007.wav`,
    ...over,
  };
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-admin-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  const pairing = createPairing({ configPath: join(dataDir, 'config.json') });
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: async () => {
      throw new Error('the admin page never transcodes');
    },
    now: () => NOW,
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('storage accounting (docs/04 §8.4)', () => {
  it('sums the bytes of one day of audio and reports 0 for a day with none', () => {
    const dir = join(dataDir, 'audio', '2026-12-29');
    mkdirSync(join(dir, 'nested'), { recursive: true });
    writeFileSync(join(dir, 'a.wav'), Buffer.alloc(1_000));
    writeFileSync(join(dir, 'nested', 'b.wav'), Buffer.alloc(500));

    expect(dayAudioBytes(dataDir, '2026-12-29')).toBe(1_500);
    expect(dayAudioBytes(dataDir, '2026-01-01')).toBe(0);
  });
});

describe('admin page (docs/04 §8.5 基础)', () => {
  it('lists each day with received, transcribed and failed counts, cards and disk usage', async () => {
    db.insertSegment(segment({ id: 'seg-a', state: 'transcribed' }));
    db.insertSegment(segment({ id: 'seg-b', state: 'transcribed' }));
    db.insertSegment(segment({ id: 'seg-c', state: 'failed' }));
    db.insertSegment(segment({ id: 'seg-d', state: 'received' }));
    db.saveReview({
      day: DAY,
      generatedAt: NOW.toISOString(),
      model: 'deepseek',
      tokens: 12_000,
      cards: [{ id: 'c1' }, { id: 'c2' }],
    });
    mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
    const wav = makeWav({ seconds: 2 });
    writeFileSync(join(dataDir, 'audio', DAY, 'seg-a.wav'), wav);

    const response = await fetch(`${server.url}/admin`);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html; charset=utf-8');
    expect(html).toContain('data-day="2026-12-29"');
    expect(html).toContain('data-received="4"');
    expect(html).toContain('data-transcribed="2"');
    expect(html).toContain('data-failed="1"');
    expect(html).toContain('data-cards="2"');
    expect(html).toContain(`data-bytes="${wav.length}"`);
    expect(html).toContain('href="/?day=2026-12-29"');
  });

  it('says so plainly when there is no audio yet', async () => {
    const html = await fetch(`${server.url}/admin`).then((r) => r.text());
    expect(html).toContain('还没有收到音频');
    expect(html).not.toContain('data-day=');
  });

  it('counts no cards for a day without a review and refuses to guess at an unreadable one', async () => {
    db.insertSegment(segment({ id: 'seg-a' }));
    let html = await fetch(`${server.url}/admin`).then((r) => r.text());
    expect(html).toContain('data-cards="0"');

    // A review whose cards are not an array is unreadable: report unknown, never zero.
    db.saveReview({ day: DAY, generatedAt: NOW.toISOString(), model: 'deepseek', tokens: 0, cards: 'not json' });
    html = await fetch(`${server.url}/admin`).then((r) => r.text());
    expect(html).toContain('data-cards="unknown"');
  });

  it('links to the ASR quality dashboard for the day', async () => {
    db.insertSegment(segment({ id: 'seg-a' }));
    const html = await fetch(`${server.url}/admin`).then((r) => r.text());
    expect(html).toContain('href="/admin/asr?day=2026-12-29"');
  });
});
