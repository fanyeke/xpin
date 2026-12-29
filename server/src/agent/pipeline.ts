/**
 * The card pipeline (docs/04 §7.x.2): one day of transcript in, cards out, in two model calls, then
 * a third call that patches the long-term memory files (docs/04 §7.6). Call 1 extracts events, call
 * 2 writes cards from those events — kept separate so a bad day can be diagnosed as an extraction
 * problem or a writing problem without re-running both.
 */

import type { XpinDb } from '../db.ts';
import type { Logger } from '../log.ts';
import { localDay } from '../log.ts';
import { preferencesLines, refreshPreferences } from '../memory/preferences.ts';
import { canonicalFile, charCount, parseMemoryPatches, type MemoryPatchOutcome, type MemoryStore } from '../memory/store.ts';
import { buildDayTimeline, groupByHour } from '../timeline/day-timeline.ts';
import type { CardRecord, RunCall, RunRecord, RunStage } from '../types.ts';
import { parseEvents, parseGenerationCards, type AgentEvent, type DroppedCard, type TimelineSegment } from './cards.ts';
import { extractJson, type LlmClient, type LlmMessage, type LlmUsage } from './llm.ts';
import { buildCardsMessages, buildExtractMessages, buildHourlySummaryMessages, buildMemoryMessages, type HourSummary } from './prompts.ts';
import { sanitizeCardHtml, type DegradeReason } from './sanitize.ts';

/** docs/04 §7.2: over 3 万 token a day gets hour summaries first; under it the extractor reads the day. */
export const SUMMARY_THRESHOLD_TOKENS = 30_000;

/** Chinese speech runs about 0.85 tokens per character (docs/04 §7.x.1: 5–6 万字 ≈ 4–6 万 token). */
const TOKENS_PER_CHAR = 0.85;

const MAX_SUMMARY_CHARS = 300;

/** Files the model may patch; PREFERENCES.md is owned by feedback aggregation (docs/04 §7.6). */
const PATCHABLE_MEMORY_FILES = ['USER', 'PEOPLE', 'PROJECTS', 'PATTERNS'] as const;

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
  /** The five memory files of docs/04 §7.5; read for the prompt and patched after the cards. */
  memory: MemoryStore;
  now?: () => Date;
  /** Optional price table; without it the run's cost stays unknown (`null`). */
  pricing?: ModelPricing;
};

export type AgentStage = 'summary' | 'extract' | 'cards' | 'memory';

export type AgentCallRecord = {
  stage: AgentStage;
  model: string;
  attempts: number;
  durationMs: number;
  usage: LlmUsage | null;
};

export type DegradedCard = { cardId: string; reason: DegradeReason; removed: string[] };

/** A card of a suppressed template that the deterministic post-filter dropped or had to keep. */
export type SuppressedCard = {
  index: number;
  template: string;
  /** Highest salience among the events the card cites. */
  salience: number;
  mark?: 'suppressed_kept';
};

export type GenerateResult = {
  day: string;
  cards: CardRecord[];
  events: AgentEvent[];
  run: RunRecord;
  calls: AgentCallRecord[];
  dropped: DroppedCard[];
  degraded: DegradedCard[];
  suppressed: { templates: string[]; dropped: SuppressedCard[]; kept: SuppressedCard[] };
  memoryPatches: MemoryPatchOutcome[];
};

export type GenerateOptions = {
  force?: boolean;
  /** Run row created by the async endpoint; the pipeline adopts it and marks it running. */
  runId?: number;
};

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

/**
 * The day's segments vanished while the run was in flight (docs/04 §7.9 retention). The message is
 * the run's error code: a run that outlives its day must never write its cards back.
 */
export class DayDeletedError extends Error {
  constructor() {
    super('day_deleted');
    this.name = 'DayDeletedError';
  }
}

/**
 * The extractor found nothing worth a card (docs/04 §7.4: salience ≥ 4 or repeated across days).
 * The message is the run's error code: the card stage has no material, so it is not called and the
 * day's existing cards stay as they are.
 */
