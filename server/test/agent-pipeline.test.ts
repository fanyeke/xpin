import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AlreadyGeneratedError,
  createCardPipeline,
  DayDeletedError,
  DayEmptyError,
  NoEventsError,
  estimateTokens,
  SUMMARY_THRESHOLD_TOKENS,
  type CardPipeline,
} from '../src/agent/pipeline.ts';
import { CARD_TEMPLATES } from '../src/agent/prompts.ts';
import type { LlmClient, LlmRequest, LlmResponse, LlmUsage } from '../src/agent/llm.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createMemoryStore } from '../src/memory/store.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';

const STARTED_A = new Date(2026, 11, 29, 9, 2, 11);
const STARTED_B = new Date(2026, 11, 29, 19, 20, 0);
const DAY = localDay(STARTED_A);
const NOW = new Date(2026, 11, 29, 23, 40, 0);

let dataDir: string;
let db: XpinDb;
let logs: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-agent-'));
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
    startedAt: STARTED_A.toISOString(),
    durationMs: 60_000,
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
    start: STARTED_A.toISOString(),
    end: new Date(STARTED_A.getTime() + 4000).toISOString(),
    text: '这个接口返回的分页参数是 pageNo 还是 page？',
    segmentId: 'seg-1',
    offsetMs: 0,
    asrProvider: 'whisper.cpp',
    ...over,
  };
}

function seedDay(): void {
  const a = segment();
  const b = segment({
    id: 'seg-2',
    startedAt: STARTED_B.toISOString(),
    durationMs: 300_000,
    path: `audio/${DAY}/seg-2.wav`,
  });
  db.insertSegment(a);
  db.insertSegment(b);
  db.saveUtterances('seg-1', [
    utterance(),
    utterance({
      id: 'seg-1-u1',
      start: new Date(STARTED_A.getTime() + 8000).toISOString(),
      end: new Date(STARTED_A.getTime() + 14_000).toISOString(),
      offsetMs: 8000,
      text: 'pageNo，从 1 开始，pageSize 默认 50。文档我周三前给你。',
    }),
  ]);
  db.saveUtterances('seg-2', [
    utterance({
      id: 'seg-2-u0',
      segmentId: 'seg-2',
      start: new Date(STARTED_B.getTime() + 5000).toISOString(),
      end: new Date(STARTED_B.getTime() + 10_000).toISOString(),
      offsetMs: 5000,
      text: '周末回来吃饭吗，家里包了饺子。',
    }),
    utterance({
      id: 'seg-2-u1',
      segmentId: 'seg-2',
      start: new Date(STARTED_B.getTime() + 12_000).toISOString(),
      end: new Date(STARTED_B.getTime() + 18_000).toISOString(),
      offsetMs: 12_000,
      text: '回来，我周五晚上到。',
    }),
  ]);
}

/** Deletes the day the way retention does: its segments are gone, so nothing may be regenerated. */
function deleteDaySegments(): void {
  const raw = new DatabaseSync(join(dataDir, 'db', 'xpin.sqlite'));
  try {
    raw.prepare('DELETE FROM segments WHERE day = ?').run(DAY);
  } finally {
    raw.close();
  }
}

const EXTRACT_REPLY = JSON.stringify({
  events: [
    {
      id: 'e1',
      title: '和同事过接口文档',
      what: '对方问分页参数，你答 pageNo 从 1 开始，并答应周三前给文档',
      quotes: ['文档我周三前给你'],
      segmentId: 'seg-1',
      offsetMs: 8000,
      salience: 4,
      kind: 'promise',
      utteranceIds: ['seg-1-u1'],
    },
    {
      id: 'e2',
      title: '和家里说周末回去',
      what: '家里问周末回不回来吃饭，答周五晚上到',
      quotes: ['周末回来吃饭吗，家里包了饺子。'],
      segmentId: 'seg-2',
      offsetMs: 5000,
      salience: 3,
      kind: 'talk',
    },
  ],
});

