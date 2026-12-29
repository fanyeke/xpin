import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay, type Logger } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { createRetention, cutoffDay, type RetentionService } from '../src/retention.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav, writeStoredWav } from './helpers.ts';

const NOW = new Date(2026, 11, 31, 12, 0, 0);
const TODAY = localDay(NOW);
const AUDIO_DAYS = 30;
const TRANSCRIPT_DAYS = 365;

/** 31 days old: past the audio window. */
const PURGE_OLD = '2026-11-30';
/** 60 days old: still inside the transcript window, so only its audio goes. */
const PURGE_OLDER = '2026-11-01';
/** Exactly 30 days old: still inside the window, so nothing is touched. */
const EDGE = '2026-12-01';
const FRESH = '2026-12-20';
const STARRED = '2026-10-15';

let dataDir: string;
let db: XpinDb;
let log: Logger;
let server: HttpServer;
let retention: RetentionService;

function segment(day: string, suffix: string, over: Partial<SegmentRecord> = {}): SegmentRecord {
  const startedAt = new Date(`${day}T02:00:00`);
  return {
    id: `pixel8-${day}-${suffix}`,
    day,
    startedAt: startedAt.toISOString(),
    durationMs: 60_000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'vad',
    deviceId: 'pixel8',
    sourceName: `${day}-${suffix}.wav`,
    state: 'transcribed',
    path: `audio/${day}/pixel8-${day}-${suffix}.wav`,
    ...over,
  };
}

function utterance(record: SegmentRecord): Utterance {
  return {
    id: `${record.id}-u0000`,
    day: record.day,
    start: record.startedAt,
    end: new Date(Date.parse(record.startedAt) + 60_000).toISOString(),
    text: '今天早上开了一小时的会',
    segmentId: record.id,
    offsetMs: 0,
    asrProvider: 'sensevoice',
  };
}

/** One day with two segments, one transcript line each and real wav bytes on disk; returns the bytes written. */
function seedDay(day: string, options: { starred?: boolean; text?: string } = {}): number {
  let bytes = 0;
  for (const suffix of ['0001', '0002']) {
    const record = segment(day, suffix);
    db.insertSegment(record);
    bytes += writeStoredWavBytes(record.path, 1);
    db.saveUtterances(record.id, [{ ...utterance(record), text: options.text ?? '今天早上开了一小时的会' }]);
  }
  if (options.starred === true) db.setDayStarred(day, true);
  return bytes;
}

