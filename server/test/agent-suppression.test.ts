import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCardPipeline, type CardPipeline } from '../src/agent/pipeline.ts';
import type { LlmClient, LlmRequest } from '../src/agent/llm.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createMemoryStore } from '../src/memory/store.ts';
import type { FeedbackRecord, SegmentRecord, Utterance } from '../src/types.ts';

const STARTED = new Date(2026, 11, 29, 9, 2, 11);
const DAY = localDay(STARTED);
const NOW = new Date(2026, 11, 29, 23, 40, 0);
const YESTERDAY = '2026-12-28';

let dataDir: string;
let db: XpinDb;
let logs: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-agent-suppression-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  logs = join(dataDir, 'logs');
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'seg-1',
    day: DAY,
    startedAt: STARTED.toISOString(),
    durationMs: 600_000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'upload',
    deviceId: 'pixel8',
    sourceName: 'seg-1.wav',
    state: 'transcribed',
    path: `audio/${DAY}/seg-1.wav`,
    ...over,
  };
}

function utterance(over: Partial<Utterance> = {}): Utterance {
  return {
    id: 'seg-1-u0',
    day: DAY,
    start: STARTED.toISOString(),
    end: new Date(STARTED.getTime() + 4000).toISOString(),
    text: '今天的事。',
    segmentId: 'seg-1',
    offsetMs: 0,
    asrProvider: 'whisper.cpp',
    ...over,
  };
}

function seedDay(): void {
  db.insertSegment(segment());
  db.saveUtterances('seg-1', [utterance(), utterance({ id: 'seg-1-u1', offsetMs: 8000, start: new Date(STARTED.getTime() + 8000).toISOString(), end: new Date(STARTED.getTime() + 12_000).toISOString(), text: '周三前给文档。' })]);
}

/** Two consecutive days of not_useful for `template` suppress it. */
function suppress(template: string): void {
  const row = (day: string, cardId: string): FeedbackRecord => ({
    reviewId: `run-${cardId}`,
    cardId,
    day,
    value: 'not_useful',
    category: template,
    at: `${day}T23:50:00.000Z`,
  });
  db.insertFeedback(row(YESTERDAY, `c-${YESTERDAY}-01`));
  db.insertFeedback(row(DAY, `c-${DAY}-99`));
}

type EventSpec = { id: string; salience: number; title: string };

function extractReply(events: EventSpec[]): string {
  return JSON.stringify({
    events: events.map((event) => ({
      id: event.id,
      title: event.title,
      what: `${event.title}的经过`,
      quotes: [],
      segmentId: 'seg-1',
      offsetMs: 8000,
      salience: event.salience,
      kind: 'talk',
    })),
  });
}

type CardSpec = { template: string; title: string; eventId: string | string[] };

function cardsReply(cards: CardSpec[]): string {
  return JSON.stringify({
    cards: cards.map((card) => ({
      template: card.template,
      title: card.title,
      html: `<h4>${card.title}</h4><p class="ctx">说明</p>`,
      eventIds: Array.isArray(card.eventId) ? card.eventId : [card.eventId],
      evidence: [{ segmentId: 'seg-1', offsetMs: 8000 }],
    })),
  });
}

const NO_PATCHES = JSON.stringify({ patches: [] });

function scriptedLlm(replies: string[]): { llm: LlmClient; calls: LlmRequest[] } {
  const queue = [...replies];
  const calls: LlmRequest[] = [];
  const llm: LlmClient = async (request) => {
    calls.push(request);
    const text = queue.shift();
    if (text === undefined) throw new Error('unexpected extra model call');
    return { text, model: 'group/cheap-models', usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 }, attempts: 1 };
  };
  return { llm, calls };
}

function pipeline(llm: LlmClient): CardPipeline {
  return createCardPipeline({
    db,
    llm,
    log: createLogger({ dir: logs, now: () => NOW }),
    memory: createMemoryStore({ dir: join(dataDir, 'memory') }),
    now: () => NOW,
  });
}

const EVENTS: EventSpec[] = [
  { id: 'e1', salience: 5, title: '答应周三给文档' },
  { id: 'e2', salience: 3, title: '闲聊接口参数' },
  { id: 'e3', salience: 4, title: '决定周五联调' },
  { id: 'e4', salience: 2, title: '中午吃了面' },
  { id: 'e5', salience: 5, title: '和家人约周末' },
];

const promptText = (call: LlmRequest): string => call.messages.map((message) => message.content).join('\n');

