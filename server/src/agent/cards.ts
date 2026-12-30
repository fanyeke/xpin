/**
 * The boundary between model output and our domain types (docs/04 §3 Card / Event). The model writes
 * JSON as text, so everything it returns is untrusted: unknown segments, impossible offsets, runaway
 * strings and missing citations are normalised or dropped here, never deeper in the pipeline.
 */

import { SHELL_CLASSES } from './sanitize.ts';

export const DEFAULT_EVIDENCE_MS = 15_000;
export const MAX_CARDS_PER_DAY = 12;
export const MAX_TITLE_CHARS = 20;
export const MAX_EVENT_SUMMARY_CHARS = 80;
export const MAX_EVENTS_PER_DAY = 60;
export const MAX_EVIDENCE_PER_CARD = 5;
export const MAX_QUOTE_CHARS = 120;

/** A template name is lowercase letters and hyphens; v0.1.4 lets the Agent name its own (§7.4). */
const TEMPLATE_NAME = /^[a-z]+(-[a-z]+)*$/;
const CLASS_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const MIN_WINDOW_MS = 1000;

const EVENT_KINDS = new Set(['talk', 'task', 'decision', 'promise', 'complaint', 'monologue', 'interruption', 'playback-suspect']);

export type TimelineSegment = { id: string; startedAt: string; durationMs: number };

export type Evidence = {
  /** Absolute time of the first playable millisecond; derived from segment + offset, never invented. */
  start: string;
  /** Absolute time where playback stops. */
  end: string;
  segmentId: string;
  offsetMs: number;
  quote?: string;
};

export type EventKind = 'talk' | 'task' | 'decision' | 'promise' | 'complaint' | 'monologue' | 'interruption' | 'playback-suspect';

export type AgentEvent = {
  id: string;
  day: string;
  start: string;
  end: string;
  kind: EventKind;
  title: string;
  summary: string;
  salience: number;
  quotes: string[];
  evidenceUtteranceIds: string[];
};

export type ParsedCard = {
  template: string;
  title: string;
  html: string;
  /** Class names the card declares for a template of its own; the sanitizer allowlists them. */
  classes: string[];
  eventIds: string[];
  evidence: Evidence[];
};

export type EventContext = {
  day: string;
  segments: Map<string, TimelineSegment>;
  /** Utterance ids on the timeline; when present, cited utterance ids outside it are dropped. */
  utteranceIds?: Set<string>;
};

/** Where an utterance sits on the timeline; lets a card cite a sentence instead of a segment. */
export type UtteranceLocation = { segmentId: string; offsetMs: number };

export type CardContext = {
  day: string;
  events: AgentEvent[];
  /** Raw event id the model used -> our day-qualified id. */
  alias: Map<string, string>;
  segments: Map<string, TimelineSegment>;
  /** Utterance id -> its segment and offset, so citations by sentence still resolve to audio. */
  utterances?: Map<string, UtteranceLocation>;
};

export type DroppedCard = { index: number; reason: string };

