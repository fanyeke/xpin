import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, type XpinDb } from '../src/db.ts';
import type { CardRecord, FeedbackRecord, RunCall } from '../src/types.ts';

const DAY = '2026-12-29';
let dir: string;
let file: string;
let db: XpinDb;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-feedback-'));
  mkdirSync(join(dir, 'db'), { recursive: true });
  file = join(dir, 'db', 'xpin.sqlite');
  db = openDb(file);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function card(over: Partial<CardRecord> = {}): CardRecord {
  return {
    id: `c-${DAY}-01`,
    day: DAY,
    template: 'pattern',
    title: '接口细节当场落定',
    html: '<h4>接口细节当场落定</h4>',
    eventIds: ['ev-2026-12-29-1'],
    evidence: [{ start: '2026-12-29T06:02:00.000Z', end: '2026-12-29T06:02:15.000Z', segmentId: 'seg-1', offsetMs: 0 }],
    feedback: null,
    createdAt: '2026-12-29T23:30:00.000Z',
    runId: 1,
    ...over,
  };
}

function feedback(over: Partial<FeedbackRecord> = {}): FeedbackRecord {
  return {
    reviewId: 'run-1',
    cardId: `c-${DAY}-01`,
    day: DAY,
    value: 'not_useful',
    category: 'pattern',
    at: '2026-12-29T23:40:00.000Z',
    ...over,
  };
}

function runCall(over: Partial<RunCall> = {}): RunCall {
  return {
    stage: 'extract',
    model: 'group/cheap-models',
    attempts: 1,
    durationMs: 1200,
    usage: { promptTokens: 300, completionTokens: 100, totalTokens: 400 },
    ...over,
  };
}

describe('feedback rows (docs/04 §5.4 feedback, §8.3 append write)', () => {
  it('appends a feedback row and reads it back in day order', () => {
    db.insertFeedback(feedback());
    db.insertFeedback(feedback({ cardId: `c-${DAY}-02`, category: 'quote', value: 'useful', at: '2026-12-29T23:41:00.000Z' }));

    expect(db.listFeedback()).toEqual([
      feedback(),
      feedback({ cardId: `c-${DAY}-02`, category: 'quote', value: 'useful', at: '2026-12-29T23:41:00.000Z' }),
    ]);
  });

  it('keeps a second value for the same card as its own row when it was given later', () => {
    db.insertFeedback(feedback({ value: 'useful', at: '2026-12-29T23:40:00.000Z' }));
    db.insertFeedback(feedback({ value: 'not_useful', at: '2026-12-29T23:45:00.000Z' }));

    expect(db.listFeedback().map((row) => row.value)).toEqual(['useful', 'not_useful']);
  });

  it('backfills a feedback row from a card rated before this version existed', () => {
    db.replaceDayCards(DAY, [card({ feedback: 'useful' })]);
    db.close();

    db = openDb(file);

    expect(db.listFeedback()).toEqual([
      { reviewId: 'run-1', cardId: `c-${DAY}-01`, day: DAY, value: 'useful', category: 'pattern', at: '2026-12-29T23:30:00.000Z' },
    ]);
  });

  it('does not double count the backfill when the row is already there', () => {
    db.replaceDayCards(DAY, [card({ feedback: 'useful' })]);
    db.insertFeedback(feedback({ value: 'useful' }));
    db.close();

    db = openDb(file);

    expect(db.listFeedback()).toHaveLength(1);
  });

  it('clears the feedback of a card for both the card and the appended rows', () => {
    db.replaceDayCards(DAY, [card({ feedback: 'dont_show_again' })]);
    db.insertFeedback(feedback({ value: 'dont_show_again' }));

    const cleared = db.clearCardFeedback(`c-${DAY}-01`);

    expect(cleared?.feedback).toBeNull();
    expect(db.getCard(`c-${DAY}-01`)?.feedback).toBeNull();
    expect(db.listFeedback()).toEqual([]);
    expect(db.clearCardFeedback(`c-${DAY}-99`)).toBeUndefined();
  });
});

describe('run rows with stage and per-call usage (docs/04 §7.9, v0.1.6 async)', () => {
  it('inserts a queued run with its stage and no calls yet', () => {
    const id = db.insertRun({ day: DAY, started: '2026-12-29T23:30:00.000Z', status: 'queued', stage: 'queued' });

    expect(db.getRun(id)).toEqual({
      id,
      day: DAY,
      started: '2026-12-29T23:30:00.000Z',
      finished: null,
      tokens: null,
      cost: null,
      status: 'queued',
      stage: 'queued',
      error: null,
      calls: [],
    });
  });

  it('walks queued -> running -> done and keeps each call tokens and duration', () => {
    const id = db.insertRun({ day: DAY, started: '2026-12-29T23:30:00.000Z', status: 'queued', stage: 'queued' });
    db.markRunRunning(id);
    db.setRunStage(id, 'extract');
    expect(db.getRun(id)).toMatchObject({ status: 'running', stage: 'extract' });

    const calls = [runCall(), runCall({ stage: 'cards', durationMs: 900, usage: { promptTokens: 200, completionTokens: 50, totalTokens: 250 } })];
    db.finishRun(id, {
      finished: '2026-12-29T23:31:00.000Z',
      tokens: 650,
      cost: null,
      status: 'done',
      error: null,
      stage: 'done',
      calls,
    });

    expect(db.getRun(id)).toMatchObject({
      status: 'done',
      stage: 'done',
      tokens: 650,
      finished: '2026-12-29T23:31:00.000Z',
      calls,
    });
  });

  it('records the stage a run failed in and keeps the error', () => {
    const id = db.insertRun({ day: DAY, started: '2026-12-29T23:30:00.000Z', status: 'running', stage: 'cards' });
    db.finishRun(id, { finished: '2026-12-29T23:30:05.000Z', tokens: null, cost: null, status: 'failed', error: 'llm http 500', calls: [] });

    expect(db.getRun(id)).toMatchObject({ status: 'failed', stage: 'cards', error: 'llm http 500' });
  });

  it('migrates a database written by v0.1.4 so old runs gain the new columns', () => {
    const oldFile = join(dir, 'old.sqlite');
    const old = new DatabaseSync(oldFile);
    old.exec(`
      CREATE TABLE runs (
        id INTEGER PRIMARY KEY,
        day TEXT NOT NULL,
        started TEXT NOT NULL,
        finished TEXT,
        tokens INTEGER,
        cost REAL,
        status TEXT NOT NULL,
        error TEXT
      );
      INSERT INTO runs (day, started, finished, tokens, cost, status, error)
      VALUES ('2026-12-29', '2026-12-29T23:30:00.000Z', '2026-12-29T23:31:00.000Z', 2100, NULL, 'ok', NULL);
    `);
    old.close();

    const migrated = openDb(oldFile);
    const runs = migrated.listDayRuns(DAY);
    migrated.close();

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ day: DAY, tokens: 2100, status: 'done', stage: null, calls: [] });
  });
});
