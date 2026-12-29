/**
 * The card pipeline (docs/04 §7.x.2): one day of transcript in, cards out, in two model calls.
 * Call 1 extracts events, call 2 writes cards from those events — kept separate so a bad day can be
 * diagnosed as an extraction problem or a writing problem without re-running both.
 */

import type { XpinDb } from '../db.ts';
import type { Logger } from '../log.ts';
import { buildDayTimeline, groupByHour } from '../timeline/day-timeline.ts';
import type { CardRecord, RunRecord } from '../types.ts';
import { parseEvents, parseGenerationCards, type AgentEvent, type DroppedCard, type TimelineSegment } from './cards.ts';
import { extractJson, type LlmClient, type LlmMessage, type LlmUsage } from './llm.ts';
import { buildCardsMessages, buildExtractMessages, buildHourlySummaryMessages, type HourSummary } from './prompts.ts';
import { sanitizeCardHtml, type DegradeReason } from './sanitize.ts';

/** docs/04 §7.2: over 3 万 token a day gets hour summaries first; under it the extractor reads the day. */
export const SUMMARY_THRESHOLD_TOKENS = 30_000;

/** Chinese speech runs about 0.85 tokens per character (docs/04 §7.x.1: 5–6 万字 ≈ 4–6 万 token). */
const TOKENS_PER_CHAR = 0.85;

const MAX_SUMMARY_CHARS = 300;

export type ModelPricing = {
  /** Price per million prompt tokens. */
  promptPerMTok: number;
  /** Price per million completion tokens. */
  completionPerMTok: number;
};

export type CardPipelineDeps = {
  db: XpinDb;
  llm: LlmClient;
  log: Logger;
  now?: () => Date;
  /** Placeholder for the injected memory files (docs/04 §7.5); empty in v0.1.4. */
  memory?: string;
  /** Optional price table; without it the run's cost stays unknown (`null`). */
  pricing?: ModelPricing;
};

export type AgentStage = 'summary' | 'extract' | 'cards';

export type AgentCallRecord = {
  stage: AgentStage;
  model: string;
  attempts: number;
  durationMs: number;
  usage: LlmUsage | null;
};

export type DegradedCard = { cardId: string; reason: DegradeReason; removed: string[] };

export type GenerateResult = {
  day: string;
  cards: CardRecord[];
  events: AgentEvent[];
  run: RunRecord;
  calls: AgentCallRecord[];
  dropped: DroppedCard[];
  degraded: DegradedCard[];
};

export type GenerateOptions = { force?: boolean };

export type CardPipeline = {
  generate(day: string, options?: GenerateOptions): Promise<GenerateResult>;
};

export class DayEmptyError extends Error {
  constructor(day: string) {
    super(`no transcript for ${day}`);
    this.name = 'DayEmptyError';
  }
}

export class AlreadyGeneratedError extends Error {
  constructor(day: string) {
    super(`${day} already has cards`);
    this.name = 'AlreadyGeneratedError';
  }
}

export function estimateTokens(text: string): number {
  const chars = text.replace(/\s+/g, '').length;
  return Math.ceil(chars * TOKENS_PER_CHAR);
}

function totalTokens(calls: AgentCallRecord[]): number | null {
  if (calls.length === 0) return null;
  // One call without usage makes the day's total unknown; reporting a partial sum would look exact.
  if (calls.some((call) => call.usage === null)) return null;
  return calls.reduce((sum, call) => sum + (call.usage?.totalTokens ?? 0), 0);
}

function totalCost(calls: AgentCallRecord[], pricing: ModelPricing | undefined): number | null {
  if (pricing === undefined || calls.length === 0) return null;
  if (calls.some((call) => call.usage === null)) return null;
  const amount = calls.reduce((sum, call) => {
    const usage = call.usage!;
    return sum + (usage.promptTokens * pricing.promptPerMTok + usage.completionTokens * pricing.completionPerMTok) / 1_000_000;
  }, 0);
  return Math.round(amount * 1_000_000) / 1_000_000;
}

function readSummaries(raw: unknown): HourSummary[] {
  const payload = raw as { hours?: unknown } | null;
  const list = Array.isArray(payload?.hours) ? (payload!.hours as unknown[]) : [];
  const summaries: HourSummary[] = [];
  for (const entry of list) {
    const item = entry as { hour?: unknown; summary?: unknown } | null;
    const hour = Number(item?.hour);
    const summary = typeof item?.summary === 'string' ? item.summary.replace(/\s+/g, ' ').trim() : '';
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || summary === '') continue;
    summaries.push({ hour, summary: summary.slice(0, MAX_SUMMARY_CHARS) });
  }
  return summaries.sort((a, b) => a.hour - b.hour);
}

