import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { deleteDay as deleteDayModule } from '../src/day-delete.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer, type ServerAuth } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav, writeStoredWav } from './helpers.ts';

const AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(AT);
const EARLIER = '2026-12-28';

let dataDir: string;
let db: XpinDb;
let pairing: PairingService;
let server: HttpServer;
/** Second connection, for tables no v0.1.8 code writes to (feedback, cards, runs). */
let seed: DatabaseSync;

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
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
    ...over,
  };
}

function utterance(over: Partial<Utterance> = {}): Utterance {
  return {
    id: 'pixel8-20261229-0007-u0000',
    day: DAY,
    start: AT.toISOString(),
    end: new Date(AT.getTime() + 1000).toISOString(),
    text: '今天早上八点半起床',
    segmentId: 'pixel8-20261229-0007',
    offsetMs: 0,
    asrProvider: 'sensevoice',
    ...over,
  };
}

/** Rows of one day as docs/04 §3 describes them: audio, transcript, gaps, judgements, review, feedback. */
function seedDay(day: string, idPrefix: string): void {
  const at = day === DAY ? AT : new Date(2026, 11, 28, 9, 0, 0);
  const first = segment({ id: `${idPrefix}-0001`, day, startedAt: at.toISOString(), path: `audio/${day}/${idPrefix}-0001.wav`, trigger: 'upload' });
  const second = segment({
    id: `${idPrefix}-0002`,
    day,
    startedAt: new Date(at.getTime() + 120_000).toISOString(),
    path: `audio/${day}/${idPrefix}-0002.wav`,
    trigger: 'inbox',
    deviceId: 'local',
    sourceName: `${idPrefix}.wav`,
    interruptionBefore: 'call',
  });
  db.insertSegment(first);
  db.insertSegment(second);
  writeStoredWav(dataDir, first.path);
  writeStoredWav(dataDir, second.path, 2);
  db.saveUtterances(first.id, [utterance({ id: `${idPrefix}-u0`, day, segmentId: first.id, start: at.toISOString(), end: new Date(at.getTime() + 1000).toISOString() })]);
  db.saveUtterances(second.id, [
    utterance({
      id: `${idPrefix}-u1`,
      day,
      segmentId: second.id,
      start: new Date(at.getTime() + 120_000).toISOString(),
      end: new Date(at.getTime() + 121_000).toISOString(),
      text: '下午去公园',
    }),
  ]);
  db.saveGap(day, { start: new Date(at.getTime() + 1000).toISOString(), end: new Date(at.getTime() + 120_000).toISOString(), reason: 'call' });
  db.saveTranscriptLines({
    segmentId: first.id,
    day,
    provider: 'whisper.cpp',
    lines: [{ offsetMs: 0, endOffsetMs: 1000, text: '今天早上八点半起床' }],
  });
  db.saveJudgement({
    day,
    segmentId: first.id,
    offsetMs: 0,
    leftProvider: 'sensevoice',
    rightProvider: 'whisper.cpp',
    judgement: 'left',
    judgedAt: at.toISOString(),
  });
  db.saveReview({ day, generatedAt: at.toISOString(), model: 'deepseek', tokens: 1000, cards: [{ id: 'c1' }, { id: 'c2' }] });
  seed.prepare('INSERT INTO feedback (review_id, card_id, day, value, category, at) VALUES (?, ?, ?, ?, ?, ?)').run(
    `${day}-review`,
    'c1',
    day,
    'useful',
    '上午',
    at.toISOString(),
  );
  seed
    .prepare(
      `INSERT INTO cards (id, day, template, title, html, evidence, event_ids, feedback, created_at, run_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(`${day}-card`, day, 'event', '今天的卡片', '<h4>今天的卡片</h4>', '[]', '[]', null, at.toISOString(), 1);
  seed.prepare('INSERT INTO runs (day, started, status) VALUES (?, ?, ?)').run(day, at.toISOString(), 'ok');
}

/** Row count of one day in one table, read straight from the sqlite file. */
function count(table: string, day: string): number {
  const row = seed.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE day = ?`).get(day) as { n: number };
  return Number(row.n);
}

function logLines(): Record<string, unknown>[] {
  const file = join(dataDir, 'logs', `${DAY}.log`);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function boot(over: Partial<ServerAuth> = {}): Promise<void> {
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false, ...over },
    transcode: async () => {
      throw new Error('day deletion never transcodes');
    },
    now: () => NOW,
  });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-day-delete-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  seed = new DatabaseSync(join(dataDir, 'db', 'xpin.sqlite'));
  // The card line (v0.1.4/v0.1.6) owns the cards and runs tables and openDb creates them; v0.1.8 only
  // has to clear the rows of a day out of them, so the seed writes their real columns.
  seedDay(DAY, 'pixel8-20261229');
  seedDay(EARLIER, 'pixel8-20261228');
  mkdirSync(join(dataDir, 'inbox'), { recursive: true });
  writeFileSync(join(dataDir, 'inbox', 'pixel8-20261229.wav'), makeWav({ seconds: 1 }));
  writeFileSync(join(dataDir, 'inbox', 'pixel8-20261228.wav'), makeWav({ seconds: 1 }));
  mkdirSync(join(dataDir, 'timeline'), { recursive: true });
  writeFileSync(join(dataDir, 'timeline', `${DAY}.json`), '{"day":"2026-12-29"}');
  await boot();
});

