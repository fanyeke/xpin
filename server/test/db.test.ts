import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-db-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const segment: SegmentRecord = {
  id: 'inbox-demo-1234abcd',
  day: '2026-12-29',
  startedAt: new Date(2026, 11, 29, 10, 0, 0).toISOString(),
  durationMs: 30_000,
  format: 'wav',
  sampleRate: 16_000,
  trigger: 'inbox',
  deviceId: 'local',
  sourceName: 'demo.wav',
  state: 'received',
  path: 'audio/2026-12-29/inbox-demo-1234abcd.wav',
};

const utterance: Utterance = {
  id: 'inbox-demo-1234abcd-u0000',
  day: '2026-12-29',
  start: new Date(2026, 11, 29, 10, 0, 0).toISOString(),
  end: new Date(2026, 11, 29, 10, 0, 4).toISOString(),
  text: '今天早上8点半起床,',
  segmentId: 'inbox-demo-1234abcd',
  offsetMs: 60,
  asrProvider: 'whisper.cpp',
};

describe('sqlite index (docs/04 §5.4)', () => {
  it('creates the tables the architecture note calls for plus the inbox and comparison tables', () => {
    const file = join(dir, 'db', 'xpin.sqlite');
    openDb(file).close();
    // Inspect the file with a fresh connection so the assertion does not depend on the module's own API.
    const raw = new DatabaseSync(file);
    const tables = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => String(row.name));
    raw.close();
    // Six from docs/04 §5.4 (segments..feedback), two for the transcription quality dashboard (§6.7),
    // the v0.1.8 star table that keeps a day out of retention (§9.3), the phone health events and
    // the tombstone of deleted days.
    expect(tables).toEqual([
      'asr_judgements',
      'asr_transcripts',
      'cards',
      'days',
      'deleted_days',
      'events',
      'feedback',
      'gaps',
      'health_events',
      'reviews',
      'runs',
      'segments',
      'utterances',
    ]);
  });

  it('stores a segment once, keyed by id, and survives reopening the file', () => {
    const file = join(dir, 'db', 'xpin.sqlite');
    const db = openDb(file);
    expect(db.insertSegment(segment)).toBe(true);
    expect(db.insertSegment(segment)).toBe(false);
    db.close();

    const reopened = openDb(file);
    expect(reopened.getSegment(segment.id)).toEqual(segment);
    expect(reopened.listDaySegments('2026-12-29')).toEqual([segment]);
    reopened.close();
  });

  it('walks the state machine and lists what still needs transcribing', () => {
    const db = openDb(join(dir, 'db', 'xpin.sqlite'));
    db.insertSegment(segment);
    db.insertSegment({ ...segment, id: 'inbox-demo-5678', startedAt: new Date(2026, 11, 29, 11, 0, 0).toISOString() });

    expect(db.listSegmentsByState('received').map((s) => s.id)).toEqual([segment.id, 'inbox-demo-5678']);

    db.updateSegmentState(segment.id, 'transcribing');
    expect(db.getSegment(segment.id)?.state).toBe('transcribing');

    db.updateSegmentState(segment.id, 'failed', 'whisper-cli exited 1');
    expect(db.getSegment(segment.id)).toMatchObject({ state: 'failed', error: 'whisper-cli exited 1' });
    expect(db.listSegmentsByState('received').map((s) => s.id)).toEqual(['inbox-demo-5678']);
    db.close();
  });

  it('replaces the utterances of a segment when it is transcribed again', () => {
    const db = openDb(join(dir, 'db', 'xpin.sqlite'));
    db.insertSegment({ ...segment, state: 'transcribed' });
    db.saveUtterances(segment.id, [utterance, { ...utterance, id: 'inbox-demo-1234abcd-u0001', text: '第二句' }]);
    expect(db.listDayUtterances('2026-12-29')).toHaveLength(2);

    db.saveUtterances(segment.id, [{ ...utterance, text: '重跑后的第一句' }]);
    expect(db.listDayUtterances('2026-12-29').map((u) => u.text)).toEqual(['重跑后的第一句']);
    db.close();
  });

  it('summarises the days that have audio', () => {
    const db = openDb(join(dir, 'db', 'xpin.sqlite'));
    db.insertSegment(segment);
    db.insertSegment({
      ...segment,
      id: 'inbox-yesterday',
      day: '2026-12-28',
      startedAt: new Date(2026, 11, 28, 9, 0, 0).toISOString(),
      durationMs: 60_000,
      state: 'transcribed',
    });
    db.saveUtterances(segment.id, [utterance]);

    expect(db.listDays()).toEqual([
      { day: '2026-12-29', segmentCount: 1, utteranceCount: 1, recordedMs: 30_000 },
      { day: '2026-12-28', segmentCount: 1, utteranceCount: 0, recordedMs: 60_000 },
    ]);
    db.close();
  });
});