function writeStoredWavBytes(relPath: string, seconds: number): number {
  const path = writeStoredWav(dataDir, relPath, seconds);
  return readFileSync(path).length;
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-retention-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  log = createLogger({ dir: join(dataDir, 'logs'), now: () => NOW });
  const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  retention = createRetention({
    dataDir,
    db,
    log,
    audioDays: AUDIO_DAYS,
    transcriptDays: TRANSCRIPT_DAYS,
    runAt: '03:30',
    now: () => NOW,
  });
  server = await startServer({
    dataDir,
    db,
    log,
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: async () => {
      throw new Error('retention never transcodes');
    },
    now: () => NOW,
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function logLines(): Record<string, unknown>[] {
  const file = join(dataDir, 'logs', `${TODAY}.log`);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('cutoff arithmetic (docs/04 §9.3)', () => {
  it('counts whole local days back from today and keeps the boundary day inside the window', () => {
    expect(cutoffDay(NOW, 30)).toBe('2026-12-01');
    expect(cutoffDay(new Date(2026, 0, 1, 23, 59, 0), 1)).toBe('2025-12-31');
    expect(cutoffDay(new Date(2026, 2, 1, 0, 0, 0), 1)).toBe('2026-02-28');
  });
});

describe('audio retention (docs/04 §9.3)', () => {
  it('drops the original audio of days past the window and keeps every transcript', async () => {
    const bytesOld = seedDay(PURGE_OLD);
    const bytesOlder = seedDay(PURGE_OLDER);
    const bytesEdge = seedDay(EDGE);
    const bytesFresh = seedDay(FRESH);
    const bytesStarred = seedDay(STARRED, { starred: true });

    const result = retention.run();

    expect(result.purgedAudio.map((plan) => plan.day)).toEqual([PURGE_OLDER, PURGE_OLD]);
    expect(result.bytesFreed).toBe(bytesOlder + bytesOld);
    expect(result.errors).toEqual([]);

    for (const day of [PURGE_OLDER, PURGE_OLD]) {
      expect(existsSync(join(dataDir, 'audio', day)), `${day} audio`).toBe(false);
      const segments = db.listDaySegments(day);
      expect(segments).toHaveLength(2);
      expect(segments.every((record) => record.state === 'purged')).toBe(true);
      // The transcript is the part worth keeping: it outlives the audio.
      expect(db.listDayUtterances(day)).toHaveLength(2);

      const timeline = await fetch(`${server.url}/v1/days/${day}/timeline`);
      expect(timeline.status).toBe(200);
      const body = (await timeline.json()) as {
        segments: { audioPurged?: boolean }[];
        utterances: unknown[];
        stats: { recordedMs: number };
      };
      expect(body.segments.every((shown) => shown.audioPurged === true)).toBe(true);
      expect(body.utterances).toHaveLength(2);
      expect(body.stats.recordedMs).toBe(120_000);
    }

    for (const day of [EDGE, FRESH, STARRED]) {
      expect(existsSync(join(dataDir, 'audio', day)), `${day} audio`).toBe(true);
      expect(db.listDaySegments(day).every((record) => record.state === 'transcribed')).toBe(true);
    }
    expect(bytesEdge + bytesFresh + bytesStarred).toBeGreaterThan(0);
  });

  it('answers 410 for the audio of a purged segment and keeps playing a segment inside the window', async () => {
    seedDay(PURGE_OLD);
    seedDay(FRESH);
    retention.run();

    const purged = db.listDaySegments(PURGE_OLD)[0]!;
    const response = await fetch(`${server.url}/v1/audio/${purged.id}`);
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({ error: 'audio_purged' });

    const kept = db.listDaySegments(FRESH)[0]!;
    expect((await fetch(`${server.url}/v1/audio/${kept.id}`)).status).toBe(200);
  });

  it('writes the days it is about to clean before touching them and the result after', () => {
    seedDay(PURGE_OLD);
    retention.run();

    const events = logLines().map((line) => line.event);
    expect(events).toContain('retention.started');
    expect(events).toContain('retention.finished');
    expect(events.indexOf('retention.started')).toBeLessThan(events.indexOf('day.audio_purged'));
    expect(events.indexOf('day.audio_purged')).toBeLessThan(events.indexOf('retention.finished'));

    const started = logLines().find((line) => line.event === 'retention.started');
    expect(started?.today).toBe(TODAY);
    expect(started?.audioDays).toBe(AUDIO_DAYS);
    expect(started?.transcriptDays).toBe(TRANSCRIPT_DAYS);
    expect(started?.audioPurge).toEqual([PURGE_OLD]);

    const finished = logLines().find((line) => line.event === 'retention.finished');
    expect(finished?.purgedDays).toEqual([PURGE_OLD]);
    expect(finished?.errors).toEqual([]);
  });

  it('also ages out a day directory the index never knew about', () => {
    mkdirSync(join(dataDir, 'audio', '2026-11-05'), { recursive: true });
    writeFileSync(join(dataDir, 'audio', '2026-11-05', 'leftover.wav'), makeWav({ seconds: 1 }));
    mkdirSync(join(dataDir, 'audio', '2026-12-02'), { recursive: true });
    writeFileSync(join(dataDir, 'audio', '2026-12-02', 'leftover.wav'), makeWav({ seconds: 1 }));

    const result = retention.run();

    expect(result.purgedAudio.map((plan) => plan.day)).toEqual(['2026-11-05']);
    expect(existsSync(join(dataDir, 'audio', '2026-11-05'))).toBe(false);
    expect(existsSync(join(dataDir, 'audio', '2026-12-02'))).toBe(true);
  });

  it('leaves a day whose audio is already purged out of the next run', () => {
    seedDay(PURGE_OLD);
    expect(retention.run().purgedAudio.map((plan) => plan.day)).toEqual([PURGE_OLD]);

    const second = retention.run();
    expect(second.purgedAudio).toEqual([]);
    expect(second.bytesFreed).toBe(0);
  });
});

describe('transcript retention (docs/04 §9.3)', () => {
  /** 366 days old: past the transcript window, so the whole day goes. */
  const ANCIENT = '2025-12-30';
  /** Exactly 365 days old: still inside the transcript window. */
  const TRANSCRIPT_EDGE = '2025-12-31';

  it('deletes whole days past the transcript window and only purges audio inside it', async () => {
    const bytesAncient = seedDay(ANCIENT);
    seedDay(TRANSCRIPT_EDGE);

    const result = retention.run();

    expect(result.deletedDays).toEqual([ANCIENT]);
    expect(result.purgedAudio.map((plan) => plan.day)).toEqual([TRANSCRIPT_EDGE]);

    // Everything the day held is gone: rows, audio, timeline.
    expect(db.listDaySegments(ANCIENT)).toEqual([]);
    expect(db.listDayUtterances(ANCIENT)).toEqual([]);
    expect(existsSync(join(dataDir, 'audio', ANCIENT))).toBe(false);
    expect((await fetch(`${server.url}/v1/days/${ANCIENT}/timeline`)).status).toBe(404);
    expect(result.bytesFreed).toBeGreaterThan(0);
    expect(bytesAncient).toBeGreaterThan(0);

    // The boundary day keeps its transcript and loses only its audio.
    expect(db.listDaySegments(TRANSCRIPT_EDGE)).toHaveLength(2);
    expect(db.listDaySegments(TRANSCRIPT_EDGE).every((record) => record.state === 'purged')).toBe(true);
    expect(existsSync(join(dataDir, 'audio', TRANSCRIPT_EDGE))).toBe(false);
    expect((await fetch(`${server.url}/v1/days/${TRANSCRIPT_EDGE}/timeline`)).status).toBe(200);
  });

  it('never deletes a starred day, however old it is', async () => {
    seedDay(ANCIENT, { starred: true });

    const result = retention.run();

    expect(result.deletedDays).toEqual([]);
    expect(result.purgedAudio).toEqual([]);
    expect(db.listDaySegments(ANCIENT)).toHaveLength(2);
    expect(db.listDaySegments(ANCIENT).every((record) => record.state === 'transcribed')).toBe(true);
    expect(existsSync(join(dataDir, 'audio', ANCIENT))).toBe(true);
  });

  it('names the whole days it will remove in the log before removing them', () => {
    seedDay(ANCIENT);
    retention.run();

    const started = logLines().find((line) => line.event === 'retention.started');
    expect(started?.dayDelete).toEqual([ANCIENT]);
    expect(started?.audioPurge).toEqual([]);

    const finished = logLines().find((line) => line.event === 'retention.finished');
    expect(finished?.deletedDays).toEqual([ANCIENT]);
    const deleted = logLines().find((line) => line.event === 'day.deleted');
    expect(deleted?.source).toBe('retention');
    expect(deleted?.day).toBe(ANCIENT);
  });
});
