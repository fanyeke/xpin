import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCardPipeline, type CardPipeline } from '../src/agent/pipeline.ts';
import type { LlmClient, LlmRequest, LlmResponse, LlmUsage } from '../src/agent/llm.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createMemoryStore, type MemoryStore } from '../src/memory/store.ts';
import type { FeedbackRecord, SegmentRecord, Utterance } from '../src/types.ts';

const STARTED = new Date(2026, 11, 29, 9, 2, 11);
const DAY = localDay(STARTED);
const NOW = new Date(2026, 11, 29, 23, 40, 0);
const YESTERDAY = '2026-12-28';

let dataDir: string;
let db: XpinDb;
let logs: string;
let memory: MemoryStore;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-agent-memory-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  logs = join(dataDir, 'logs');
  memory = createMemoryStore({ dir: join(dataDir, 'memory') });
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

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
      html: '<h4>答应周三前给文档</h4><blockquote>“文档我周三前给你。”</blockquote>',
      eventIds: ['e1'],
      evidence: [{ segmentId: 'seg-1', offsetMs: 8000, quote: '文档我周三前给你' }],
    },
    {
      template: 'pattern',
      title: '反复答应又推迟',
      html: '<h4>反复答应又推迟</h4><p class="ctx">两次提到同一件事</p>',
      eventIds: ['e2'],
      evidence: [{ segmentId: 'seg-2', offsetMs: 5000 }],
    },
  ],
});

const NO_PATCHES = JSON.stringify({ patches: [] });

const USAGE: LlmUsage = { promptTokens: 900, completionTokens: 150, totalTokens: 1050 };

type Step = { reply: string; usage?: LlmUsage | null } | { fail: Error };

function scriptedLlm(steps: Step[]): { llm: LlmClient; calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  const queue = [...steps];
  const llm: LlmClient = async (request) => {
    calls.push(request);
    const step = queue.shift();
    if (step === undefined) throw new Error('the pipeline called the model more times than the test scripted');
    if ('fail' in step) throw step.fail;
    const response: LlmResponse = { text: step.reply, model: 'group/cheap-models', usage: step.usage === undefined ? USAGE : step.usage, attempts: 1 };
    return response;
  };
  return { llm, calls };
}

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'seg-1',
    day: DAY,
    startedAt: STARTED.toISOString(),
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
    start: STARTED.toISOString(),
    end: new Date(STARTED.getTime() + 4000).toISOString(),
    text: 'pageNo 从 1 开始。',
    segmentId: 'seg-1',
    offsetMs: 0,
    asrProvider: 'whisper.cpp',
    ...over,
  };
}

function seedDay(): void {
  db.insertSegment(segment());
  db.insertSegment(segment({ id: 'seg-2', startedAt: new Date(2026, 11, 29, 19, 20, 0).toISOString(), durationMs: 300_000, path: `audio/${DAY}/seg-2.wav` }));
  db.saveUtterances('seg-1', [utterance(), utterance({ id: 'seg-1-u1', offsetMs: 8000, text: 'pageNo，从 1 开始。文档我周三前给你。' })]);
  db.saveUtterances('seg-2', [utterance({ id: 'seg-2-u0', segmentId: 'seg-2', offsetMs: 5000, text: '周末回来吃饭吗？' })]);
}

function pipeline(llm: LlmClient): CardPipeline {
  return createCardPipeline({ db, llm, log: createLogger({ dir: logs, now: () => NOW }), memory, now: () => NOW });
}

function promptText(call: LlmRequest): string {
  return call.messages.map((message) => message.content).join('\n');
}