afterEach(async () => {
  await server.close();
  seed.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const DAY_TABLES = ['segments', 'utterances', 'gaps', 'asr_transcripts', 'asr_judgements', 'reviews', 'feedback', 'cards', 'runs'];

function dayRowCounts(day: string): Record<string, number> {
  return Object.fromEntries(DAY_TABLES.map((table) => [table, count(table, day)]));
}

function deleteDay(day: string, query = '?confirm=1', headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${server.url}/v1/days/${day}${query}`, { method: 'DELETE', headers });
}

describe('DELETE /v1/days/{day} guard (docs/04 §5.5)', () => {
  it('deletes nothing unless ?confirm=1 is passed', async () => {
    const before = dayRowCounts(DAY);
    expect(before.segments).toBe(2);

    for (const query of ['', '?confirm=0', '?confirm=true', '?confirm']) {
      const response = await deleteDay(DAY, query);
      expect(response.status, query).toBe(400);
      expect(((await response.json()) as { error: string }).error).toBe('confirm_required');
    }

    expect(dayRowCounts(DAY)).toEqual(before);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(true);
    expect(logLines().filter((line) => line.event === 'day.deleted')).toEqual([]);
  });

  it('answers 400 for a malformed day and 404 for a day it holds no data for', async () => {
    expect((await deleteDay('yesterday')).status).toBe(400);
    const unknown = await deleteDay('2026-01-01');
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: 'unknown_day', day: '2026-01-01' });
  });
});

describe('DELETE /v1/days/{day}?confirm=1 cascade (docs/04 §5.5)', () => {
  it('removes every row of that day and leaves the other days alone', async () => {
    const other = dayRowCounts(EARLIER);
    const response = await deleteDay(DAY);
    const body = (await response.json()) as { day: string; rows: Record<string, number> };

    expect(response.status).toBe(200);
    expect(body.day).toBe(DAY);
    expect(body.rows.segments).toBe(2);
    expect(body.rows.utterances).toBe(2);
    expect(body.rows.gaps).toBe(1);
    expect(body.rows.asr_transcripts).toBe(1);
    expect(body.rows.asr_judgements).toBe(1);
    expect(body.rows.reviews).toBe(1);
    expect(body.rows.feedback).toBe(1);
    expect(body.rows.cards).toBe(1);
    expect(body.rows.runs).toBe(1);

    expect(dayRowCounts(DAY)).toEqual({
      segments: 0,
      utterances: 0,
      gaps: 0,
      asr_transcripts: 0,
      asr_judgements: 0,
      reviews: 0,
      feedback: 0,
      cards: 0,
      runs: 0,
    });
    expect(dayRowCounts(EARLIER)).toEqual(other);

    const timeline = await fetch(`${server.url}/v1/days/${DAY}/timeline`);
    expect(timeline.status).toBe(404);
    expect(await timeline.json()).toEqual({ error: 'unknown_day', day: DAY });
    expect((await fetch(`${server.url}/v1/days/${EARLIER}/timeline`)).status).toBe(200);
  });

  it('removes the day audio directory, its inbox source file and the timeline file, and logs day.deleted', async () => {
    const response = await deleteDay(DAY);
    const body = (await response.json()) as {
      day: string;
      rows: Record<string, number>;
      bytes: number;
      files: { audioDir: boolean; inboxFiles: string[]; timelineFile: boolean };
      fileErrors: string[];
    };

    expect(response.status).toBe(200);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(false);
    expect(existsSync(join(dataDir, 'audio', EARLIER))).toBe(true);
    expect(existsSync(join(dataDir, 'inbox', 'pixel8-20261229.wav'))).toBe(false);
    expect(existsSync(join(dataDir, 'inbox', 'pixel8-20261228.wav'))).toBe(true);
    expect(existsSync(join(dataDir, 'timeline', `${DAY}.json`))).toBe(false);

    expect(body.bytes).toBeGreaterThan(0);
    expect(body.files).toEqual({ audioDir: true, inboxFiles: ['pixel8-20261229.wav'], timelineFile: true });
    expect(body.fileErrors).toEqual([]);

    const logged = logLines().find((line) => line.event === 'day.deleted');
    expect(logged).toBeDefined();
    expect(logged?.day).toBe(DAY);
    expect(logged?.source).toBe('api');
    expect((logged?.rows as Record<string, number>).segments).toBe(2);
    expect(logged?.files).toEqual(body.files);
  });

  it('keeps an inbox file that another day still claims', async () => {
    const shared = segment({
      id: 'inbox-shared-1111aaaa',
      sourceName: 'shared.wav',
      trigger: 'inbox',
      deviceId: 'local',
      path: `audio/${DAY}/inbox-shared-1111aaaa.wav`,
    });
    db.insertSegment(shared);
    db.insertSegment({
      ...shared,
      id: 'inbox-shared-2222bbbb',
      day: EARLIER,
      startedAt: new Date(2026, 11, 28, 8, 0, 0).toISOString(),
      path: `audio/${EARLIER}/inbox-shared-2222bbbb.wav`,
    });
    writeFileSync(join(dataDir, 'inbox', 'shared.wav'), makeWav({ seconds: 1 }));

    const response = await deleteDay(DAY);
    expect(response.status).toBe(200);
    expect(existsSync(join(dataDir, 'inbox', 'shared.wav'))).toBe(true);

    // Once the other day is gone too, its own delete may drop the file.
    expect((await deleteDay(EARLIER)).status).toBe(200);
    expect(existsSync(join(dataDir, 'inbox', 'shared.wav'))).toBe(false);
  });
});

describe('starred days (docs/04 §8.4, §9.3)', () => {
  it('refuses to delete a starred day without ?force=1 and leaves every byte alone', async () => {
    db.setDayStarred(DAY, true);
    const before = dayRowCounts(DAY);

    const response = await deleteDay(DAY);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: 'day_starred',
      day: DAY,
      detail: 'unstar the day or pass ?force=1',
    });

    expect(dayRowCounts(DAY)).toEqual(before);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(true);
    expect(existsSync(join(dataDir, 'inbox', 'pixel8-20261229.wav'))).toBe(true);
    expect(logLines().filter((line) => line.event === 'day.deleted')).toEqual([]);
  });

  it('deletes a starred day when ?force=1 is passed and drops the star with it', async () => {
    db.setDayStarred(DAY, true);

    const response = await deleteDay(DAY, '?confirm=1&force=1');
    const body = (await response.json()) as { forced: boolean };

    expect(response.status).toBe(200);
    expect(body.forced).toBe(true);
    expect(db.isDayStarred(DAY)).toBe(false);
    expect(db.listStarredDays()).toEqual([]);
    expect(dayRowCounts(DAY).segments).toBe(0);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(false);
    expect(logLines().find((line) => line.event === 'day.deleted')?.forced).toBe(true);
  });
});

describe('deleting a day needs the phone token (docs/04 §4.2, §8.5)', () => {
  it('answers 401 without a token and deletes nothing', async () => {
    await server.close();
    await boot({ skip: false, lan: false });

    const response = await deleteDay(DAY);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(dayRowCounts(DAY).segments).toBe(2);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(true);

    const authorized = await deleteDay(DAY, '?confirm=1', { authorization: `Bearer ${pairing.token()}` });
    expect(authorized.status).toBe(200);
    expect(dayRowCounts(DAY).segments).toBe(0);
  });

  it('accepts the paired token', async () => {
    await server.close();
    await boot({ skip: false, lan: false });
    db.setDayStarred(DAY, true);

    const denied = await deleteDay(DAY, '?confirm=1&force=1', { authorization: 'Bearer not-the-token' });
    expect(denied.status).toBe(401);

    const response = await deleteDay(DAY, '?confirm=1&force=1', { authorization: `Bearer ${pairing.token()}` });
    expect(response.status).toBe(200);
    expect(dayRowCounts(DAY).segments).toBe(0);
  });
});

describe('day deletion file failures (docs/dev/retention.md)', () => {
  it('logs a file it cannot remove and keeps the rows deleted instead of rolling back', () => {
    const dir = join(dataDir, 'logs', 'unremovable');
    const outcome = deleteDayModule(
      {
        dataDir,
        db,
        log: createLogger({ dir, now: () => NOW }),
        now: () => NOW,
        remove: (path) => {
          throw new Error(`EACCES: ${path}`);
        },
      },
      DAY,
      { source: 'api' },
    );

    expect(outcome.status).toBe('deleted');
    expect(dayRowCounts(DAY).segments).toBe(0);

    const lines = readFileSync(join(dir, `${DAY}.log`), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.filter((line) => line.event === 'day.file_failed')).toHaveLength(3);
    const logged = lines.find((line) => line.event === 'day.deleted');
    expect(logged?.fileErrors).toHaveLength(3);
    expect((logged?.files as { audioDir: boolean }).audioDir).toBe(false);
  });
});
