import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCardPipeline } from '../src/agent/pipeline.ts';
import type { LlmClient } from '../src/agent/llm.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createMemoryStore } from '../src/memory/store.ts';
import { createPairing } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const STARTED = new Date(2026, 11, 29, 9, 2, 11);
const DAY = localDay(STARTED);
const NOW = new Date(2026, 11, 29, 23, 40, 0);

let dataDir: string;
let db: XpinDb;
let server: HttpServer;
let closed = false;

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

const PATCHES = JSON.stringify({ patches: [] });

const CARDS = JSON.stringify({
  cards: [
    {
      template: 'event',
      title: '答应周三前给文档',
      html: '<h4>答应周三前给文档</h4><p class="ctx">对方问了分页参数</p>',
      eventIds: ['e1'],
      evidence: [{ segmentId: 'seg-1', offsetMs: 8000, quote: '文档我周三前给你' }],
    },
  ],
});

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

function scriptedLlm(replies: string[]): LlmClient {
  const queue = [...replies];
  return async () => {
    const text = queue.shift();
    if (text === undefined) throw new Error('unexpected extra model call');
    return { text, model: 'group/cheap-models', usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 }, attempts: 1 };
  };
}

async function boot(llm: LlmClient | undefined, designDir?: string): Promise<void> {
  const log = createLogger({ dir: join(dataDir, 'logs'), now: () => NOW });
  // The inbox routes are token-guarded (v0.1.3); these tests are about the card pipeline, not auth,
  // so they run the local CI escape hatch the other route tests use.
  const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  const memory = createMemoryStore({ dir: join(dataDir, 'memory') });
  const cards = llm === undefined ? undefined : createCardPipeline({ db, llm, log, memory, now: () => NOW });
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
    ...(cards === undefined ? {} : { cards }),
    ...(designDir === undefined ? {} : { designDir }),
  });
}

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-inbox-api-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  const record = segment();
  db.insertSegment(record);
  mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
  writeFileSync(join(dataDir, record.path), makeWav({ seconds: 2 }));
  db.saveUtterances('seg-1', [utterance()]);
  closed = false;
});

afterEach(async () => {
  if (!closed) await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

// These cases cover the synchronous path; the async 202 flow lives in runs-api.test.ts.
const generate = (day: string, query = ''): Promise<Response> => {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  params.set('sync', '1');
  return fetch(`${server.url}/v1/inbox/${day}/generate?${params.toString()}`, { method: 'POST' });
};

describe('inbox API (docs/04 §4: generate, list, feedback)', () => {
  it('lists an empty inbox for a day that has none', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    const response = await fetch(`${server.url}/v1/inbox/${DAY}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ day: DAY, cards: [] });
  });

  it('generates cards and returns them in the same shape the list endpoint uses', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    const generated = await generate(DAY);
    expect(generated.status).toBe(200);
    const body = (await generated.json()) as { day: string; cards: Array<Record<string, unknown>>; run: Record<string, unknown> };
    expect(body.day).toBe(DAY);
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({ id: `c-${DAY}-01`, template: 'event', title: '答应周三前给文档', feedback: null });
    expect(body.run).toMatchObject({ day: DAY, status: 'done', tokens: 300 });

    const listed = (await (await fetch(`${server.url}/v1/inbox/${DAY}`)).json()) as { cards: unknown[] };
    expect(listed.cards).toEqual(body.cards);
  });

  it('answers 409 when the day already has cards, and regenerates with force=1', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS, PATCHES, EXTRACT, CARDS, PATCHES]));
    await generate(DAY);

    const again = await generate(DAY);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'already_generated', day: DAY });

    const forced = await generate(DAY, '?force=1');
    expect(forced.status).toBe(200);
    const body = (await forced.json()) as { cards: unknown[] };
    expect(body.cards).toHaveLength(1);
  });

  it('answers 404 when the day has no transcript to work from', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    const response = await generate('2026-01-01');
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'unknown_day', day: '2026-01-01' });
  });

  it('answers 400 for a day that is not a date', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    const response = await generate('today');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_day' });
  });

  it('answers 503 when no model is configured', async () => {
    await boot(undefined);
    const response = await generate(DAY);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: 'agent_not_configured' });
  });

  it('answers 502 with the reason when the model call fails', async () => {
    await boot(async () => {
      throw new Error('llm http 500: upstream down');
    });
    const response = await generate(DAY);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: 'agent_failed', detail: 'llm http 500: upstream down' });
  });

  it('answers 409 while a generate for the same day is still running', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await boot(async (request) => {
      await gate;
      const text = request.messages[0]!.content.includes('事件抽取') ? EXTRACT : CARDS;
      return { text, model: 'group/cheap-models', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, attempts: 1 };
    });

    const first = generate(DAY);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = await generate(DAY);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: 'generating' });

    release?.();
    expect((await first).status).toBe(200);
  });

  it('records feedback on a card and returns the updated card', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    await generate(DAY);

    const response = await fetch(`${server.url}/v1/cards/c-${DAY}-01/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback: 'useful' }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ card: { id: `c-${DAY}-01`, feedback: 'useful' } });

    const listed = (await (await fetch(`${server.url}/v1/inbox/${DAY}`)).json()) as { cards: Array<{ feedback: string }> };
    expect(listed.cards[0]!.feedback).toBe('useful');
  });

  it('rejects an unknown feedback value, an unknown card and a malformed body', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    await generate(DAY);

    const bad = await fetch(`${server.url}/v1/cards/c-${DAY}-01/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback: 'meh' }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_feedback' });

    const missing = await fetch(`${server.url}/v1/cards/c-${DAY}-99/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback: 'useful' }),
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: 'unknown_card' });

    const malformed = await fetch(`${server.url}/v1/cards/c-${DAY}-01/feedback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oh no' });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: 'invalid_body' });
  });

  it('accepts all three feedback values', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]));
    await generate(DAY);
    for (const feedback of ['useful', 'not_useful', 'dont_show_again']) {
      const response = await fetch(`${server.url}/v1/cards/c-${DAY}-01/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ feedback }),
      });
      expect(response.status).toBe(200);
    }
  });
});