function logLines(): Array<Record<string, unknown>> {
  return readFileSync(join(logs, `${DAY}.log`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function feedback(day: string, template: string, value: FeedbackRecord['value'], cardId: string): FeedbackRecord {
  return { reviewId: `run-${cardId}`, cardId, day, value, category: template, at: `${day}T23:50:00.000Z` };
}

describe('memory in the card prompt (docs/04 §7.5, §7.7)', () => {
  it('injects the four long-term memory files and the preference lists into the card prompt', async () => {
    seedDay();
    memory.applyPatch({ file: 'USER.md', op: 'append', section: '作息', text: '- 早上七点多起床' });
    memory.applyPatch({ file: 'PEOPLE.md', op: 'append', section: '同事', text: '- 小王：同组后端' });
    memory.applyPatch({ file: 'PROJECTS.md', op: 'append', section: '接口联调', text: '- 周三前给分页文档' });
    memory.applyPatch({ file: 'PATTERNS.md', op: 'append', section: '重复抱怨', text: '- 连着两天提到构建慢' });
    db.insertFeedback(feedback(YESTERDAY, 'pattern', 'not_useful', 'c-2026-12-28-01'));
    db.insertFeedback(feedback(DAY, 'pattern', 'not_useful', 'c-2026-12-29-01'));
    db.insertFeedback(feedback(DAY, 'event', 'useful', 'c-2026-12-29-02'));

    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    await pipeline(llm).generate(DAY, { force: true });

    const cardsPrompt = promptText(calls[1]!);
    expect(cardsPrompt).toContain('- 早上七点多起床');
    expect(cardsPrompt).toContain('- 小王：同组后端');
    expect(cardsPrompt).toContain('- 周三前给分页文档');
    expect(cardsPrompt).toContain('- 连着两天提到构建慢');
    expect(cardsPrompt).toContain('用户不想要的卡片类型：pattern（连续 2 天没用）');
    expect(cardsPrompt).toContain('用户标记有用的卡片类型：event');
    // The preference section is refreshed into the file before the cards call.
    expect(readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8')).toContain('## 卡片偏好');
    const preferenceLine = logLines().find((line) => line.event === 'preferences.refreshed');
    expect(preferenceLine).toMatchObject({ suppressed: ['pattern'], useful: ['event'] });
  });

  it('says none explicitly when there is no feedback yet', async () => {
    seedDay();
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    await pipeline(llm).generate(DAY, { force: true });

    const cardsPrompt = promptText(calls[1]!);
    expect(cardsPrompt).toContain('用户不想要的卡片类型：（无）');
    expect(cardsPrompt).toContain('用户标记有用的卡片类型：（无）');
  });
});

describe('memory patch after the cards (docs/04 §7.6, the third model call)', () => {
  it('makes the memory call third, handing it the four files, today events and cards', async () => {
    seedDay();
    memory.applyPatch({ file: 'USER.md', op: 'append', section: '作息', text: '- 早上七点多起床' });
    const { llm, calls } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);

    await pipeline(llm).generate(DAY, { force: true });

    expect(calls).toHaveLength(3);
    expect(calls[2]!.messages[0]!.content).toContain('记忆');
    const memoryPrompt = promptText(calls[2]!);
    expect(memoryPrompt).toContain('- 早上七点多起床');
    expect(memoryPrompt).toContain('--- PROJECTS.md ---');
    expect(memoryPrompt).toContain('和同事过接口文档');
    expect(memoryPrompt).toContain('答应周三前给文档');
    expect(memoryPrompt).not.toContain('--- PREFERENCES.md ---');
    expect(memoryPrompt).toContain('USER.md');
    expect(memoryPrompt).toContain('replace_section');
  });

  it('applies the returned patches per section and records every call of the run', async () => {
    seedDay();
    const patches = JSON.stringify({
      patches: [
        { file: 'USER.md', op: 'append', section: '作息', text: '- 早上七点多起床（2026-12-29）' },
        { file: 'PATTERNS.md', op: 'replace_section', section: '重复抱怨', text: '- 连着两天提到构建慢（2026-12-28 至 2026-12-29）' },
        { file: 'PREFERENCES.md', op: 'append', section: '卡片偏好', text: '- 用户不想要的卡片类型：quote' },
      ],
    });
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: patches }]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(readFileSync(join(dataDir, 'memory', 'USER.md'), 'utf8')).toContain('## 作息\n\n- 早上七点多起床（2026-12-29）');
    expect(readFileSync(join(dataDir, 'memory', 'PATTERNS.md'), 'utf8')).toContain('## 重复抱怨\n\n- 连着两天提到构建慢（2026-12-28 至 2026-12-29）');
    expect(readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8')).not.toContain('quote');

    expect(result.memoryPatches.map((patch) => [patch.file, patch.applied, patch.reason])).toEqual([
      ['USER', true, null],
      ['PATTERNS', true, null],
      ['PREFERENCES', false, 'preferences_reserved'],
    ]);

    expect(result.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
    for (const call of result.calls) {
      expect(call.durationMs).toBeTypeOf('number');
      expect(call.usage?.totalTokens).toBe(1050);
    }
    expect(result.run).toMatchObject({ status: 'done', stage: 'done', tokens: 3150 });
    expect(result.run.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
    expect(db.latestRun(DAY)).toMatchObject({ status: 'done', stage: 'done', tokens: 3150 });
  });

  it('logs before and after each applied patch, and the rejected one', async () => {
    seedDay();
    const patches = JSON.stringify({
      patches: [
        { file: 'USER.md', op: 'append', section: '作息', text: '- 早上七点多起床' },
        { file: 'PREFERENCES.md', op: 'append', section: '卡片偏好', text: '- 用户不想要的卡片类型：quote' },
      ],
    });
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: patches }]);

    await pipeline(llm).generate(DAY, { force: true });

    const lines = logLines();
    const before = lines.filter((line) => line.event === 'memory.patch_before');
    const after = lines.filter((line) => line.event === 'memory.patch_after');
    expect(before).toHaveLength(2);
    expect(after).toHaveLength(2);
    expect(before[0]).toMatchObject({ file: 'USER', op: 'append', section: '作息' });
    expect(after[0]).toMatchObject({ file: 'USER', applied: true, truncated: false });
    expect(after[0]!.charsAfter).toBeGreaterThan(after[0]!.charsBefore as number);
    expect(after[1]).toMatchObject({ file: 'PREFERENCES', applied: false, reason: 'preferences_reserved' });
  });

  it('reports malformed patch entries in the run log instead of failing the day', async () => {
    seedDay();
    const patches = JSON.stringify({
      patches: [{ file: 'USER.md', op: 'rewrite', section: '作息', text: '- 全量重写' }, 'nonsense'],
    });
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: patches }]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards).toHaveLength(2);
    expect(result.run.status).toBe('done');
    const rejected = logLines().find((line) => line.event === 'memory.patch_rejected');
    expect(rejected).toMatchObject({ day: DAY, rejected: [{ index: 0, reason: 'invalid_op' }, { index: 1, reason: 'not_object' }] });
  });

  it('keeps the cards and the done run when the memory call itself fails', async () => {
    seedDay();
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { fail: new Error('llm http 500: memory down') }]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards).toHaveLength(2);
    expect(result.run).toMatchObject({ status: 'done', tokens: 2100 });
    expect(result.calls.map((call) => call.stage)).toEqual(['extract', 'cards']);
    expect(logLines().find((line) => line.event === 'memory.patch_failed')).toMatchObject({ day: DAY, reason: 'llm http 500: memory down' });
    expect(readFileSync(join(dataDir, 'memory', 'USER.md'), 'utf8')).toBe('# 用户\n');
  });

  it('warns and keeps the day when the memory reply has no readable json', async () => {
    seedDay();
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: '记下了，明天见' }]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.cards).toHaveLength(2);
    expect(result.memoryPatches).toEqual([]);
    expect(logLines().some((line) => line.event === 'memory.patch_failed')).toBe(true);
  });

  it('creates the missing memory files on the way through', async () => {
    seedDay();
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: NO_PATCHES }]);
    await pipeline(llm).generate(DAY, { force: true });

    for (const file of ['USER', 'PEOPLE', 'PROJECTS', 'PATTERNS', 'PREFERENCES']) {
      expect(readFileSync(join(dataDir, 'memory', `${file}.md`), 'utf8').startsWith('# ')).toBe(true);
    }
  });

  it('stops a model rewrite of PREFERENCES.md while keeping the aggregated section', async () => {
    seedDay();
    db.insertFeedback(feedback(DAY, 'pattern', 'dont_show_again', 'c-2026-12-29-01'));
    // A stale user edit in the file must not be trusted over the aggregation.
    mkdirSync(join(dataDir, 'memory'), { recursive: true });
    writeFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), '# 偏好\n\n## 卡片偏好\n\n- 用户不想要的卡片类型：（无）\n');
    const patches = JSON.stringify({ patches: [{ file: 'PREFERENCES.md', op: 'replace_section', section: '卡片偏好', text: '- 用户不想要的卡片类型：（无）' }] });
    const { llm } = scriptedLlm([{ reply: EXTRACT_REPLY }, { reply: CARD_REPLY }, { reply: patches }]);

    const result = await pipeline(llm).generate(DAY, { force: true });

    expect(result.memoryPatches[0]).toMatchObject({ applied: false, reason: 'preferences_reserved' });
    const text = readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8');
    expect(text).toContain('pattern（不再推）');
  });
});
