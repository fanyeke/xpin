import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay, type Logger } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { createRetention, cutoffDay, parseRunAt, type RetentionService } from '../src/retention.ts';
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
/** 366 days old: past the transcript window, so the whole day goes. */
const ANCIENT = '2025-12-30';
/** Exactly 365 days old: still inside the transcript window. */
const TRANSCRIPT_EDGE = '2025-12-31';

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
  retention = createRetention({
    dataDir,
    db,
    log,
    audioDays: AUDIO_DAYS,
    transcriptDays: TRANSCRIPT_DAYS,
    runAt: '03:30',
    now: () => NOW,
  });
  await boot({ withRetention: true });
});

async function boot(options: { withRetention: boolean }): Promise<void> {
  const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  server = await startServer({
    dataDir,
    db,
    log,
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    ...(options.withRetention ? { retention } : {}),
    transcode: async () => {
      throw new Error('retention never transcodes');
    },
    now: () => NOW,
  });
}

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

  it('defers a day whose segment is still being transcribed instead of purging under it (H2)', () => {
    seedDay(PURGE_OLD);
    db.updateSegmentState(`pixel8-${PURGE_OLD}-0001`, 'transcribing');

    // A preview must not promise a purge the run will refuse to do.
    expect(retention.preview().audioPurge.map((plan) => plan.day)).not.toContain(PURGE_OLD);

    const first = retention.run();
    expect(first.purgedAudio).toEqual([]);
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(true);
    expect(db.listDaySegments(PURGE_OLD).map((record) => record.state)).toEqual(['transcribing', 'transcribed']);

    // Once the provider answers, the next run purges the day as usual.
    db.updateSegmentState(`pixel8-${PURGE_OLD}-0001`, 'transcribed');
    const second = retention.run();
    expect(second.purgedAudio.map((plan) => plan.day)).toEqual([PURGE_OLD]);
    expect(db.listDaySegments(PURGE_OLD).map((record) => record.state)).toEqual(['purged', 'purged']);
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(false);
  });
});

