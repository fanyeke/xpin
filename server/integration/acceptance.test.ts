import { existsSync, copyFileSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { readWavInfo } from '../src/audio.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { localDay } from '../src/log.ts';
import {warnIfNotReady, WHISPER_READY} from './ready.ts';

const FIXTURE = new URL('./fixtures/say-zh-8s.wav', import.meta.url).pathname;
const MODEL = process.env.XPIN_WHISPER_MODEL ?? join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');
warnIfNotReady('acceptance');

let dataDir: string;
let app: App;
let day: string;

type Timeline = {
  segments: { id: string; durationMs: number; state: string }[];
  utterances: { text: string; start: string; offsetMs: number }[];
  stats: { utteranceCount: number; recordedMs: number };
};

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('timed out waiting for transcription');
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-acceptance-'));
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
      },
      process.cwd(),
    ),
    port: 0,
  };
  app = createApp({ config });
  await app.start();

  const droppedAt = new Date();
  day = localDay(droppedAt);
  const inboxFile = join(dataDir, 'inbox', 'say-zh-8s.wav');
  copyFileSync(FIXTURE, inboxFile);
  utimesSync(inboxFile, droppedAt, droppedAt);

  await waitFor(() => app.db.listSegmentsByState('transcribed').length === 1, 180_000);
}, 300_000);

afterAll(async () => {
  await app?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe.skipIf(!WHISPER_READY)('v0.1.0 acceptance: drop a wav in data/inbox, read the timeline, play a line', () => {
  it('stores a 16 kHz mono copy of the dropped file under data/audio/<day>/', () => {
    const [segment] = app.db.listDaySegments(day);
    expect(segment).toBeDefined();
    const stored = join(dataDir, segment!.path);
    expect(existsSync(stored)).toBe(true);
    const info = readWavInfo(readFileSync(stored));
    expect(info).toMatchObject({ channels: 1, sampleRate: 16_000, bitsPerSample: 16 });
    expect(info.durationMs).toBeGreaterThan(7_000);
    expect(info.durationMs).toBeLessThan(10_000);
  });

  it('serves the timeline JSON with the transcribed text', async () => {
    const timeline = (await fetch(`${app.url}/v1/days/${day}/timeline`).then((r) => r.json())) as Timeline;
    expect(timeline.segments).toHaveLength(1);
    expect(timeline.stats.utteranceCount).toBe(timeline.utterances.length);
    expect(timeline.utterances.map((u) => u.text).join('')).toContain('时间轴');
    // Absolute timestamps are anchored on the drop time, so they sit on the same day.
    expect(localDay(new Date(timeline.utterances[0]!.start))).toBe(day);
  });

  it('renders the timeline page with clickable lines for that day', async () => {
    const html = await fetch(`${app.url}/`).then((r) => r.text());
    expect(html).toContain('时间轴');
    expect(html).toContain(`data-segment="${app.db.listDaySegments(day)[0]!.id}"`);
    expect(html).toContain('data-offset=');
  });

  it('streams the stored audio with byte range support for playback', async () => {
    const segmentId = app.db.listDaySegments(day)[0]!.id;
    const response = await fetch(`${app.url}/v1/audio/${segmentId}`, { headers: { Range: 'bytes=0-3' } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toMatch(/^bytes 0-3\/\d+$/);
    expect(Buffer.from(await response.arrayBuffer()).toString('ascii')).toBe('RIFF');
  });

  it('records the run in the JSON Lines log', () => {
    const logFile = join(dataDir, 'logs', `${localDay(new Date())}.log`);
    const text = readFileSync(logFile, 'utf8');
    expect(text).toContain('ingest.stored');
    expect(text).toContain('asr.transcribed');
  });
});