export function isTemplateName(value: string): boolean {
  return value.length <= 40 && TEMPLATE_NAME.test(value);
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** Cuts by Unicode code point: slicing utf-16 units can leave half a surrogate pair behind. */
function truncate(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value);
  return undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Offset is bounded so that at least one second of the segment is always left to hear. */
export function clampOffset(offsetMs: number, durationMs: number): number {
  return clamp(Math.round(offsetMs), 0, Math.max(0, durationMs - MIN_WINDOW_MS));
}

function readWindow(raw: Record<string, unknown>, segment: TimelineSegment, offsetMs: number): number {
  const available = Math.max(MIN_WINDOW_MS, segment.durationMs - offsetMs);
  const requested = asNumber(raw.durationMs) ?? DEFAULT_EVIDENCE_MS;
  return clamp(Math.round(requested), MIN_WINDOW_MS, available);
}

/**
 * Turns the extractor's events into typed rows with day-qualified ids, dropping anything that cannot
 * be heard: an event without a segment on the timeline is not evidence, it is a guess.
 */
export function parseEvents(raw: unknown, context: EventContext): { events: AgentEvent[]; alias: Map<string, string> } {
  const payload = asObject(raw);
  const list = Array.isArray(raw) ? raw : payload === undefined ? [] : asStringOrArray(payload.events);
  const events: AgentEvent[] = [];
  const alias = new Map<string, string>();

  for (const entry of list) {
    const item = asObject(entry);
    if (item === undefined) continue;
    const segmentId = asText(item.segmentId);
    const segment = context.segments.get(segmentId);
    if (segment === undefined) continue;

    const title = asText(item.title ?? item.what);
    if (title === '') continue;

    const offsetMs = clampOffset(asNumber(item.offsetMs) ?? 0, segment.durationMs);
    const startMs = Date.parse(segment.startedAt) + offsetMs;
    const segmentEnd = Date.parse(segment.startedAt) + segment.durationMs;

    const rawStart = Date.parse(asText(item.start));
    const rawEnd = Date.parse(asText(item.end));
    const start = Number.isFinite(rawStart) && rawStart >= Date.parse(segment.startedAt) && rawStart <= segmentEnd ? rawStart : startMs;
    const end = Number.isFinite(rawEnd) && rawEnd > start && rawEnd <= segmentEnd ? rawEnd : segmentEnd;

    const kind = asText(item.kind).toLowerCase();
    const salience = asNumber(item.salience);

    const id = `ev-${context.day}-${events.length + 1}`;
    const rawId = asText(item.id);
    if (rawId !== '') alias.set(rawId, id);

    const cited = asStringList(item.utteranceIds ?? item.evidenceUtteranceIds).filter(
      (utteranceId) => context.utteranceIds === undefined || context.utteranceIds.has(utteranceId),
    );

    events.push({
      id,
      day: context.day,
      start: iso(start),
      end: iso(end),
      kind: (EVENT_KINDS.has(kind) ? kind : 'talk') as EventKind,
      title: truncate(title, MAX_TITLE_CHARS),
      summary: truncate(asText(item.what ?? item.summary), MAX_EVENT_SUMMARY_CHARS),
      salience: salience === undefined ? 3 : clamp(Math.round(salience), 1, 5),
      quotes: asStringList(item.quotes).map((quote) => truncate(quote.trim(), MAX_QUOTE_CHARS)).filter((quote) => quote !== '').slice(0, 5),
      evidenceUtteranceIds: [...new Set(cited)].slice(0, 10),
    });
    if (events.length >= MAX_EVENTS_PER_DAY) break;
  }

  return { events, alias };
}

function asStringOrArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function locateEvidence(
  item: Record<string, unknown>,
  segments: Map<string, TimelineSegment>,
  utterances: Map<string, UtteranceLocation>,
): { segment: TimelineSegment; offsetMs: number } | undefined {
  const direct = segments.get(asText(item.segmentId));
  if (direct !== undefined) {
    return { segment: direct, offsetMs: clampOffset(asNumber(item.offsetMs) ?? 0, direct.durationMs) };
  }
  // The card stage only sees events, so a model that was handed utterance ids sometimes writes one
  // into segmentId. A cited sentence knows its own segment and offset, so accept it as a citation.
  const namedUtterance = asText(item.utteranceId);
  const cited = utterances.get(namedUtterance === '' ? asText(item.segmentId) : namedUtterance);
  if (cited === undefined) return undefined;
  const segment = segments.get(cited.segmentId);
  if (segment === undefined) return undefined;
  return { segment, offsetMs: clampOffset(cited.offsetMs, segment.durationMs) };
}

function parseEvidence(
  raw: unknown,
  segments: Map<string, TimelineSegment>,
  utterances: Map<string, UtteranceLocation>,
): Evidence[] {
  const evidence: Evidence[] = [];
  const seen = new Set<string>();

  for (const entry of Array.isArray(raw) ? raw : []) {
    const item = asObject(entry);
    if (item === undefined) continue;
    const located = locateEvidence(item, segments, utterances);
    if (located === undefined) continue;

    const offsetMs = located.offsetMs;
    const key = `${located.segment.id}@${offsetMs}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const startMs = Date.parse(located.segment.startedAt) + offsetMs;
    const endMs = startMs + readWindow(item, located.segment, offsetMs);
    const quote = asText(item.quote);

    evidence.push({
      start: iso(startMs),
      end: iso(endMs),
      segmentId: located.segment.id,
      offsetMs,
      ...(quote === '' ? {} : { quote: truncate(quote, MAX_QUOTE_CHARS) }),
    });
    if (evidence.length >= MAX_EVIDENCE_PER_CARD) break;
  }

  return evidence;
}

/**
 * Validates the card stage output. A card is kept only when it can be heard (evidence on this day's
 * timeline) and traced back to an extracted event (eventIds); everything else is dropped with a note
 * so the run log explains the gap instead of hiding it.
 */
export function parseGenerationCards(raw: unknown, context: CardContext): { cards: ParsedCard[]; dropped: DroppedCard[] } {
  const payload = asObject(raw);
  const list = Array.isArray(raw) ? raw : payload === undefined ? [] : asStringOrArray(payload.cards);
  const dropped: DroppedCard[] = [];
  const cards: ParsedCard[] = [];
  const knownEvents = new Set(context.events.map((event) => event.id));

  for (const [index, entry] of list.entries()) {
    const fail = (reason: string): void => {
      dropped.push({ index, reason });
    };
    const item = asObject(entry);
    if (item === undefined) {
      fail('not_object');
      continue;
    }
    if (cards.length >= MAX_CARDS_PER_DAY) {
      fail('over_daily_cap');
      continue;
    }

    const template = asText(item.template).toLowerCase();
    if (!isTemplateName(template)) {
      fail(`invalid_template:${template.slice(0, 24)}`);
      continue;
    }
    const title = truncate(asText(item.title), MAX_TITLE_CHARS);
    if (title === '') {
      fail('empty_title');
      continue;
    }
    const html = typeof item.html === 'string' ? item.html.trim() : '';
    if (html === '') {
      fail('empty_html');
      continue;
    }

    const eventIds: string[] = [];
    for (const rawId of asStringList(item.eventIds)) {
      const id = knownEvents.has(rawId) ? rawId : context.alias.get(rawId);
      if (id !== undefined && knownEvents.has(id) && !eventIds.includes(id)) eventIds.push(id);
    }
    if (eventIds.length === 0) {
      fail('no_event_ids');
      continue;
    }

    const evidence = parseEvidence(item.evidence, context.segments, context.utterances ?? new Map());
    if (evidence.length === 0) {
      fail('no_evidence');
      continue;
    }

    const classes = [...new Set(asStringList(item.classes).map((name) => name.trim()))]
      .filter((name) => CLASS_NAME.test(name) && !SHELL_CLASSES.includes(name))
      .slice(0, 10);

    cards.push({ template, title, html, classes, eventIds, evidence });
  }

  return { cards, dropped };
}