describe('admin day summary (docs/04 §8.4)', () => {
  it('counts purged segments, feedback rows and the star flag for each day', () => {
    const file = join(dir, 'db', 'xpin.sqlite');
    const db = openDb(file);
    db.insertSegment({ ...segment, state: 'transcribed' });
    db.insertSegment({ ...segment, id: 'inbox-demo-purged', state: 'purged' });
    db.setDayStarred('2026-12-29', true);
    const raw = new DatabaseSync(file);
    const insertFeedback = raw.prepare(
      'INSERT INTO feedback (review_id, card_id, day, value, category, at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertFeedback.run('r1', 'c1', '2026-12-29', 'useful', '上午', '2026-12-29T10:00:00.000Z');
    insertFeedback.run('r1', 'c2', '2026-12-29', 'not_useful', '下午', '2026-12-29T11:00:00.000Z');
    raw.close();
    db.close();

    const reopened = openDb(file);
    expect(reopened.listAdminDays()).toEqual([
      {
        day: '2026-12-29',
        segmentCount: 2,
        transcribed: 1,
        failed: 0,
        purged: 1,
        recordedMs: 60_000,
        cardCount: 0,
        feedbackCount: 2,
        starred: true,
      },
    ]);
    reopened.close();
  });

  it('keeps the star in the days table across a reopen and drops it with the day', () => {
    const file = join(dir, 'db', 'xpin.sqlite');
    const db = openDb(file);
    db.setDayStarred('2026-12-29', true);
    db.setDayStarred('2026-12-28', true);
    db.setDayStarred('2026-12-28', false);
    db.close();

    const reopened = openDb(file);
    expect(reopened.listStarredDays()).toEqual(['2026-12-29']);
    expect(reopened.isDayStarred('2026-12-29')).toBe(true);
    expect(reopened.isDayStarred('2026-12-28')).toBe(false);
    expect(reopened.isDayStarred('2026-12-27')).toBe(false);

    reopened.deleteDay('2026-12-29');
    expect(reopened.listStarredDays()).toEqual([]);
    reopened.close();
  });

  it('deletes a day across the tables that exist while keeping other days intact', () => {
    const file = join(dir, 'db', 'xpin.sqlite');
    const db = openDb(file);
    db.insertSegment(segment);
    db.insertSegment({ ...segment, id: 'inbox-yesterday', day: '2026-12-28' });
    db.saveUtterances(segment.id, [utterance]);
    db.saveGap('2026-12-29', { start: '2026-12-29T10:00:00.000Z', end: '2026-12-29T10:01:00.000Z', reason: 'call' });

    const counts = db.deleteDay('2026-12-29');

    expect(counts).toMatchObject({ segments: 1, utterances: 1, gaps: 1, reviews: 0 });
    expect(db.listDaySegments('2026-12-29')).toEqual([]);
    expect(db.listDayUtterances('2026-12-29')).toEqual([]);
    expect(db.listDayGaps('2026-12-29')).toEqual([]);
    expect(db.listDaySegments('2026-12-28')).toHaveLength(1);
    db.close();
  });
});

describe('replacing a segment (H5)', () => {
  const DAY = '2026-12-29';

  it('clears the old provider lines, judgements and reported gap while leaving other segments alone', () => {
    const db = openDb(join(dir, 'db', 'xpin.sqlite'));
    db.insertSegment({ ...segment, state: 'transcribed' });
    db.insertSegment({ ...segment, id: 'inbox-other-9999ffff', state: 'transcribed', path: 'audio/2026-12-29/other.wav' });
    db.saveUtterances(segment.id, [utterance]);
    for (const provider of ['whisper.cpp', 'sensevoice']) {
      db.saveTranscriptLines({
        segmentId: segment.id,
        day: DAY,
        provider,
        lines: [{ offsetMs: 0, endOffsetMs: 1000, text: '旧音频的转写' }],
      });
    }
    db.saveTranscriptLines({
      segmentId: 'inbox-other-9999ffff',
      day: DAY,
      provider: 'whisper.cpp',
      lines: [{ offsetMs: 0, endOffsetMs: 1000, text: '别的分段' }],
    });
    db.saveJudgement({
      day: DAY,
      segmentId: segment.id,
      offsetMs: 0,
      leftProvider: 'sensevoice',
      rightProvider: 'whisper.cpp',
      judgement: 'left',
      judgedAt: '2026-12-29T10:00:00.000Z',
    });
    db.saveJudgement({
      day: DAY,
      segmentId: 'inbox-other-9999ffff',
      offsetMs: 0,
      leftProvider: 'sensevoice',
      rightProvider: 'whisper.cpp',
      judgement: 'right',
      judgedAt: '2026-12-29T10:00:00.000Z',
    });
    db.saveGap(DAY, { start: '2026-12-29T09:59:00.000Z', end: '2026-12-29T10:00:00.000Z', reason: 'call' }, segment.id);
    db.saveGap(DAY, { start: '2026-12-29T10:30:00.000Z', end: '2026-12-29T10:31:00.000Z', reason: 'pause' }, 'inbox-other-9999ffff');

    db.replaceSegment({ ...segment, state: 'received', durationMs: 5000, path: 'audio/2026-12-29/new.wav' });

    expect(db.listDayUtterances(DAY)).toEqual([]);
    expect(db.listDayTranscriptLines(DAY, 'whisper.cpp')).toEqual([
      { segmentId: 'inbox-other-9999ffff', offsetMs: 0, endOffsetMs: 1000, text: '别的分段' },
    ]);
    expect(db.listDayTranscriptLines(DAY, 'sensevoice')).toEqual([]);
    expect(db.listDayJudgements(DAY).map((row) => row.segmentId)).toEqual(['inbox-other-9999ffff']);
    expect(db.listDayGaps(DAY)).toEqual([
      { start: '2026-12-29T10:30:00.000Z', end: '2026-12-29T10:31:00.000Z', reason: 'pause' },
    ]);
    db.close();
  });

  it('adds the segment_id column to a gaps table created before it existed', () => {
    const file = join(dir, 'db', 'xpin.sqlite');
    mkdirSync(join(dir, 'db'), { recursive: true });
    const old = new DatabaseSync(file);
    old.exec(
      'CREATE TABLE gaps (day TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (day, start))',
    );
    old.exec(
      `INSERT INTO gaps (day, start, "end", reason) VALUES ('2026-12-29', '2026-12-29T09:00:00.000Z', '2026-12-29T09:01:00.000Z', 'call')`,
    );
    old.close();

    const db = openDb(file);
    // The row written before the migration is still there, with no segment to attribute it to.
    expect(db.listDayGaps(DAY)).toEqual([
      { start: '2026-12-29T09:00:00.000Z', end: '2026-12-29T09:01:00.000Z', reason: 'call' },
    ]);

    db.insertSegment(segment);
    db.saveGap(DAY, { start: '2026-12-29T10:00:00.000Z', end: '2026-12-29T10:01:00.000Z', reason: 'pause' }, segment.id);
    expect(db.listDayGaps(DAY)).toHaveLength(2);

    db.replaceSegment({ ...segment, state: 'received' });
    // The segment's own gap goes with it; the migrated row without a segment stays.
    expect(db.listDayGaps(DAY)).toEqual([
      { start: '2026-12-29T09:00:00.000Z', end: '2026-12-29T09:01:00.000Z', reason: 'call' },
    ]);
    db.close();
  });
});
