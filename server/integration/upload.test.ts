import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {warnIfNotReady, WHISPER_READY} from './ready.ts';
warnIfNotReady('upload');
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { readWavInfo } from '../src/audio.ts';
import { loadConfig, type Config } from '../src/config.ts';

// 2.0 s of say -v Tingting speech converted to 16 kHz mono, recorded 2026-12-30: "上传第二段音频".
const FIXTURE = new URL('./fixtures/say-zh-2s.wav', import.meta.url).pathname;
const MODEL = process.env.XPIN_WHISPER_MODEL ?? join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');
/** Built from local clock components, so 10:00 on Dec 29 is Dec 29 in whatever zone the test runs. */
const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const DAY = '2026-12-29';
const SEGMENT_ID = 'pixel8-20261229-0007';

let dataDir: string;
let app: App;

type Timeline = {
  day: string;
  segments: { id: string; state: string; durationMs: number }[];
  utterances: { text: string }[];
  stats: { utteranceCount: number };
};

async function waitForTranscribed(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const segment = app.db.getSegment(SEGMENT_ID);
    if (segment?.state === 'transcribed') return;
    if (segment?.state === 'failed') throw new Error(`transcription failed: ${segment.error}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('timed out waiting for transcription');
}

/** The phone's request, as docs/dev/server.md documents it. */
function put(): Promise<Response> {
  return fetch(`${app.url}/v1/segments/${SEGMENT_ID}`, {
    method: 'PUT',
    headers: {
      authorization: 'Bearer integration-test-token',
      'content-type': 'audio/wav',
      'x-xpin-device-id': 'pixel8',
      'x-xpin-started-at': STARTED_AT.toISOString(),
      'x-xpin-duration-ms': '2045',
      'x-xpin-format': 'wav',
      'x-xpin-sample-rate': '16000',
      'x-xpin-trigger': 'vad',
    },
    body: readFileSync(FIXTURE),
  });
}

async function timeline(): Promise<Timeline> {
  return (await fetch(`${app.url}/v1/days/${DAY}/timeline`).then((r) => r.json())) as Timeline;
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-upload-it-'));
  // Real config parsing with an ephemeral port: these cases transcribe with whisper only.
  const config: Config = {
    ...loadConfig(
      {
        XPIN_DATA_DIR: dataDir,
        XPIN_WHISPER_BIN: process.env.XPIN_WHISPER_BIN,
        XPIN_WHISPER_MODEL: MODEL,
        XPIN_FFMPEG_BIN: process.env.XPIN_FFMPEG_BIN,
        XPIN_POLL_MS: '100',
        ASR_PROVIDER: 'whisper',
        // This case predates pairing; the bearer check itself is covered by test/auth-http.test.ts.
        XPIN_SKIP_AUTH: '1',
      },
      process.cwd(),
    ),
    port: 0,
  };
  app = createApp({ config });
  await app.start();

  const response = await put();
  if (response.status !== 201) throw new Error(`PUT answered ${response.status}: ${await response.text()}`);
  await waitForTranscribed(180_000);
}, 300_000);

afterAll(async () => {
  await app?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe.skipIf(!WHISPER_READY)('v0.1.1 upload: PUT a real 2 s clip and read it back from the day timeline', () => {
  it('has the local model the project promises instead of skipping', () => {
    expect(existsSync(MODEL), `model not found at ${MODEL}`).toBe(true);
  });

  it('stores the clip as the canonical format under the start time\'s local day', () => {
    const segment = app.db.getSegment(SEGMENT_ID);
    expect(segment).toMatchObject({ day: DAY, startedAt: STARTED_AT.toISOString(), deviceId: 'pixel8', trigger: 'vad' });
    const info = readWavInfo(readFileSync(join(dataDir, segment!.path)));
    expect(info).toMatchObject({ channels: 1, sampleRate: 16_000, bitsPerSample: 16 });
    expect(info.durationMs).toBeGreaterThan(1_800);
    expect(info.durationMs).toBeLessThan(2_300);
    expect(segment!.durationMs).toBe(info.durationMs);
  });

  it('lists the segment transcribed with its text in /v1/days/{day}/timeline', async () => {
    const body = await timeline();
    expect(body.day).toBe(DAY);
    expect(body.segments.map((s) => s.id)).toEqual([SEGMENT_ID]);
    expect(body.segments[0]!.state).toBe('transcribed');
    const text = body.utterances.map((u) => u.text).join('');
    expect(text).toContain('上传');
    expect(text).toContain('音频');
    expect(body.stats.utteranceCount).toBe(body.utterances.length);
  });

  it('answers 204 on a repeated PUT, replaces the row and transcribes it again without duplicating it', async () => {
    const response = await put();
    expect(response.status).toBe(204);
    // The queue is woken before the response arrives, so the row may already be in flight; it must be live.
    const state = app.db.getSegment(SEGMENT_ID)!.state;
    expect(['received', 'transcribing', 'transcribed']).toContain(state);

    await waitForTranscribed(180_000);
    const body = await timeline();
    expect(body.segments.map((s) => s.id)).toEqual([SEGMENT_ID]);
    expect(body.utterances.length).toBeGreaterThan(0);
  }, 200_000);
});