function logLines(): Array<Record<string, unknown>> {
  return readFileSync(join(logs, `${DAY}.log`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('deterministic post-filter for suppressed templates (v0.1.6)', () => {
  it('drops a suppressed template card whose event is below salience 4 and keeps the others', async () => {
    seedDay();
    suppress('pattern');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'pattern', title: '反复出现的闲聊', eventId: 'e2' },
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
        { template: 'quote', title: '中午吃了面', eventId: 'e4' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards.map((card) => card.template)).toEqual(['event', 'suggestion', 'quote']);
    expect(result.cards.map((card) => card.id)).toEqual([`c-${DAY}-01`, `c-${DAY}-02`, `c-${DAY}-03`]);
    expect(result.suppressed).toEqual({
      templates: ['pattern'],
      dropped: [{ index: 0, template: 'pattern', salience: 3 }],
      kept: [],
    });
    expect(db.listDayCards(DAY).map((card) => card.template)).toEqual(['event', 'suggestion', 'quote']);
    expect(logLines().find((line) => line.event === 'agent.run')).toMatchObject({
      suppressed: { templates: ['pattern'], dropped: [{ index: 0, template: 'pattern', salience: 3 }], kept: [] },
    });
  });

  it('keeps a suppressed template card whose event is salient enough to matter', async () => {
    seedDay();
    suppress('pattern');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'pattern', title: '反复出现的承诺', eventId: 'e1' },
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
        { template: 'quote', title: '中午吃了面', eventId: 'e4' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards.map((card) => card.template)).toEqual(['pattern', 'event', 'suggestion', 'quote']);
    expect(result.suppressed.dropped).toEqual([]);
    expect(result.suppressed.kept).toEqual([]);
  });

  it('judges a card by the most salient event it cites', async () => {
    seedDay();
    suppress('pattern');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        // e4 (salience 2) alone is not worth keeping; e2 with e5 (salience 5) is.
        { template: 'pattern', title: '把两件事放在一起', eventId: ['e2', 'e5'] },
        { template: 'pattern', title: '把两件小事放在一起', eventId: ['e2', 'e4'] },
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
        { template: 'quote', title: '中午吃了面', eventId: 'e4' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards.map((card) => card.title)).toEqual(['把两件事放在一起', '答应周三给文档', '先把联调排进日历', '中午吃了面']);
    expect(result.suppressed.dropped).toEqual([{ index: 1, template: 'pattern', salience: 3 }]);
  });

  it('keeps the suppressed card and marks it suppressed_kept when dropping would leave fewer than three cards', async () => {
    seedDay();
    suppress('pattern');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'pattern', title: '反复出现的闲聊', eventId: 'e2' },
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards.map((card) => card.template)).toEqual(['pattern', 'event', 'suggestion']);
    expect(result.suppressed.dropped).toEqual([]);
    expect(result.suppressed.kept).toEqual([{ index: 0, template: 'pattern', salience: 3, mark: 'suppressed_kept' }]);
    expect(db.listDayCards(DAY)).toHaveLength(3);
    expect(logLines().find((line) => line.event === 'agent.run')).toMatchObject({
      suppressed: { kept: [{ index: 0, template: 'pattern', salience: 3, mark: 'suppressed_kept' }] },
    });
  });

  it('can still drop when exactly three cards would remain', async () => {
    seedDay();
    suppress('pattern');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'pattern', title: '反复出现的闲聊', eventId: 'e2' },
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
        { template: 'day', title: '今天的一天', eventId: 'e5' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards).toHaveLength(3);
    expect(result.suppressed.dropped).toEqual([{ index: 0, template: 'pattern', salience: 3 }]);
    expect(result.suppressed.kept).toEqual([]);
  });

  it('leaves a low salience card of a template the user did not suppress alone', async () => {
    seedDay();
    suppress('pattern');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'quote', title: '中午吃了面', eventId: 'e4' },
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
        { template: 'day', title: '今天的一天', eventId: 'e5' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards.map((card) => card.template)).toEqual(['quote', 'event', 'suggestion', 'day']);
    expect(result.suppressed.dropped).toEqual([]);
  });

  it('asks for all six templates only while none of them is suppressed', async () => {
    seedDay();
    const plain = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
      ]),
      NO_PATCHES,
    ]);
    await pipeline(plain.llm).generate(DAY, { force: true });

    const asked = promptText(plain.calls[1]!);
    expect(asked).toContain('六种模板都要用到，至少各一张（day / event / pattern / question / suggestion / quote）');
    expect(asked).toContain('请确认六种模板（day event pattern question suggestion quote）各至少出现一次。');

    suppress('pattern');
    const conditional = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'event', title: '答应周三给文档', eventId: 'e1' },
        { template: 'suggestion', title: '先把联调排进日历', eventId: 'e3' },
      ]),
      NO_PATCHES,
    ]);
    await pipeline(conditional.llm).generate(DAY, { force: true });

    // One instruction, not two: the six-template demand and "do not write suppressed templates"
    // must not both be in the prompt at once.
    const withPreference = promptText(conditional.calls[1]!);
    expect(withPreference).toContain('除了被抑制的模板（pattern）以外，其余模板都要用到，至少各一张');
    expect(withPreference).toContain('请确认除 pattern 外其余模板（day event question suggestion quote）各至少出现一次');
    expect(withPreference).toContain('数量：4 到 8 张');
    expect(withPreference).not.toContain('六种模板都要用到');
    expect(withPreference).not.toContain('请确认六种模板');
  });

  it('keeps the suppressed card kept-marked when the model only wrote suppressed cards', async () => {
    seedDay();
    suppress('meeting-grid');
    const { llm } = scriptedLlm([
      extractReply(EVENTS),
      cardsReply([
        { template: 'meeting-grid', title: '会议格子', eventId: 'e4' },
        { template: 'meeting-grid', title: '又一格子', eventId: 'e2' },
      ]),
      NO_PATCHES,
    ]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards).toHaveLength(2);
    expect(result.suppressed.kept.map((card) => [card.index, card.template, card.mark])).toEqual([
      [0, 'meeting-grid', 'suppressed_kept'],
      [1, 'meeting-grid', 'suppressed_kept'],
    ]);
    expect(result.suppressed.dropped).toEqual([]);
  });
});
