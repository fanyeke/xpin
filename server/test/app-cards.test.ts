import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import type { LlmClient, LlmRequest } from '../src/agent/llm.ts';
import type { WhisperRunner } from '../src/asr/whisper-cli.ts';
import { createWhisperProvider } from '../src/asr/whisper-provider.ts';
import { localDay } from '../src/log.ts';
import type { Transcode } from '../src/ingest.ts';

const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 11, 0, 0);
const DAY = localDay(RECORDED_AT);
/** Recorded whisper-cli -ojf output, the same fixture the v0.1.0 tests use. */
const recorded = JSON.parse(readFileSync(new URL('./fixtures/whisper-zh-tokens.json', import.meta.url), 'utf8')) as unknown;

let dataDir: string;
let app: App | undefined;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-app-cards-'));
});

afterEach(async () => {
  await app?.stop();
  app = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

function config(): Config {
  return {
    ...loadConfig(
      {
        XPIN_DATA_DIR: dataDir,
        XPIN_WHISPER_MODEL: '/models/ggml-large-v3-turbo.bin',
        XPIN_POLL_MS: '10',
        // The inbox routes carry the v0.1.3 token guard; this file tests the card pipeline, not auth.
        XPIN_SKIP_AUTH: '1',
      },
      process.cwd(),
    ),
    port: 0,
  };
}

const fakeTranscode: Transcode = async ({ dest }) => {
  mkdirSync(join(dest, '..'), { recursive: true });
  writeFileSync(dest, Buffer.from('RIFF-fake'));
  return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 960_000, durationMs: 30_000 };
};

const fakeWhisper: WhisperRunner = async () => recorded;

/** The segment id is only known after ingest, so the fake model cites it from the live index. */
function makeLlm(segmentId: () => string): LlmClient {
  return async (request: LlmRequest) => {
    const extract = JSON.stringify({
      events: [
        {
          id: 'e1',
          title: '上午 10 点开会',
          what: '提到上午十点开会，讨论下周的安排',
          quotes: ['上午10点开会'],
          segmentId: segmentId(),
          offsetMs: 0,
          salience: 4,
          kind: 'task',
        },
      ],
    });
    const cards = JSON.stringify({
      cards: [
        {
          template: 'event',
          title: '上午 10 点开会',
          html: '<h4>上午 10 点开会</h4><p class="ctx">转写里提到了开会时间</p>',
          eventIds: ['e1'],
          evidence: [{ segmentId: segmentId(), offsetMs: 0 }],
        },
      ],
    });
    const system = request.messages[0]!.content;
    return {
      text: system.includes('事件抽取') ? extract : system.includes('记忆') ? '{"patches":[]}' : cards,
      model: 'group/cheap-models',
      usage: { promptTokens: 200, completionTokens: 80, totalTokens: 280 },
      attempts: 1,
    };
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for the app to settle');
}

describe('app wiring for cards (v0.1.4)', () => {
  it('answers 503 on generate when no model is configured', async () => {
    app = createApp({ config: config(), transcode: fakeTranscode, providers: [createWhisperProvider(fakeWhisper)], now: () => NOW });
    await app.start();
    const response = await fetch(`${app.url}/v1/inbox/${DAY}/generate`, { method: 'POST' });
    expect(response.status).toBe(503);
  });

  it('turns a dropped file into cards through the injected model', async () => {
    app = createApp({
      config: config(),
      transcode: fakeTranscode,
      providers: [createWhisperProvider(fakeWhisper)],
      now: () => NOW,
      llm: makeLlm(() => app?.db.listDaySegments(DAY)[0]?.id ?? ''),
    });
    await app.start();

    mkdirSync(join(dataDir, 'inbox'), { recursive: true });
    const inboxFile = join(dataDir, 'inbox', 'talk.wav');
    writeFileSync(inboxFile, Buffer.from('RIFF-fake'));
    // The watcher ignores files modified within the last second, so backdate the drop.
    utimesSync(inboxFile, RECORDED_AT, RECORDED_AT);
    await waitFor(() => app?.db.listDayUtterances(DAY).length === 8);

    const response = await fetch(`${app.url}/v1/inbox/${DAY}/generate?sync=1`, { method: 'POST' });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { cards: Array<{ id: string; title: string; evidence: unknown[] }> };
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]!.title).toBe('上午 10 点开会');
    expect(body.cards[0]!.evidence).toHaveLength(1);

    const page = await (await fetch(`${app.url}/inbox/${DAY}`)).text();
    expect(page).toContain('上午 10 点开会');
    expect(page).toContain('class="play"');
    expect(page).toContain('/themes/hoshizora/cover.webp');
    expect(app.db.latestRun(DAY)?.tokens).toBe(840);
  });
});
