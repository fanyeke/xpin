import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type XpinDb } from '../src/db.ts';
import type { CardRecord, RunRecord } from '../src/types.ts';

const DAY = '2026-12-29';
let dir: string;
let db: XpinDb;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-cards-'));
  db = openDb(join(dir, 'db', 'xpin.sqlite'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function card(over: Partial<CardRecord> = {}): CardRecord {
  return {
    id: `c-${DAY}-01`,
    day: DAY,
    template: 'event',
    title: '和同事过接口文档',
    html: '<h4>和同事过接口文档</h4>',
    eventIds: ['ev-2026-12-29-1'],
    evidence: [{ start: '2026-12-29T06:02:00.000Z', end: '2026-12-29T06:02:15.000Z', segmentId: 'inbox-talk-1111aaaa', offsetMs: 0, quote: '文档我周三前给你' }],
    feedback: null,
    createdAt: '2026-12-29T23:30:00.000Z',
    runId: 1,
    ...over,
  };
}

function run(over: Partial<RunRecord> = {}): RunRecord {
  return {
    day: DAY,
    started: '2026-12-29T23:30:00.000Z',
    finished: '2026-12-29T23:30:20.000Z',
    tokens: 12_000,
    cost: null,
    status: 'done',
    stage: 'done',
    error: null,
    calls: [],
    ...over,
  };
}

describe('card and run storage (docs/04 §5.4, §7.9)', () => {
  it('stores a day of cards and reads them back in card order', () => {
    db.replaceDayCards(DAY, [
      card({ id: `c-${DAY}-02`, template: 'pattern', title: '第二条' }),
      card({ id: `c-${DAY}-01`, title: '第一条' }),
      card({ id: `c-${DAY}-10`, title: '第十条' }),
    ]);
    expect(db.listDayCards(DAY).map((record) => record.id)).toEqual([`c-${DAY}-01`, `c-${DAY}-02`, `c-${DAY}-10`]);
    const first = db.listDayCards(DAY)[0]!;
    expect(first.evidence).toEqual(card().evidence);
    expect(first.eventIds).toEqual(card().eventIds);
    expect(first.feedback).toBeNull();
  });

  it('replaces the whole day on regenerate so no stale card survives', () => {
    db.replaceDayCards(DAY, [card(), card({ id: `c-${DAY}-02` })]);
    db.replaceDayCards(DAY, [card({ id: `c-${DAY}-01`, title: '重写过的标题' })]);
    const cards = db.listDayCards(DAY);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.title).toBe('重写过的标题');
  });

  it('keeps days separate', () => {
    db.replaceDayCards(DAY, [card()]);
    db.replaceDayCards('2026-12-30', [card({ id: 'c-2026-12-30-01', day: '2026-12-30' })]);
    expect(db.listDayCards(DAY)).toHaveLength(1);
    expect(db.listDayCards('2026-12-30')).toHaveLength(1);
  });

  it('records feedback on one card and returns the updated row', () => {
    db.replaceDayCards(DAY, [card()]);
    const updated = db.setCardFeedback(`c-${DAY}-01`, 'useful');
    expect(updated?.feedback).toBe('useful');
    expect(db.listDayCards(DAY)[0]!.feedback).toBe('useful');
  });

  it('returns undefined when the card to give feedback on does not exist', () => {
    expect(db.setCardFeedback('c-2026-12-29-99', 'useful')).toBeUndefined();
  });

  it('overwrites a previous feedback value on the same card', () => {
    db.replaceDayCards(DAY, [card()]);
    db.setCardFeedback(`c-${DAY}-01`, 'useful');
    db.setCardFeedback(`c-${DAY}-01`, 'dont_show_again');
    expect(db.getCard(`c-${DAY}-01`)?.feedback).toBe('dont_show_again');
  });

  it('starts a run, finishes it with tokens and reports the latest one', () => {
    const id = db.insertRun({ day: DAY, started: '2026-12-29T23:30:00.000Z', status: 'running' });
    expect(db.getRun(id)?.finished).toBeNull();
    db.finishRun(id, { finished: '2026-12-29T23:30:20.000Z', tokens: 12_345, cost: null, status: 'done', error: null, stage: 'done' });
    const latest = db.latestRun(DAY);
    expect(latest).toEqual({
      id,
      day: DAY,
      started: '2026-12-29T23:30:00.000Z',
      finished: '2026-12-29T23:30:20.000Z',
      tokens: 12_345,
      cost: null,
      status: 'done',
      stage: 'done',
      error: null,
      calls: [],
    });
    expect(db.listDayRuns(DAY)).toHaveLength(1);
  });

  it('keeps a failed run with its error and leaves tokens unknown rather than zero', () => {
    const id = db.insertRun({ day: DAY, started: '2026-12-29T23:30:00.000Z', status: 'running' });
    db.finishRun(id, { finished: '2026-12-29T23:30:05.000Z', tokens: null, cost: null, status: 'failed', error: 'llm http 500' });
    const failed = db.latestRun(DAY);
    expect(failed?.status).toBe('failed');
    expect(failed?.error).toBe('llm http 500');
    expect(failed?.tokens).toBeNull();
  });

  it('lists runs of one day only and returns undefined when there is none', () => {
    expect(db.latestRun(DAY)).toBeUndefined();
    db.insertRun({ day: '2026-12-30', started: '2026-12-30T00:10:00.000Z', status: 'running' });
    expect(db.latestRun(DAY)).toBeUndefined();
  });

  it('stores runs with increasing ids when a day is regenerated twice', () => {
    const first = db.insertRun({ day: DAY, started: '2026-12-29T23:30:00.000Z', status: 'running' });
    db.finishRun(first, { finished: '2026-12-29T23:30:20.000Z', tokens: 100, cost: 0.002, status: 'done', error: null });
    const second = db.insertRun(run({ status: 'running' }));
    expect(second).toBeGreaterThan(first);
    expect(db.latestRun(DAY)?.id).toBe(second);
  });
});