export function createCardPipeline(deps: CardPipelineDeps): CardPipeline {
  const now = deps.now ?? ((): Date => new Date());
  const memory = deps.memory ?? '';

  return {
    async generate(day, options = {}) {
      const segments = deps.db.listDaySegments(day);
      const utterances = deps.db.listDayUtterances(day);
      const timeline = buildDayTimeline({ day, segments, utterances });
      if (timeline.utterances.length === 0) throw new DayEmptyError(day);
      if (options.force !== true && deps.db.listDayCards(day).length > 0) throw new AlreadyGeneratedError(day);

      const started = now().toISOString();
      const runId = deps.db.insertRun({ day, started, status: 'running' });
      const calls: AgentCallRecord[] = [];

      const ask = async (stage: AgentStage, messages: LlmMessage[]): Promise<string> => {
        const startedAt = Date.now();
        const response = await deps.llm({ messages });
        calls.push({
          stage,
          model: response.model,
          attempts: response.attempts,
          durationMs: Date.now() - startedAt,
          usage: response.usage,
        });
        return response.text;
      };

      try {
        const hours = groupByHour(timeline.utterances);
        const segmentMap = new Map<string, TimelineSegment>(
          segments.map((segment) => [segment.id, { id: segment.id, startedAt: segment.startedAt, durationMs: segment.durationMs }]),
        );
        const dayText = timeline.utterances.map((utterance) => utterance.text).join('');
        const summaries: HourSummary[] =
          estimateTokens(dayText) > SUMMARY_THRESHOLD_TOKENS
            ? readSummaries(extractJson(await ask('summary', buildHourlySummaryMessages({ day, hours }))))
            : [];

        const extracted = parseEvents(extractJson(await ask('extract', buildExtractMessages({ day, hours, gaps: timeline.gaps }))), {
          day,
          segments: segmentMap,
          utteranceIds: new Set(timeline.utterances.map((utterance) => utterance.id)),
        });
        if (extracted.events.length === 0) deps.log.warn('agent.no_events', { day, runId });

        const utteranceById = new Map(timeline.utterances.map((utterance) => [utterance.id, { segmentId: utterance.segmentId, offsetMs: utterance.offsetMs, text: utterance.text }]));
        const utteranceLocations = new Map(timeline.utterances.map((utterance) => [utterance.id, { segmentId: utterance.segmentId, offsetMs: utterance.offsetMs }]));
        // The card stage never sees the timeline, so each event carries the clips it can cite.
        const eventsForPrompt = extracted.events.map((event) => ({
          ...event,
          clips: event.evidenceUtteranceIds
            .map((utteranceId) => utteranceById.get(utteranceId))
            .filter((found): found is { segmentId: string; offsetMs: number; text: string } => found !== undefined)
            .slice(0, 3)
            .map((found) => ({ segmentId: found.segmentId, offsetMs: found.offsetMs, quote: found.text })),
        }));

        const generated = parseGenerationCards(
          extractJson(
            await ask(
              'cards',
              buildCardsMessages({ day, events: eventsForPrompt, summaries, memory }),
            ),
          ),
          { day, events: extracted.events, alias: extracted.alias, segments: segmentMap, utterances: utteranceLocations },
        );

        const createdAt = now().toISOString();
        const cards: CardRecord[] = [];
        const degraded: DegradedCard[] = [];
        for (const [index, parsed] of generated.cards.entries()) {
          const id = `c-${day}-${String(index + 1).padStart(2, '0')}`;
          const sanitized = sanitizeCardHtml({ html: parsed.html, title: parsed.title, classes: parsed.classes });
          if (sanitized.degraded !== 'none') {
            degraded.push({ cardId: id, reason: sanitized.degraded, removed: sanitized.removed });
          }
          cards.push({
            id,
            day,
            template: parsed.template,
            title: parsed.title,
            html: sanitized.html,
            eventIds: parsed.eventIds,
            evidence: parsed.evidence,
            feedback: null,
            createdAt,
            runId,
          });
        }

        deps.db.replaceDayCards(day, cards);

        const tokens = totalTokens(calls);
        const cost = totalCost(calls, deps.pricing);
        const finished = now().toISOString();
        deps.db.finishRun(runId, { finished, tokens, cost, status: 'done', error: null, stage: 'done', calls });
        const run: RunRecord = {
          id: runId,
          day,
          started,
          finished,
          tokens,
          cost,
          status: 'done',
          stage: 'done',
          error: null,
          calls,
        };

        deps.log.info('agent.run', {
          day,
          runId,
          status: 'done',
          cards: cards.length,
          events: extracted.events.length,
          dropped: generated.dropped,
          degraded,
          tokens,
          cost,
          durationMs: calls.reduce((sum, call) => sum + call.durationMs, 0),
          calls,
        });

        return {
          day,
          cards,
          events: extracted.events,
          run,
          calls,
          dropped: generated.dropped,
          degraded,
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const finished = now().toISOString();
        deps.db.finishRun(runId, { finished, tokens: totalTokens(calls), cost: totalCost(calls, deps.pricing), status: 'failed', error: reason });
        deps.log.error('agent.run_failed', {
          day,
          runId,
          reason,
          durationMs: calls.reduce((sum, call) => sum + call.durationMs, 0),
          calls,
        });
        throw error;
      }
    },
  };
}
