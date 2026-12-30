import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCardPipeline } from '../src/agent/pipeline.ts';
import type { LlmClient, LlmRequest } from '../src/agent/llm.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createMemoryStore, type MemoryStore } from '../src/memory/store.ts';
import { createPairing } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const STARTED = new Date(2026, 11, 29, 9, 2, 11);
const DAY = localDay(STARTED);
const NOW = new Date(2026, 11, 29, 23, 40, 0);
const YESTERDAY = '2026-12-28';

let dataDir: string;
let db: XpinDb;
let memory: MemoryStore;
let server: HttpServer | undefined;

const EXTRACT = JSON.stringify({
  events: [
    {
      id: 'e1',
      title: '和同事过接口文档',
      what: '答应周三前给文档',
      quotes: ['文档我周三前给你'],
      segmentId: 'seg-1',
      offsetMs: 8000,
      salience: 4,
      kind: 'promise',
    },
  ],
});

const CARDS = JSON.stringify({
  cards: [
    {
      template: 'pattern',
      title: '接口细节当场落定',
      html: '<h4>接口细节当场落定</h4><p class="ctx">对方问了分页参数</p>',
      eventIds: ['e1'],
      evidence: [{ segmentId: 'seg-1', offsetMs: 8000, quote: '文档我周三前给你' }],
    },
  ],
});

const PATCHES = JSON.stringify({ patches: [] });

function segment(): SegmentRecord {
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
  };
}

function utterance(): Utterance {
  return {
    id: 'seg-1-u1',
    day: DAY,
    start: new Date(STARTED.getTime() + 8000).toISOString(),
    end: new Date(STARTED.getTime() + 14_000).toISOString(),
    text: 'pageNo，从 1 开始。文档我周三前给你。',
    segmentId: 'seg-1',
    offsetMs: 8000,
    asrProvider: 'whisper.cpp',
  };
}

function replyFor(request: LlmRequest): string {
  const system = request.messages[0]!.content;
  if (system.includes('事件抽取')) return EXTRACT;
  if (system.includes('记忆')) return PATCHES;
  return CARDS;
}

const USAGE = { promptTokens: 100, completionTokens: 50, totalTokens: 150 };

function scriptedLlm(): LlmClient {
  return async (request) => ({ text: replyFor(request), model: 'group/cheap-models', usage: USAGE, attempts: 1 });
}

async function boot(llm: LlmClient | undefined): Promise<void> {
  const log = createLogger({ dir: join(dataDir, 'logs'), now: () => NOW });
  const cards = llm === undefined ? undefined : createCardPipeline({ db, llm, log, memory, now: () => NOW });
  // The run and card routes are token-guarded (v0.1.3); this file tests the run API, not auth, so it
  // takes the same local CI escape hatch the other route tests use.
  const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  server = await startServer({
    dataDir,
    db,
    log,
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: async ({ dest }) => {
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, makeWav({ seconds: 2 }));
      return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
    },
    now: () => NOW,
    memory,
    ...(cards === undefined ? {} : { cards }),
  });
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-runs-api-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  memory = createMemoryStore({ dir: join(dataDir, 'memory') });
  server = undefined;
  const record = segment();
  db.insertSegment(record);
  mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
  writeFileSync(join(dataDir, record.path), makeWav({ seconds: 2 }));
  db.saveUtterances('seg-1', [utterance()]);
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const generate = (day: string, query = ''): Promise<Response> =>
  fetch(`${server!.url}/v1/inbox/${day}/generate${query}`, { method: 'POST' });

type RunBody = {
  run: {
    id: number;
    day: string;
    status: string;
    stage: string | null;
    error: string | null;
    tokens: number | null;
    durationMs: number;
    started: string;
    finished: string | null;
    calls: Array<{ stage: string; durationMs: number; usage: { totalTokens: number } | null }>;
  };
};

const readRun = async (id: number | string): Promise<RunBody> => {
  const response = await fetch(`${server!.url}/v1/runs/${id}`);
  expect(response.status).toBe(200);
  return (await response.json()) as RunBody;
};