export class NoEventsError extends Error {
  constructor() {
    super('no_events');
    this.name = 'NoEventsError';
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
  let amount = 0;
  for (const call of calls) {
    const usage = call.usage;
    // A call with no usage, or with a split the provider never sent, cannot be priced: the price
    // is unknown, not zero.
    if (usage === null || usage.promptTokens === null || usage.completionTokens === null) return null;
    amount += (usage.promptTokens * pricing.promptPerMTok + usage.completionTokens * pricing.completionPerMTok) / 1_000_000;
  }
  return Math.round(amount * 1_000_000) / 1_000_000;
}

/** One call as the run row records it: a split we do not know stays unknown, never a zero. */
function runCalls(calls: AgentCallRecord[]): RunCall[] {
  return calls.map((call) => {
    const usage = call.usage;
    return {
      stage: call.stage,
      model: call.model,
      attempts: call.attempts,
      durationMs: call.durationMs,
      usage:
        usage === null || usage.promptTokens === null || usage.completionTokens === null
          ? null
          : { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, totalTokens: usage.totalTokens },
    };
  });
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
  const memory = deps.memory;

  return {
    async generate(day, options = {}) {
      const started = now().toISOString();
      const calls: AgentCallRecord[] = [];
      let runId = options.runId;

      try {
        const segments = deps.db.listDaySegments(day);
        const utterances = deps.db.listDayUtterances(day);
        const timeline = buildDayTimeline({ day, segments, utterances });
        if (timeline.utterances.length === 0) throw new DayEmptyError(day);
        if (options.force !== true && deps.db.listDayCards(day).length > 0) throw new AlreadyGeneratedError(day);

        // A run the async endpoint already queued is adopted; otherwise one is created here.
        if (runId === undefined) {
          runId = deps.db.insertRun({ day, started, status: 'running', stage: null });
        } else {
          deps.db.markRunRunning(runId);
        }
        const activeRunId = runId;

        const ask = async (stage: AgentStage, messages: LlmMessage[]): Promise<string> => {
          deps.db.setRunStage(activeRunId, stage);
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
        if (extracted.events.length === 0) throw new NoEventsError();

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

        // Feedback decides what the user does not want; the same list goes to the prompt and the
        // deterministic filter below, and PREFERENCES.md is refreshed from it (docs/04 §7.7).
        const aggregate = refreshPreferences({ db: deps.db, memory, today: localDay(now()), log: deps.log });
        const memoryFiles = PATCHABLE_MEMORY_FILES.map((file) => ({ file: `${file}.md`, content: memory.read(file) }));
        const memoryText = memoryFiles.map((item) => `--- ${item.file} ---\n${item.content.trim()}`).join('\n\n');

        const generated = parseGenerationCards(
          extractJson(
            await ask(
              'cards',
              buildCardsMessages({
                day,
                events: eventsForPrompt,
                summaries,
                memory: memoryText,
                preferences: preferencesLines(aggregate),
                suppressed: aggregate.suppressed,
              }),
            ),
          ),
          { day, events: extracted.events, alias: extracted.alias, segments: segmentMap, utterances: utteranceLocations },
        );

        const eventById = new Map(extracted.events.map((event) => [event.id, event]));
        const suppressedTemplates = new Set(aggregate.suppressed);
        const cardSalience = (eventIds: string[]): number =>
          Math.max(0, ...eventIds.map((eventId) => eventById.get(eventId)?.salience ?? 0));
        const candidates = generated.cards.map((card, index) => ({
          card,
          index,
          salience: cardSalience(card.eventIds),
          suppressed: suppressedTemplates.has(card.template),
        }));
        // A suppressed template survives only when its events are salient; never empty the day for it.
        const dropCandidates = candidates.filter((item) => item.suppressed && item.salience < 4);
        const keepAll = candidates.length - dropCandidates.length < 3;
        const droppedSuppressed: SuppressedCard[] = keepAll
          ? []
          : dropCandidates.map((item) => ({ index: item.index, template: item.card.template, salience: item.salience }));
        const keptSuppressed: SuppressedCard[] = keepAll
          ? dropCandidates.map((item) => ({ index: item.index, template: item.card.template, salience: item.salience, mark: 'suppressed_kept' }))
          : [];
        const droppedIndexes = new Set(droppedSuppressed.map((item) => item.index));
        const keptCards = candidates.filter((item) => !droppedIndexes.has(item.index));

        const createdAt = now().toISOString();
        const cards: CardRecord[] = [];
        const degraded: DegradedCard[] = [];
        for (const [position, item] of keptCards.entries()) {
          const parsed = item.card;
          const id = `c-${day}-${String(position + 1).padStart(2, '0')}`;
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
            runId: activeRunId,
          });
        }

        // A model call takes minutes, so the day can be deleted (v0.1.8 retention) while we wait on it.
        // Writing the cards back would show text of audio the user already deleted, so give the run up.
        if (deps.db.listDaySegments(day).length === 0) throw new DayDeletedError();
        deps.db.replaceDayCards(day, cards);

        // docs/04 §7.6: the memory patch is the third call, and it must never cost us the day.
        const memoryPatches: MemoryPatchOutcome[] = [];
        try {
          const reply = await ask(
            'memory',
            buildMemoryMessages({
              day,
              files: memoryFiles,
              events: eventsForPrompt,
              cards: cards.map((card) => ({ id: card.id, template: card.template, title: card.title, eventIds: card.eventIds })),
            }),
          );
          const parsedPatches = parseMemoryPatches(extractJson(reply));
          for (const patch of parsedPatches.patches) {
            deps.log.info('memory.patch_before', {
              day,
              runId: activeRunId,
              file: canonicalFile(patch.file) ?? patch.file,
              op: patch.op,
              section: patch.section,
              chars: charCount(patch.text),
            });
            const outcome = memory.applyPatch(patch, { source: 'llm' });
            memoryPatches.push(outcome);
            deps.log.info('memory.patch_after', { day, runId: activeRunId, ...outcome });
          }
          if (parsedPatches.rejected.length > 0) {
            deps.log.warn('memory.patch_rejected', { day, runId: activeRunId, rejected: parsedPatches.rejected });
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          deps.log.warn('memory.patch_failed', { day, runId: activeRunId, reason });
        }

        const suppressed = { templates: aggregate.suppressed, dropped: droppedSuppressed, kept: keptSuppressed };

        const tokens = totalTokens(calls);
        const cost = totalCost(calls, deps.pricing);
        const finished = now().toISOString();
        const recorded = runCalls(calls);
        deps.db.finishRun(activeRunId, { finished, tokens, cost, status: 'done', error: null, stage: 'done', calls: recorded });
        const run: RunRecord = {
          id: activeRunId,
          day,
          started,
          finished,
          tokens,
          cost,
          status: 'done',
          stage: 'done',
          error: null,
          calls: recorded,
        };

        deps.log.info('agent.run', {
          day,
          runId: activeRunId,
          status: 'done',
          cards: cards.length,
          events: extracted.events.length,
          dropped: generated.dropped,
          degraded,
          suppressed,
          memoryPatches,
          preferences: { suppressed: aggregate.suppressed, useful: aggregate.useful },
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
          suppressed,
          memoryPatches,
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (runId !== undefined) {
          const finished = now().toISOString();
          deps.db.finishRun(runId, {
            finished,
            tokens: totalTokens(calls),
            cost: totalCost(calls, deps.pricing),
            status: 'failed',
            error: reason,
            calls: runCalls(calls),
          });
          deps.log.error('agent.run_failed', {
            day,
            runId,
            reason,
            durationMs: calls.reduce((sum, call) => sum + call.durationMs, 0),
            calls,
          });
        }
        throw error;
      }
    },
  };
}
