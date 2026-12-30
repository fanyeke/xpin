/**
 * Feedback aggregation (docs/04 §7.7): the last 7 days of card ratings, grouped by template, decide
 * which templates the Agent should stop writing. PREFERENCES.md is written only from here; the model
 * never patches it.
 */

import type { XpinDb } from '../db.ts';
import type { Logger } from '../log.ts';
import type { FeedbackRecord } from '../types.ts';
import { PREFERENCES_CARD_SECTION, type MemoryStore } from './store.ts';

export { PREFERENCES_CARD_SECTION };

export const PREFERENCES_WINDOW_DAYS = 7;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type FeedbackCounts = { useful: number; not_useful: number; dont_show_again: number };

export type TemplatePreference = {
  template: string;
  /** Counts inside the 7-day window. */
  counts: FeedbackCounts;
  /** Per day counts inside the window, so the two-day rule is visible. */
  days: Record<string, FeedbackCounts>;
  suppressed: boolean;
  reason: 'dont_show_again' | 'two_days_not_useful' | null;
};

export type FeedbackAggregate = {
  /** First day of the window (inclusive). */
  from: string;
  /** Last day of the window (inclusive): the day the aggregate is computed for. */
  to: string;
  windowDays: number;
  templates: TemplatePreference[];
  /** Templates to stop writing, sorted. */
  suppressed: string[];
  /** Templates the user marked useful in the window and that are not suppressed, sorted. */
  useful: string[];
};

/** Pure calendar arithmetic on YYYY-MM-DD strings; UTC keeps it free of daylight saving shifts. */
export function shiftDay(day: string, delta: number): string {
  if (!DAY_PATTERN.test(day)) throw new Error(`day must be YYYY-MM-DD, got ${JSON.stringify(day)}`);
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const shifted = new Date(Date.UTC(year, month - 1, date + delta));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const emptyCounts = (): FeedbackCounts => ({ useful: 0, not_useful: 0, dont_show_again: 0 });

function add(counts: FeedbackCounts, value: FeedbackRecord['value']): void {
  counts[value] += 1;
}

/** The latest rating per card is the one that counts; a changed mind is not two ratings. */
function latestPerCard(feedback: FeedbackRecord[]): FeedbackRecord[] {
  const latest = new Map<string, FeedbackRecord>();
  for (const record of feedback) {
    const current = latest.get(record.cardId);
    if (current === undefined || Date.parse(record.at) >= Date.parse(current.at)) latest.set(record.cardId, record);
  }
  return [...latest.values()];
}

export function aggregateFeedback(input: {
  feedback: FeedbackRecord[];
  today: string;
  windowDays?: number;
}): FeedbackAggregate {
  const windowDays = input.windowDays ?? PREFERENCES_WINDOW_DAYS;
  const from = shiftDay(input.today, -(windowDays - 1));
  const to = input.today;
  // Rows dated after the reference day are not history yet.
  const history = latestPerCard(input.feedback.filter((record) => record.day <= to));

  const byTemplate = new Map<string, TemplatePreference>();
  const entry = (template: string): TemplatePreference => {
    const existing = byTemplate.get(template);
    if (existing !== undefined) return existing;
    const created: TemplatePreference = { template, counts: emptyCounts(), days: {}, suppressed: false, reason: null };
    byTemplate.set(template, created);
    return created;
  };

  for (const record of history) {
    const inWindow = record.day >= from;
    // dont_show_again is permanent, whatever the day of the rating.
    const permanent = record.value === 'dont_show_again';
    if (!inWindow && !permanent) continue;
    const template = entry(record.category);
    if (permanent) {
      template.suppressed = true;
      template.reason = 'dont_show_again';
    }
    if (!inWindow) continue;
    add(template.counts, record.value);
    const day = (template.days[record.day] ??= emptyCounts());
    add(day, record.value);
  }

  for (const template of byTemplate.values()) {
    if (template.reason === 'dont_show_again') continue;
    const rated = Object.keys(template.days).sort();
    const latestDay = rated[rated.length - 1];
    if (latestDay === undefined) continue;
    const todayCounts = template.days[latestDay]!;
    const previous = template.days[shiftDay(latestDay, -1)];
    const twoDays =
      todayCounts.useful === 0 &&
      todayCounts.not_useful >= 1 &&
      previous !== undefined &&
      previous.useful === 0 &&
      previous.not_useful >= 1;
    if (twoDays) {
      template.suppressed = true;
      template.reason = 'two_days_not_useful';
    }
  }

  const templates = [...byTemplate.values()].sort((a, b) => (a.template < b.template ? -1 : a.template > b.template ? 1 : 0));
  return {
    from,
    to,
    windowDays,
    templates,
    suppressed: templates.filter((item) => item.suppressed).map((item) => item.template),
    useful: templates.filter((item) => !item.suppressed && item.counts.useful > 0).map((item) => item.template),
  };
}

const REASON_LABELS: Record<string, string> = {
  dont_show_again: '不再推',
  two_days_not_useful: '连续 2 天没用',
};

/**
 * The two lists the card prompt repeats back to the model, plus the window they were computed over.
 * The prompt and PREFERENCES.md both render from here so they cannot drift apart.
 */
export function preferencesLines(aggregate: FeedbackAggregate): string[] {
  const unwanted =
    aggregate.templates
      .filter((item) => item.suppressed)
      .map((item) => `${item.template}（${REASON_LABELS[item.reason ?? ''] ?? '不想要'}）`)
      .join('、') || '（无）';
  const useful = aggregate.useful.join('、') || '（无）';
  return [
    `- 用户不想要的卡片类型：${unwanted}`,
    `- 用户标记有用的卡片类型：${useful}`,
    `- 统计窗口：${aggregate.from} 至 ${aggregate.to}（最近 ${aggregate.windowDays} 天）`,
  ];
}

export function renderPreferencesFile(aggregate: FeedbackAggregate): string {
  return `# 偏好\n\n## ${PREFERENCES_CARD_SECTION}\n\n${preferencesLines(aggregate).join('\n')}\n`;
}

/** Aggregates the stored feedback for `today` and rewrites the 卡片偏好 section of PREFERENCES.md. */
export function refreshPreferences(input: { db: XpinDb; memory: MemoryStore; today: string; log?: Logger }): FeedbackAggregate {
  const aggregate = aggregateFeedback({ feedback: input.db.listFeedback(), today: input.today });
  const outcome = input.memory.applyPatch(
    {
      file: 'PREFERENCES.md',
      op: 'replace_section',
      section: PREFERENCES_CARD_SECTION,
      text: preferencesLines(aggregate).join('\n'),
    },
    { source: 'feedback' },
  );
  input.log?.info('preferences.refreshed', {
    today: input.today,
    from: aggregate.from,
    to: aggregate.to,
    suppressed: aggregate.suppressed,
    useful: aggregate.useful,
    applied: outcome.applied,
    truncated: outcome.truncated,
    charsAfter: outcome.charsAfter,
  });
  return aggregate;
}