async function waitForRun(id: number, predicate: (run: RunBody['run']) => boolean, timeoutMs = 5000): Promise<RunBody['run']> {
  const deadline = Date.now() + timeoutMs;
  let last: RunBody['run'] | undefined;
  while (Date.now() < deadline) {
    last = (await readRun(id)).run;
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`run ${id} never reached the expected state; last was ${JSON.stringify(last)}`);
}

describe('async generate and the run endpoint (v0.1.6, docs/04 §7.8)', () => {
  it('answers 202 at once, walks queued -> running -> done and records calls, tokens and duration', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const llm: LlmClient = async (request) => {
      await gate;
      return { text: replyFor(request), model: 'group/cheap-models', usage: USAGE, attempts: 1 };
    };
    await boot(llm);

    const started = Date.now();
    const accepted = await generate(DAY);
    // The model is still held, so a synchronous handler could not have answered yet.
    expect(accepted.status).toBe(202);
    expect(Date.now() - started).toBeLessThan(2000);
    const body = (await accepted.json()) as { runId: number; day: string; status: string };
    expect(body.day).toBe(DAY);
    expect(body.status).toBe('queued');
    expect(body.runId).toBeTypeOf('number');

    const observed: string[] = [body.status];
    const deadline = Date.now() + 5000;
    let running: RunBody['run'] | undefined;
    while (Date.now() < deadline && running === undefined) {
      const run = (await readRun(body.runId)).run;
      if (!observed.includes(run.status)) observed.push(run.status);
      if (run.status === 'running') running = run;
      else if (run.status === 'queued') await new Promise((resolve) => setTimeout(resolve, 10));
      else break;
    }
    expect(running).toBeDefined();
    expect(running!.stage).toBe('extract');
    expect(running!.tokens).toBeNull();
    expect(running!.durationMs).toBeGreaterThanOrEqual(0);

    release?.();
    const done = await waitForRun(body.runId, (run) => run.status === 'done');

    expect(observed).not.toContain('done');
    expect(done).toMatchObject({ day: DAY, status: 'done', stage: 'done', error: null, tokens: 450 });
    expect(done.finished).toBeTypeOf('string');
    expect(done.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
    for (const call of done.calls) {
      expect(call.durationMs).toBeTypeOf('number');
      expect(call.usage?.totalTokens).toBe(150);
    }
    expect(db.getRun(body.runId)?.calls).toHaveLength(3);

    const listed = (await (await fetch(`${server!.url}/v1/inbox/${DAY}`)).json()) as { cards: Array<{ id: string }> };
    expect(listed.cards).toHaveLength(1);
  });

  it('marks the run failed with the stage it failed in and the error readable', async () => {
    const llm: LlmClient = async () => {
      throw new Error('llm http 500: upstream down');
    };
    await boot(llm);

    const accepted = await generate(DAY);
    expect(accepted.status).toBe(202);
    const { runId } = (await accepted.json()) as { runId: number };

    const failed = await waitForRun(runId, (run) => run.status === 'failed');

    expect(failed.error).toBe('llm http 500: upstream down');
    expect(failed.stage).toBe('extract');
    expect(failed.tokens).toBeNull();
    expect(db.listDayCards(DAY)).toEqual([]);
  });

  it('answers 409 while the same day already has a generate in flight', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await boot(async (request) => {
      await gate;
      return { text: replyFor(request), model: 'group/cheap-models', usage: USAGE, attempts: 1 };
    });

    const first = await generate(DAY);
    expect(first.status).toBe(202);
    const second = await generate(DAY);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: 'generating', day: DAY });

    release?.();
    const { runId } = (await first.json()) as { runId: number };
    await waitForRun(runId, (run) => run.status === 'done');
  });

  it('refuses before queueing when the day has cards, no transcript or no model', async () => {
    await boot(scriptedLlm());
    const accepted = await generate(DAY);
    expect(accepted.status).toBe(202);
    const { runId } = (await accepted.json()) as { runId: number };
    await waitForRun(runId, (run) => run.status === 'done');

    const again = await generate(DAY);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'already_generated', day: DAY });

    const unknown = await generate('2026-01-01');
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: 'unknown_day' });

    const invalid = await generate('today');
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: 'invalid_day' });

    await server!.close();
    server = undefined;
    await boot(undefined);
    const noModel = await generate(DAY, '?force=1');
    expect(noModel.status).toBe(503);
    expect(await noModel.json()).toMatchObject({ error: 'agent_not_configured' });
  });

  it('keeps ?sync=1 synchronous: the same call answers 200 with the cards', async () => {
    await boot(scriptedLlm());

    const response = await generate(DAY, '?sync=1');

    expect(response.status).toBe(200);
    const body = (await response.json()) as { cards: unknown[]; run: { status: string; tokens: number } };
    expect(body.cards).toHaveLength(1);
    expect(body.run).toMatchObject({ status: 'done', tokens: 450 });
    const run = db.latestRun(DAY)!;
    expect(run).toMatchObject({ status: 'done', stage: 'done', tokens: 450 });
  });

  it('answers 404 for an unknown run and 400 for a run id that is not a number', async () => {
    await boot(scriptedLlm());
    const missing = await fetch(`${server!.url}/v1/runs/987`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: 'unknown_run' });

    const bad = await fetch(`${server!.url}/v1/runs/abc`);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_run_id' });
  });
});