const CARD_REPLY = JSON.stringify({
  cards: [
    {
      template: 'event',
      title: '答应周三前给文档',
      html: '<h4>答应周三前给文档</h4><blockquote>“文档我周三前给你。”</blockquote><p class="ctx">对方问了分页参数，你答 pageNo 从 1 开始。</p>',
      eventIds: ['e1'],
      evidence: [{ segmentId: 'seg-1', offsetMs: 8000, quote: '文档我周三前给你' }],
    },
    {
      template: 'quote',
      title: '家里包了饺子',
      html: '<blockquote class="big">“周末回来吃饭吗，家里包了饺子。”</blockquote><p class="ctx">晚上和家里通电话</p>',
      eventIds: ['e2'],
      evidence: [{ segmentId: 'seg-2', offsetMs: 5000 }],
    },
  ],
});

const USAGE: LlmUsage = { promptTokens: 900, completionTokens: 150, totalTokens: 1050 };

/** The memory stage's reply when today adds nothing durable. */
const NO_PATCHES = JSON.stringify({ patches: [] });

type Step = { reply: string; usage?: LlmUsage | null; before?: () => void } | { fail: Error };

function scriptedLlm(steps: Step[]): { llm: LlmClient; calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  const queue = [...steps];
  const llm: LlmClient = async (request) => {
    calls.push(request);
    const step = queue.shift();
    if (step === undefined) throw new Error('the pipeline called the model more times than the test scripted');
    if ('fail' in step) throw step.fail;
    step.before?.();
    const response: LlmResponse = {
      text: step.reply,
      model: 'group/cheap-models',
      usage: step.usage === undefined ? USAGE : step.usage,
      attempts: 1,
    };
    return response;
  };
  return { llm, calls };
}

function pipeline(llm: LlmClient, over: Partial<Parameters<typeof createCardPipeline>[0]> = {}): CardPipeline {
  return createCardPipeline({
    db,
    llm,
    log: createLogger({ dir: logs, now: () => NOW }),
    memory: createMemoryStore({ dir: join(dataDir, 'memory') }),
    now: () => NOW,
    ...over,
  });
}

const promptText = (call: LlmRequest): string => call.messages.map((message) => message.content).join('\n');

