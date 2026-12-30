import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger } from '../src/log.ts';
import { createMemoryStore, type MemoryStore } from '../src/memory/store.ts';
import {
  aggregateFeedback,
  PREFERENCES_CARD_SECTION,
  preferencesLines,
  refreshPreferences,
  renderPreferencesFile,
  shiftDay,
} from '../src/memory/preferences.ts';
import type { CardFeedback, FeedbackRecord } from '../src/types.ts';

const TODAY = '2026-12-30';

let dir: string;
let db: XpinDb;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-prefs-'));
  db = openDb(join(dir, 'db', 'xpin.sqlite'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

let counter = 0;

function rated(day: string, template: string, value: CardFeedback, cardId?: string): FeedbackRecord {
  counter += 1;
  return {
    reviewId: `run-${counter}`,
    cardId: cardId ?? `c-${day}-${String(counter).padStart(2, '0')}`,
    day,
    value,
    category: template,
    at: `${day}T23:${String(40 + (counter % 19)).padStart(2, '0')}:00.000Z`,
  };
}

function aggregate(feedback: FeedbackRecord[], today = TODAY) {
  return aggregateFeedback({ feedback, today });
}

describe('feedback aggregation (docs/04 §7.7)', () => {
  it('counts useful / not_useful / dont_show_again per template over the last 7 days', () => {
    const result = aggregate([
      rated('2026-12-30', 'pattern', 'not_useful'),
      rated('2026-12-29', 'pattern', 'not_useful'),
      rated('2026-12-28', 'pattern', 'useful'),
      rated('2026-12-30', 'quote', 'dont_show_again'),
      rated('2026-12-27', 'event', 'useful'),
    ]);

    expect(result.from).toBe('2026-12-24');
    expect(result.to).toBe(TODAY);
    expect(result.windowDays).toBe(7);
    const pattern = result.templates.find((item) => item.template === 'pattern');
    expect(pattern?.counts).toEqual({ useful: 1, not_useful: 2, dont_show_again: 0 });
    expect(pattern?.days['2026-12-29']).toEqual({ useful: 0, not_useful: 1, dont_show_again: 0 });
    expect(result.templates.find((item) => item.template === 'quote')?.counts).toEqual({ useful: 0, not_useful: 0, dont_show_again: 1 });
  });

  it('leaves feedback older than the window out of the 7 day counts but keeps the template listed when it is still relevant', () => {
    const result = aggregate([
      rated('2026-12-23', 'event', 'useful'),
      rated('2026-12-24', 'quote', 'useful'),
      rated('2026-12-30', 'pattern', 'useful'),
    ]);

    expect(result.templates.find((item) => item.template === 'event')).toBeUndefined();
    expect(result.templates.find((item) => item.template === 'quote')?.counts.useful).toBe(1);
    expect(result.useful).toEqual(['pattern', 'quote']);
  });

  it('counts only the latest rating of a card, so changing your mind does not double count', () => {
    const first = rated('2026-12-29', 'pattern', 'useful', 'c-2026-12-29-01');
    const second = { ...rated('2026-12-29', 'pattern', 'not_useful', 'c-2026-12-29-01'), at: '2026-12-29T23:59:00.000Z' };

    const result = aggregate([first, second]);

    expect(result.templates.find((item) => item.template === 'pattern')?.counts).toEqual({ useful: 0, not_useful: 1, dont_show_again: 0 });
    expect(result.suppressed).toEqual([]);
  });

  it('suppresses a template after two consecutive days of not_useful with no useful rating', () => {
    const result = aggregate([
      rated('2026-12-28', 'pattern', 'not_useful'),
      rated('2026-12-29', 'pattern', 'not_useful'),
      rated('2026-12-30', 'event', 'useful'),
    ]);

    const pattern = result.templates.find((item) => item.template === 'pattern');
    expect(pattern?.suppressed).toBe(true);
    expect(pattern?.reason).toBe('two_days_not_useful');
    expect(result.suppressed).toEqual(['pattern']);
    expect(result.useful).toEqual(['event']);
  });

  it('does not suppress when one of the two consecutive days also got a useful rating', () => {
    const result = aggregate([
      rated('2026-12-28', 'pattern', 'not_useful'),
      rated('2026-12-29', 'pattern', 'not_useful'),
      rated('2026-12-29', 'pattern', 'useful'),
    ]);

    expect(result.templates.find((item) => item.template === 'pattern')?.suppressed).toBe(false);
    expect(result.suppressed).toEqual([]);
    expect(result.useful).toEqual(['pattern']);
  });

  it('does not suppress on a single day of not_useful', () => {
    const result = aggregate([rated('2026-12-29', 'quote', 'not_useful')]);
    expect(result.suppressed).toEqual([]);
    expect(result.templates.find((item) => item.template === 'quote')?.reason).toBeNull();
  });

  it('does not suppress when the two not_useful days are not consecutive', () => {
    const result = aggregate([rated('2026-12-27', 'quote', 'not_useful'), rated('2026-12-29', 'quote', 'not_useful')]);
    expect(result.suppressed).toEqual([]);
  });

  it('does not suppress when a useful rating on a later day ends the streak', () => {
    const result = aggregate([
      rated('2026-12-27', 'quote', 'not_useful'),
      rated('2026-12-28', 'quote', 'not_useful'),
      rated('2026-12-29', 'quote', 'useful'),
    ]);
    expect(result.suppressed).toEqual([]);
    expect(result.useful).toEqual(['quote']);
  });

  it('suppresses a template permanently once it was marked dont_show_again, even outside the window', () => {
    const result = aggregate([rated('2026-11-20', 'pattern', 'dont_show_again'), rated('2026-12-30', 'event', 'useful')]);

    const pattern = result.templates.find((item) => item.template === 'pattern');
    expect(pattern?.suppressed).toBe(true);
    expect(pattern?.reason).toBe('dont_show_again');
    expect(pattern?.counts).toEqual({ useful: 0, not_useful: 0, dont_show_again: 0 });
    expect(result.suppressed).toEqual(['pattern']);
  });

  it('lifts a dont_show_again once the card is rated useful later', () => {
    const judged = rated('2026-11-20', 'pattern', 'dont_show_again', 'c-2026-11-20-01');
    const changed = { ...rated('2026-12-29', 'pattern', 'useful', 'c-2026-11-20-01'), at: '2026-12-29T23:58:00.000Z' };

    const result = aggregate([judged, changed]);

    expect(result.suppressed).toEqual([]);
    expect(result.useful).toEqual(['pattern']);
  });

  it('aggregates a template the Agent named itself like the built-in ones', () => {
    const result = aggregate([
      rated('2026-12-28', 'meeting-grid', 'not_useful'),
      rated('2026-12-29', 'meeting-grid', 'not_useful'),
    ]);
    expect(result.suppressed).toEqual(['meeting-grid']);
    expect(result.templates.map((item) => item.template)).toContain('meeting-grid');
  });

  it('lets suppression win over a useful rating on another card of the same template', () => {
    const result = aggregate([
      rated('2026-12-20', 'quote', 'dont_show_again'),
      rated('2026-12-30', 'quote', 'useful'),
    ]);
    expect(result.suppressed).toEqual(['quote']);
    expect(result.useful).toEqual([]);
  });

  it('only looks forward from the seven day window: feedback after today does not count', () => {
    const result = aggregate([rated('2026-12-31', 'pattern', 'dont_show_again')]);
    expect(result.suppressed).toEqual([]);
  });

  it('shifts a day string across month and year boundaries', () => {
    expect(shiftDay('2026-12-30', -6)).toBe('2026-12-24');
    expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftDay('2026-02-28', 1)).toBe('2026-03-01');
    expect(() => shiftDay('today', 1)).toThrow(/day/);
  });
});

describe('PREFERENCES.md (docs/04 §7.5, §7.7 feedback code owns this file)', () => {
  it('renders the 卡片偏好 section with the unwanted and the useful template lists', () => {
    const result = aggregate([
      rated('2026-12-28', 'pattern', 'not_useful'),
      rated('2026-12-29', 'pattern', 'not_useful'),
      rated('2026-12-20', 'quote', 'dont_show_again'),
      rated('2026-12-30', 'event', 'useful'),
      rated('2026-12-30', 'day', 'useful'),
    ]);

    expect(preferencesLines(result)).toEqual([
      '- 用户不想要的卡片类型：pattern（连续 2 天没用）、quote（不再推）',
      '- 用户标记有用的卡片类型：day、event',
      '- 统计窗口：2026-12-24 至 2026-12-30（最近 7 天）',
    ]);

    expect(renderPreferencesFile(result)).toBe(
      [
        '# 偏好',
        '',
        `## ${PREFERENCES_CARD_SECTION}`,
        '',
        '- 用户不想要的卡片类型：pattern（连续 2 天没用）、quote（不再推）',
        '- 用户标记有用的卡片类型：day、event',
        '- 统计窗口：2026-12-24 至 2026-12-30（最近 7 天）',
        '',
      ].join('\n'),
    );
  });

  it('says none explicitly instead of leaving the lines out', () => {
    const result = aggregate([]);
    expect(preferencesLines(result)).toEqual([
      '- 用户不想要的卡片类型：（无）',
      '- 用户标记有用的卡片类型：（无）',
      '- 统计窗口：2026-12-24 至 2026-12-30（最近 7 天）',
    ]);
  });

  it('writes the section into PREFERENCES.md, logs the refresh and returns the aggregate', () => {
    const memory: MemoryStore = createMemoryStore({ dir: join(dir, 'memory') });
    const log = createLogger({ dir: join(dir, 'logs') });
    db.insertFeedback(rated('2026-12-28', 'pattern', 'not_useful'));
    db.insertFeedback(rated('2026-12-29', 'pattern', 'not_useful'));
    db.insertFeedback(rated('2026-12-30', 'suggestion', 'useful'));

    const result = refreshPreferences({ db, memory, today: TODAY, log });

    expect(result.suppressed).toEqual(['pattern']);
    expect(result.useful).toEqual(['suggestion']);
    const text = readFileSync(join(dir, 'memory', 'PREFERENCES.md'), 'utf8');
    expect(text).toContain('## 卡片偏好');
    expect(text).toContain('- 用户不想要的卡片类型：pattern（连续 2 天没用）');
    expect(text).toContain('- 用户标记有用的卡片类型：suggestion');

    const lines = readFileSync(join(dir, 'logs', `${TODAY}.log`), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    const refreshed = lines.find((line) => line.event === 'preferences.refreshed');
    expect(refreshed).toMatchObject({ today: TODAY, suppressed: ['pattern'], useful: ['suggestion'] });
  });

  it('keeps PREFERENCES.md under its cap even when the list of suppressed templates grows', () => {
    const memory = createMemoryStore({ dir: join(dir, 'tight'), limits: { PREFERENCES: 60 } });
    for (const template of ['pattern', 'quote', 'day', 'event', 'question', 'suggestion', 'meeting-grid']) {
      db.insertFeedback(rated('2026-12-20', template, 'dont_show_again'));
    }

    refreshPreferences({ db, memory, today: TODAY });

    const text = readFileSync(join(dir, 'tight', 'PREFERENCES.md'), 'utf8');
    expect([...text].length).toBeLessThanOrEqual(60);
    expect(text).toContain('# 偏好');
  });
});