describe('feedback endpoint writes the row and refreshes PREFERENCES.md (v0.1.6)', () => {
  async function seedCard(day: string, template: string): Promise<string> {
    await boot(scriptedLlm());
    await generate(day, '?force=1&sync=1');
    const cards = (await (await fetch(`${server!.url}/v1/inbox/${day}`)).json()) as { cards: Array<{ id: string; template: string }> };
    const card = cards.cards.find((item) => item.template === template);
    return card!.id;
  }

  async function rate(cardId: string, value: string): Promise<Response> {
    return fetch(`${server!.url}/v1/cards/${encodeURIComponent(cardId)}/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback: value }),
    });
  }

  it('appends a feedback row with the card template as its category', async () => {
    const cardId = await seedCard(DAY, 'pattern');

    const response = await rate(cardId, 'not_useful');

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ card: { id: cardId, feedback: 'not_useful' } });
    const rows = db.listFeedback();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cardId, day: DAY, value: 'not_useful', category: 'pattern', at: NOW.toISOString() });
    expect(rows[0]!.reviewId).toMatch(/^run-\d+$/);
  });

  it('suppresses the template in PREFERENCES.md after two consecutive days of not_useful', async () => {
    const cardId = await seedCard(DAY, 'pattern');
    db.insertFeedback({ reviewId: 'run-0', cardId: `c-${YESTERDAY}-01`, day: YESTERDAY, value: 'not_useful', category: 'pattern', at: `${YESTERDAY}T23:50:00.000Z` });

    await rate(cardId, 'not_useful');

    const text = readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8');
    expect(text).toContain('## 卡片偏好');
    expect(text).toContain('- 用户不想要的卡片类型：pattern（连续 2 天没用）');
  });

  it('lifts a dont_show_again when the feedback is cleared', async () => {
    const cardId = await seedCard(DAY, 'pattern');
    await rate(cardId, 'dont_show_again');
    expect(readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8')).toContain('- 用户不想要的卡片类型：pattern（不再推）');

    const cleared = await fetch(`${server!.url}/v1/cards/${encodeURIComponent(cardId)}/feedback`, { method: 'DELETE' });

    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({ card: { id: cardId, feedback: null } });
    expect(db.listFeedback()).toEqual([]);
    expect(readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8')).toContain('- 用户不想要的卡片类型：（无）');

    const missing = await fetch(`${server!.url}/v1/cards/c-${DAY}-99/feedback`, { method: 'DELETE' });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: 'unknown_card' });
  });
});