describe('transcript retention (docs/04 §9.3)', () => {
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

describe('retention endpoints on the admin page side (docs/04 §8.4, §9.3)', () => {
  it('previews what a run would do without touching a byte', async () => {
    const bytesOld = seedDay(PURGE_OLD);
    seedDay(ANCIENT);
    seedDay(EDGE);
    seedDay(STARRED, { starred: true });

    const response = await fetch(`${server.url}/admin/retention/preview`);
    const body = (await response.json()) as {
      today: string;
      audioDays: number;
      transcriptDays: number;
      audioPurge: { day: string; bytes: number; segments: number }[];
      dayDelete: { day: string; segments: number; utterances: number }[];
      starred: string[];
      errors: string[];
    };

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(body.today).toBe(TODAY);
    expect(body.audioDays).toBe(AUDIO_DAYS);
    expect(body.transcriptDays).toBe(TRANSCRIPT_DAYS);
    expect(body.audioPurge).toEqual([{ day: PURGE_OLD, bytes: bytesOld, segments: 2 }]);
    expect(body.dayDelete).toEqual([{ day: ANCIENT, bytes: expect.any(Number), segments: 2, utterances: 2, cards: 0 }]);
    expect(body.starred).toEqual([STARRED]);
    expect(body.errors).toEqual([]);

    // A preview is a read: every segment is still transcribed and the audio is still there.
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(true);
    expect(db.listDaySegments(PURGE_OLD).every((record) => record.state === 'transcribed')).toBe(true);
    expect(db.listDaySegments(ANCIENT)).toHaveLength(2);
  });

  it('runs the clean synchronously at POST /admin/retention/run and reports what it did', async () => {
    const bytesOld = seedDay(PURGE_OLD);
    seedDay(ANCIENT);

    const response = await fetch(`${server.url}/admin/retention/run`, { method: 'POST' });
    const body = (await response.json()) as {
      today: string;
      purgedAudio: { day: string; bytes: number }[];
      deletedDays: string[];
      bytesFreed: number;
      errors: string[];
    };

    expect(response.status).toBe(200);
    expect(body.today).toBe(TODAY);
    expect(body.deletedDays).toEqual([ANCIENT]);
    expect(body.purgedAudio.map((plan) => plan.day)).toEqual([PURGE_OLD]);
    expect(body.purgedAudio[0]?.bytes).toBe(bytesOld);
    expect(body.bytesFreed).toBeGreaterThan(bytesOld);
    expect(body.errors).toEqual([]);

    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(false);
    expect(db.listDaySegments(PURGE_OLD).map((record) => record.state)).toEqual(['purged', 'purged']);
    expect(db.listDaySegments(ANCIENT)).toEqual([]);

    const after = (await fetch(`${server.url}/admin/retention/preview`).then((r) => r.json())) as {
      audioPurge: unknown[];
      dayDelete: unknown[];
    };
    expect(after.audioPurge).toEqual([]);
    expect(after.dayDelete).toEqual([]);
  });

  it('answers 503 for both endpoints when the server was built without a retention service', async () => {
    await server.close();
    await boot({ withRetention: false });

    expect((await fetch(`${server.url}/admin/retention/preview`)).status).toBe(503);
    const run = await fetch(`${server.url}/admin/retention/run`, { method: 'POST' });
    expect(run.status).toBe(503);
    expect(await run.json()).toEqual({ error: 'retention_not_configured' });
  });
});

describe('daily retention schedule (docs/04 §9.3)', () => {
  let clock: Date;
  const at = (month: number, dayOfMonth: number, hour: number, minute: number): Date =>
    new Date(2026, month, dayOfMonth, hour, minute, 0);

  function scheduled(runAt: string, checkIntervalMs?: number): RetentionService {
    return createRetention({
      dataDir,
      db,
      log,
      audioDays: AUDIO_DAYS,
      transcriptDays: TRANSCRIPT_DAYS,
      runAt,
      now: () => clock,
      ...(checkIntervalMs === undefined ? {} : { checkIntervalMs }),
    });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the configured time and then runs once for that local day', () => {
    clock = at(11, 31, 3, 29);
    const service = scheduled('03:30');
    seedDay(PURGE_OLD);

    expect(service.tick()).toBeUndefined();
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(true);

    clock = at(11, 31, 3, 30);
    expect(service.tick()?.purgedAudio.map((plan) => plan.day)).toEqual([PURGE_OLD]);
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(false);

    clock = at(11, 31, 3, 31);
    expect(service.tick()).toBeUndefined();
    expect(logLines().filter((line) => line.event === 'retention.started')).toHaveLength(1);
    expect(logLines().find((line) => line.event === 'retention.scheduled')?.runAt).toBe('03:30');
  });

  it('catches up when the machine missed the run time, and runs again the next day', () => {
    clock = at(11, 31, 9, 15);
    const service = scheduled('03:30');
    seedDay(PURGE_OLD);

    expect(service.tick()?.purgedAudio.map((plan) => plan.day)).toEqual([PURGE_OLD]);
    expect(service.tick()).toBeUndefined();

    // A day later the schedule is due again, even though nothing is left to clean.
    clock = new Date(2027, 0, 1, 3, 30, 0);
    expect(service.tick()).toBeDefined();
    expect(logLines().filter((line) => line.event === 'retention.started')).toHaveLength(2);
  });

  it('honours a run time other than 03:30', () => {
    clock = at(11, 31, 21, 59);
    const service = scheduled('22:00');
    expect(service.tick()).toBeUndefined();

    clock = at(11, 31, 22, 0);
    expect(service.tick()).toBeDefined();
  });

  it('drives the tick from a timer and stops when asked', () => {
    vi.useFakeTimers();
    clock = at(11, 31, 3, 29);
    const service = scheduled('03:30', 1_000);
    seedDay(PURGE_OLD);

    service.start();
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(true); // too early at 03:29

    clock = at(11, 31, 3, 30);
    vi.advanceTimersByTime(1_000);
    expect(existsSync(join(dataDir, 'audio', PURGE_OLD))).toBe(false);

    service.stop();
    clock = new Date(2027, 0, 1, 3, 30, 0);
    vi.advanceTimersByTime(5_000);
    expect(logLines().filter((line) => line.event === 'retention.started')).toHaveLength(1);
  });

  it('refuses a run time that is not a clock time', () => {
    expect(() => parseRunAt('3:30')).toThrow(/HH:MM/);
    expect(() => parseRunAt('24:00')).toThrow(/HH:MM/);
    expect(parseRunAt('03:30')).toBe(210);
    expect(parseRunAt('22:00')).toBe(1320);
  });
});