describe('card pipeline (docs/04 §7.x.2 two calls plus the memory patch: extract, cards, memory)', () => {
  it('makes three calls in order: events, cards, then the memory patch', async () => {
    seedDay();
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);

    const result = await pipeline(llm).generate(DAY);

    expect(calls).toHaveLength(3);
    expect(result.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
    expect(promptText(calls[0]!)).toContain('文档我周三前给你');
    expect(promptText(calls[0]!)).toContain('seg-1-u1');
    expect(promptText(calls[1]!)).toContain('答应周三前给文档'.slice(0, 3));
    expect(promptText(calls[1]!)).toContain('和同事过接口文档');
  });

  it('describes the six built-in templates and invites a new one in the card prompt', () => {
    const text = promptText({ messages: [{ role: 'system', content: CARD_TEMPLATES }] });
    for (const template of ['day', 'event', 'pattern', 'question', 'suggestion', 'quote']) {
      expect(text).toContain(template);
    }
    expect(text).toMatch(/组合|新模板|自己的模板/);
    expect(text).toContain('classes');
  });

  it('hands the card stage the real clips each event can cite', async () => {
    seedDay();
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    await pipeline(llm).generate(DAY);

    const cards = promptText(calls[1]!);
    expect(cards).toContain('"clips"');
    expect(cards).toContain('"segmentId": "seg-1"');
    expect(cards).toContain('"offsetMs": 8000');
  });

  it('writes the cards it parsed, sanitised, with evidence and event ids', async () => {
    seedDay();
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);

    const result = await pipeline(llm).generate(DAY);

    expect(result.cards).toHaveLength(2);
    expect(result.cards.map((card) => card.id)).toEqual([`c-${DAY}-01`, `c-${DAY}-02`]);
    expect(result.cards[0]).toMatchObject({
      day: DAY,
      template: 'event',
      title: '答应周三前给文档',
      feedback: null,
      eventIds: ['ev-2026-12-29-1'],
      createdAt: NOW.toISOString(),
    });
    expect(result.cards[0]!.evidence).toEqual([
      {
        start: new Date(STARTED_A.getTime() + 8000).toISOString(),
        end: new Date(STARTED_A.getTime() + 23_000).toISOString(),
        segmentId: 'seg-1',
        offsetMs: 8000,
        quote: '文档我周三前给你',
      },
    ]);
    expect(result.cards[1]!.template).toBe('quote');
    expect(result.cards[1]!.eventIds).toEqual(['ev-2026-12-29-2']);
    expect(db.listDayCards(DAY)).toEqual(result.cards);
    expect(result.degraded).toEqual([]);
  });

  it('records the run with the summed tokens of every call and the elapsed time', async () => {
    seedDay();
    const { llm } = scriptedLlm([
      { reply: EXTRACT_REPLY, usage: { promptTokens: 1000, completionTokens: 200, totalTokens: 1200 } },
      { reply: CARD_REPLY, usage: { promptTokens: 800, completionTokens: 100, totalTokens: 900 } },
      { reply: NO_PATCHES, usage: { promptTokens: 500, completionTokens: 50, totalTokens: 550 } },
    ]);

    const result = await pipeline(llm).generate(DAY);

    expect(result.run.id).toBeTypeOf('number');
    expect(result.run).toMatchObject({ day: DAY, started: NOW.toISOString(), finished: NOW.toISOString(), tokens: 2650, cost: null, status: 'done', error: null });
    expect(db.latestRun(DAY)).toEqual(result.run);
    expect(result.cards[0]!.runId).toBe(result.run.id!);
    expect(result.calls.map((call) => call.usage?.totalTokens ?? null)).toEqual([1200, 900, 550]);
  });

  it('prices a run from the prompt/completion split at the configured rates', async () => {
    seedDay();
    const { llm } = scriptedLlm([
      { reply: EXTRACT_REPLY, usage: { promptTokens: 1_000_000, completionTokens: 500_000, totalTokens: 1_500_000 } },
      { reply: CARD_REPLY, usage: { promptTokens: 2_000_000, completionTokens: 250_000, totalTokens: 2_250_000 } },
      { reply: NO_PATCHES, usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } },
    ]);

    const result = await pipeline(llm, { pricing: { promptPerMTok: 2, completionPerMTok: 8 } }).generate(DAY);

    // 3 000 000 prompt tokens at 2 and 750 000 completion tokens at 8, per million.
    expect(result.run.tokens).toBe(3_750_000);
    expect(result.run.cost).toBe(12);
  });

  it('leaves the run cost unknown when a call reports only total_tokens', async () => {
    seedDay();
    const { llm } = scriptedLlm([
      { reply: EXTRACT_REPLY, usage: { promptTokens: null, completionTokens: null, totalTokens: 1200 } },
      { reply: CARD_REPLY, usage: { promptTokens: 800, completionTokens: 100, totalTokens: 900 } },
      { reply: NO_PATCHES, usage: { promptTokens: 500, completionTokens: 50, totalTokens: 550 } },
    ]);

    const result = await pipeline(llm, { pricing: { promptPerMTok: 2, completionPerMTok: 8 } }).generate(DAY);

    // The total is real and gets reported; the split is not, so the price is unknown, never zero.
    expect(result.run.tokens).toBe(2650);
    expect(result.run.cost).toBeNull();
    expect(result.run.calls[0]!.usage).toBeNull();
    expect(result.run.calls[1]!.usage).toEqual({ promptTokens: 800, completionTokens: 100, totalTokens: 900 });
  });

  it('leaves the run token count unknown when the provider reported no usage', async () => {
    seedDay();
    const { llm } = scriptedLlm([
      { reply: EXTRACT_REPLY, usage: null },
      { reply: CARD_REPLY, usage: null },
      { reply: NO_PATCHES, usage: null },
    ]);
    const result = await pipeline(llm).generate(DAY);
    expect(result.run.tokens).toBeNull();
  });

  it('degrades a card whose html carries a script and keeps the rest', async () => {
    seedDay();
    const dirty = JSON.parse(CARD_REPLY) as { cards: Array<Record<string, unknown>> };
    dirty.cards[0]!.html = '<h4>答应周三前给文档</h4><script>fetch("/v1/days").then(r=>r.text()).then(t=>document.body.append(t))</script><p>正文</p>';
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: JSON.stringify(dirty) }, { reply: NO_PATCHES }]);

    const result = await pipeline(llm).generate(DAY);

    expect(result.cards).toHaveLength(2);
    expect(result.cards[0]!.html).not.toContain('script');
    expect(result.cards[0]!.html).toBe('<h4>答应周三前给文档</h4><p>正文</p>');
    expect(result.degraded).toEqual([]);
  });

  it('degrades a card whose html does not parse instead of storing raw markup', async () => {
    seedDay();
    const broken = JSON.parse(CARD_REPLY) as { cards: Array<Record<string, unknown>> };
    broken.cards[0]!.html = '<div class="tl" <p>坏了</p>';
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: JSON.stringify(broken) }, { reply: NO_PATCHES }]);

    const result = await pipeline(llm).generate(DAY);

    expect(result.cards[0]!.html).toBe('<h4>答应周三前给文档</h4><p>坏了</p>');
    expect(result.degraded).toEqual([{ cardId: `c-${DAY}-01`, reason: 'parse-error', removed: expect.any(Array) }]);
  });

  it('drops a card without evidence and reports why', async () => {
    seedDay();
    const partial = JSON.parse(CARD_REPLY) as { cards: Array<Record<string, unknown>> };
    partial.cards[0]!.evidence = [];
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: JSON.stringify(partial) }, { reply: NO_PATCHES }]);

    const result = await pipeline(llm).generate(DAY);

    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]!.template).toBe('quote');
    expect(result.dropped).toEqual([{ index: 0, reason: 'no_evidence' }]);
  });

  it('refuses to generate a day that already has cards unless forced', async () => {
    seedDay();
    const first = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    const agent = pipeline(first.llm);
    await agent.generate(DAY);

    const second = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    const forced = pipeline(second.llm);
    await expect(forced.generate(DAY)).rejects.toBeInstanceOf(AlreadyGeneratedError);
    expect(second.calls).toHaveLength(0);

    await forced.generate(DAY, { force: true });
    expect(second.calls).toHaveLength(3);
    expect(db.listDayCards(DAY)).toHaveLength(2);
    expect(db.listDayRuns(DAY)).toHaveLength(2);
  });

  it('fails the run and keeps the old cards when the day was deleted while the cards were being written', async () => {
    seedDay();
    const first = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    const kept = (await pipeline(first.llm).generate(DAY)).cards;

    // Retention deletes a day (segments and audio) while a regenerate is waiting on the model.
    const second = JSON.parse(CARD_REPLY) as { cards: Array<Record<string, unknown>> };
    second.cards[0]!.title = '第二遍的卡片';
    second.cards[0]!.html = '<h4>第二遍的卡片</h4><p>这一张不该写回去</p>';
    const deleted = scriptedLlm([
      { reply: EXTRACT_REPLY },
      { reply: JSON.stringify(second), before: () => deleteDaySegments() },
      { reply: NO_PATCHES },
    ]);
    const error = await pipeline(deleted.llm).generate(DAY, { force: true }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DayDeletedError);
    expect((error as Error).message).toBe('day_deleted');
    expect(db.listDayCards(DAY)).toEqual(kept);
    expect(db.listDayCards(DAY).map((card) => card.title)).not.toContain('第二遍的卡片');
    expect(deleted.calls).toHaveLength(2);
    expect(db.listDayRuns(DAY).at(-1)).toMatchObject({ day: DAY, status: 'failed', error: 'day_deleted', stage: 'cards' });
  });

  it('fails the run instead of writing an empty day when the extractor found no events', async () => {
    seedDay();
    const first = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    const kept = (await pipeline(first.llm).generate(DAY)).cards;

    const empty = scriptedLlm([
      { reply: JSON.stringify({ events: [] }) },
      { reply: JSON.stringify({ cards: [] }) },
      { reply: NO_PATCHES },
    ]);
    const error = await pipeline(empty.llm).generate(DAY, { force: true }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NoEventsError);
    expect((error as Error).message).toBe('no_events');
    // The card stage has nothing to write, so it is not called at all.
    expect(empty.calls).toHaveLength(1);
    expect(db.listDayCards(DAY)).toEqual(kept);
    expect(db.listDayRuns(DAY).at(-1)).toMatchObject({ day: DAY, status: 'failed', error: 'no_events', stage: 'extract' });
  });

  it('fails on a day without transcript instead of asking the model about nothing', async () => {
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }]);
    await expect(pipeline(llm).generate(DAY)).rejects.toBeInstanceOf(DayEmptyError);
    expect(calls).toHaveLength(0);
  });

  it('records a failed run and rethrows when the model fails', async () => {
    seedDay();
    const { llm } = scriptedLlm([{ fail: new Error('llm http 500: upstream down') }]);

    await expect(pipeline(llm).generate(DAY)).rejects.toThrow(/llm http 500/);

    const run = db.latestRun(DAY);
    expect(run).toMatchObject({ day: DAY, status: 'failed', tokens: null, error: 'llm http 500: upstream down' });
    expect(db.listDayCards(DAY)).toEqual([]);
  });

  it('writes the run to the json lines log with tokens and duration', async () => {
    seedDay();
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    await pipeline(llm).generate(DAY);

    const lines = readFileSync(join(logs, `${DAY}.log`), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    const runLine = lines.find((line) => line.event === 'agent.run');
    expect(runLine).toMatchObject({ level: 'info', day: DAY, cards: 2, events: 2, tokens: 3150, status: 'done' });
    expect(runLine?.durationMs).toBeTypeOf('number');
    expect(Array.isArray(runLine?.calls)).toBe(true);
    expect(JSON.stringify(runLine)).not.toContain('文档我周三前给你');
  });

  it('summarises the hours first when the day is longer than the token threshold', async () => {
    const filler = '甲乙丙丁戊己庚辛壬癸'.repeat(2000);
    for (const [hour, id] of [[9, 'seg-1'], [14, 'seg-2']] as const) {
      const startedAt = new Date(2026, 11, 29, hour, 0, 0);
      db.insertSegment(segment({ id, startedAt: startedAt.toISOString(), durationMs: 600_000, path: `audio/${DAY}/${id}.wav` }));
      db.saveUtterances(id, [
        utterance({
          id: `${id}-u0`,
          segmentId: id,
          start: startedAt.toISOString(),
          end: new Date(startedAt.getTime() + 4000).toISOString(),
          text: filler,
        }),
      ]);
    }
    const summaryReply = JSON.stringify({ hours: [{ hour: 9, summary: '上午写文档' }, { hour: 14, summary: '下午过接口' }] });
    const { llm, calls } = scriptedLlm([{ reply: summaryReply }, { reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);

    const result = await pipeline(llm).generate(DAY);

    expect(estimateTokens(filler.repeat(2))).toBeGreaterThan(SUMMARY_THRESHOLD_TOKENS);
    expect(calls).toHaveLength(4);
    expect(result.calls.map((call) => call.stage)).toEqual(['summary', 'extract', 'cards', 'memory']);
    expect(promptText(calls[0]!)).toContain('甲乙丙丁戊己庚辛壬癸');
    // The extractor still cites real segments, so it reads the day itself; the summaries go to the
    // card stage, which is what docs/04 §7.2 says they are for.
    expect(promptText(calls[1]!)).toContain('seg-1');
    expect(promptText(calls[2]!)).toContain('上午写文档');
    expect(promptText(calls[2]!)).toContain('下午过接口');
    expect(result.cards).toHaveLength(2);
  });

  it('skips the hour summaries when the day is under the token threshold', async () => {
    seedDay();
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    const result = await pipeline(llm).generate(DAY);
    expect(calls).toHaveLength(3);
    expect(result.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
  });

  it('injects the long-term memory files into the card prompt', async () => {
    seedDay();
    const store = createMemoryStore({ dir: join(dataDir, 'memory') });
    store.applyPatch({ file: 'USER.md', op: 'append', section: '作息', text: '- 早睡早起' });
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    await pipeline(llm, { memory: store }).generate(DAY);
    expect(promptText(calls[1]!)).toContain('- 早睡早起');
  });

  it('estimates tokens from characters at the documented ratio', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('一二三四五六七八九十'.repeat(100))).toBeGreaterThan(800);
    expect(estimateTokens('一二三四五六七八九十'.repeat(100))).toBeLessThan(900);
  });
});
