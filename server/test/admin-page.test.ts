import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { createRetention, type RetentionService } from '../src/retention.ts';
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
let retention: RetentionService;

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
  const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  const log = createLogger({ dir: join(dataDir, 'logs'), now: () => NOW });
  retention = createRetention({
    dataDir,
    db,
    log,
    audioDays: 30,
    transcriptDays: 365,
    runAt: '03:30',
    now: () => NOW,
  });
  server = await startServer({
    dataDir,
    db,
    log,
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    retention,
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

/** Submits one of the page's forms the way a browser would; redirects are observed, not followed. */
function postForm(path: string, body: string): Promise<Response> {
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'manual',
  });
}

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

describe('admin page retention controls (docs/04 §8.4, §9.3)', () => {
  it('shows the retention windows, the run time, the preview and both clean buttons', async () => {
    db.insertSegment(segment({ id: 'seg-a', state: 'transcribed' }));

    const html = await fetch(`${server.url}/admin`).then((r) => r.text());

    expect(html).toContain('data-retention="1"');
    expect(html).toContain('原音保留 <strong>30</strong> 天');
    expect(html).toContain('转写与卡片保留 <strong>365</strong> 天');
    expect(html).toContain('<strong>03:30</strong>');
    expect(html).toContain('data-preview-purge="0"');
    expect(html).toContain('data-preview-delete="0"');
    expect(html).toContain('action="/admin/retention/run"');
    expect(html).toContain('立即清理');
    expect(html).toContain('href="/admin/retention/preview"');
    expect(html).toContain('预览清理');
  });

  it('names the days the next clean would touch', async () => {
    db.insertSegment(segment({ id: 'seg-a', day: '2026-11-20', path: 'audio/2026-11-20/seg-a.wav' }));
    db.insertSegment(segment({ id: 'seg-b', day: '2025-12-01', path: 'audio/2025-12-01/seg-b.wav' }));
    db.insertSegment(segment({ id: 'seg-c', day: '2026-10-01', path: 'audio/2026-10-01/seg-c.wav' }));
    db.setDayStarred('2026-10-01', true);

    const html = await fetch(`${server.url}/admin`).then((r) => r.text());

    expect(html).toContain('data-preview-purge="1"');
    expect(html).toContain('data-preview-delete="1"');
    expect(html).toContain('data-preview-starred="1"');
    expect(html).toContain('2026-11-20');
    expect(html).toContain('2025-12-01');
  });

  it('gives each day a star toggle, a purged column, a feedback count and a delete form that asks for the date', async () => {
    db.insertSegment(segment({ id: 'seg-a', state: 'purged' }));

    const html = await fetch(`${server.url}/admin`).then((r) => r.text());

    expect(html).toContain('data-purged="1"');
    expect(html).toContain('data-feedback="0"');
    expect(html).toContain('data-starred="false"');
    expect(html).toContain('action="/admin/days/2026-12-29/star"');
    expect(html).toContain('name="starred" value="1"');
    expect(html).toContain('action="/admin/days/2026-12-29/delete"');
    expect(html).toContain('name="confirmDay"');
    expect(html).toContain('placeholder="输入 2026-12-29"');
  });

  it('makes a starred day unstar itself instead of offering a force delete', async () => {
    db.insertSegment(segment({ id: 'seg-a' }));
    db.setDayStarred(DAY, true);

    const html = await fetch(`${server.url}/admin`).then((r) => r.text());

    expect(html).toContain('data-starred="true"');
    expect(html).toContain('name="starred" value="0"');
    expect(html).toContain('取消标星');
    expect(html).not.toContain('action="/admin/days/2026-12-29/delete"');
  });

  it('stars and unstars a day from the page and goes back to the table', async () => {
    db.insertSegment(segment({ id: 'seg-a' }));

    const star = await postForm('/admin/days/2026-12-29/star', 'starred=1');
    expect(star.status).toBe(303);
    expect(star.headers.get('location')).toBe('/admin');
    expect(db.isDayStarred(DAY)).toBe(true);

    const unstar = await postForm('/admin/days/2026-12-29/star', 'starred=0');
    expect(unstar.status).toBe(303);
    expect(db.isDayStarred(DAY)).toBe(false);

    const log = readFileSync(join(dataDir, 'logs', `${DAY}.log`), 'utf8');
    expect(log).toContain('"event":"day.starred"');
    expect(log).toContain('"event":"day.unstarred"');
  });

  it('refuses to star a day it holds nothing for', async () => {
    const response = await postForm('/admin/days/2026-01-01/star', 'starred=1');
    expect(response.status).toBe(404);
    expect(db.isDayStarred('2026-01-01')).toBe(false);
  });

  it('deletes a day only when the typed date matches, and then returns to the table', async () => {
    db.insertSegment(segment({ id: 'seg-a' }));
    mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
    writeFileSync(join(dataDir, 'audio', DAY, 'seg-a.wav'), makeWav({ seconds: 1 }));

    const wrong = await postForm('/admin/days/2026-12-29/delete', 'confirmDay=2026-12-28');
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toBe('confirm_mismatch');
    expect(db.listDaySegments(DAY)).toHaveLength(1);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(true);

    const right = await postForm('/admin/days/2026-12-29/delete', 'confirmDay=2026-12-29');
    expect(right.status).toBe(303);
    expect(right.headers.get('location')).toBe('/admin');
    expect(db.listDaySegments(DAY)).toEqual([]);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(false);
    expect(readFileSync(join(dataDir, 'logs', `${DAY}.log`), 'utf8')).toContain('"event":"day.deleted"');
  });

  it('refuses to delete a starred day from the page until it is unstarred', async () => {
    db.insertSegment(segment({ id: 'seg-a' }));
    db.setDayStarred(DAY, true);

    const response = await postForm('/admin/days/2026-12-29/delete', 'confirmDay=2026-12-29');
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe('day_starred');
    expect(db.listDaySegments(DAY)).toHaveLength(1);
  });

  it('shows no retention controls at all when the server has no retention service', async () => {
    await server.close();
    const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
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
    db.insertSegment(segment({ id: 'seg-a' }));

    const html = await fetch(`${server.url}/admin`).then((r) => r.text());

    expect(html).not.toContain('data-retention=');
    expect(html).not.toContain('action="/admin/retention/run"');
    expect(html).toContain('data-day="2026-12-29"');
    expect(retention.policy.audioDays).toBe(30);
  });
});