describe('inbox page and theme assets (docs/04 §8.2)', () => {
  it('serves the inbox page with the day cards, listen button and feedback links', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]), DESIGN_DIR);
    await generate(DAY);

    const response = await fetch(`${server.url}/inbox/${DAY}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const html = await response.text();
    expect(html).toContain('答应周三前给文档');
    expect(html).toContain('class="play"');
    expect(html).toContain('data-segment="seg-1"');
    expect(html).toContain('data-feedback="useful"');
    expect(html).toContain('/themes/hoshizora/cover.webp');
  });

  it('serves the empty inbox page with a generate button for a day without cards', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]), DESIGN_DIR);
    const html = await (await fetch(`${server.url}/inbox/${DAY}`)).text();
    expect(html).toContain('这一天还没有卡片');
    expect(html).toContain('data-generate');
  });

  it('shows only the rated cards when the filter asks for them', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]), DESIGN_DIR);
    await generate(DAY);
    await fetch(`${server.url}/v1/cards/c-${DAY}-01/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback: 'useful' }),
    });

    const html = await (await fetch(`${server.url}/inbox/${DAY}?filter=feedback`)).text();
    expect(html).toContain('已记下');
    expect(html).toContain('已反馈 1');
  });

  it('rejects a day that is not a date', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]), DESIGN_DIR);
    const response = await fetch(`${server.url}/inbox/today`);
    expect(response.status).toBe(400);
  });

  it('serves the theme cover from the design directory', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]), DESIGN_DIR);
    const response = await fetch(`${server.url}/themes/hoshizora/cover.webp`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000);

    const manifest = await fetch(`${server.url}/themes/themes.json`);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toContain('application/json');
  });

  it('refuses a theme path that climbs out of the themes directory', async () => {
    await boot(scriptedLlm([EXTRACT, CARDS]), DESIGN_DIR);
    for (const path of ['/themes/../AGENTS.md', '/themes/%2e%2e/AGENTS.md', '/themes/hoshizora/../../.env.local']) {
      const response = await fetch(`${server.url}${path}`, { method: 'GET' });
      expect(response.status).not.toBe(200);
    }
  });
});
