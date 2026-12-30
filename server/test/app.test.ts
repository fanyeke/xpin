import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, type App } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import type { Transcode } from '../src/ingest.ts';
import type { WhisperRunner } from '../src/asr/whisper-cli.ts';
import { createWhisperProvider } from '../src/asr/whisper-provider.ts';
import { createRetention } from '../src/retention.ts';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/whisper-zh-tokens.json', import.meta.url), 'utf8')) as unknown;
const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
/** Clock injected into the app: an hour later, so a file stamped 10:00 counts as settled. */
const NOW = new Date(2026, 11, 29, 11, 0, 0);
const DAY = '2026-12-29';

let dataDir: string;
let app: App | undefined;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-app-'));
});

afterEach(async () => {
  await app?.stop();
  app = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

function config(): Config {
  return {
    ...loadConfig(
      { XPIN_DATA_DIR: dataDir, XPIN_WHISPER_MODEL: '/models/ggml-large-v3-turbo.bin', XPIN_POLL_MS: '10' },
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

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for the app to settle');
}

describe('app wiring (docs/04 v0.1.0 completion: drop a file, read the timeline, play a line)', () => {
  it('creates the documented data layout on start', async () => {
    app = createApp({ config: config(), transcode: fakeTranscode, providers: [createWhisperProvider(fakeWhisper)] });
    await app.start();

    expect(existsSync(join(dataDir, 'inbox'))).toBe(true);
    expect(existsSync(join(dataDir, 'db', 'xpin.sqlite'))).toBe(true);
    expect(existsSync(join(dataDir, 'logs'))).toBe(true);
    for (const file of ['USER', 'PEOPLE', 'PROJECTS', 'PATTERNS', 'PREFERENCES']) {
      expect(existsSync(join(dataDir, 'memory', `${file}.md`))).toBe(true);
    }
  });

  it('turns a dropped file into timeline text and audio the page can play', async () => {
    app = createApp({ config: config(), transcode: fakeTranscode, providers: [createWhisperProvider(fakeWhisper)], now: () => NOW });
    await app.start();

    const inboxFile = join(dataDir, 'inbox', 'talk.wav');
    writeFileSync(inboxFile, 'raw audio');
    utimesSync(inboxFile, RECORDED_AT, RECORDED_AT);

    await waitFor(() => app!.db.listDayUtterances(DAY).length === 8);

    const timeline = (await fetch(`${app.url}/v1/days/${DAY}/timeline`).then((r) => r.json())) as { utterances: { text: string }[]; segments: { id: string }[] };
    expect(timeline.utterances[0].text).toBe('今天早上8点半起床,先煮了一杯咖啡,');
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(true);

    const segmentId = timeline.segments[0].id as string;
    const audio = await fetch(`${app.url}/v1/audio/${segmentId}`, { headers: { Range: 'bytes=0-3' } });
    expect(audio.status).toBe(206);
    expect(await audio.text()).toBe('RIFF');

    const page = await fetch(`${app.url}/`).then((r) => r.text());
    expect(page).toContain('今天早上8点半起床');

    await app.stop();
  });

  it('serves the retention plan and runs the clean through the assembled server (docs/04 §9.3)', async () => {
    app = createApp({
      config: config(),
      transcode: fakeTranscode,
      providers: [createWhisperProvider(fakeWhisper)],
      now: () => NOW,
    });
    await app.start();

    const preview = await fetch(`${app.url}/admin/retention/preview`).then((r) => r.json());
    expect(preview).toMatchObject({ audioDays: 30, transcriptDays: 365 });

    const inboxFile = join(dataDir, 'inbox', 'talk.wav');
    writeFileSync(inboxFile, 'raw audio');
    utimesSync(inboxFile, RECORDED_AT, RECORDED_AT);
    await waitFor(() => app!.db.listDayUtterances(DAY).length === 8);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(true);

    // The app's own retention service, pointed at a clock 31 days later, purges only the audio.
    const later = createRetention({
      dataDir,
      db: app.db,
      log: app.log,
      audioDays: 30,
      transcriptDays: 365,
      runAt: '03:30',
      now: () => new Date(2027, 0, 29, 4, 0, 0),
    });
    expect(later.run().purgedAudio.map((plan) => plan.day)).toEqual([DAY]);
    expect(existsSync(join(dataDir, 'audio', DAY))).toBe(false);
    expect(app.db.listDayUtterances(DAY)).toHaveLength(8);
    expect((await fetch(`${app.url}/v1/audio/${app.db.listDaySegments(DAY)[0]!.id}`)).status).toBe(410);
  });

  it('keeps the index consistent when the same file is scanned again', async () => {
    app = createApp({ config: config(), transcode: fakeTranscode, providers: [createWhisperProvider(fakeWhisper)], now: () => NOW });
    await app.start();

    const inboxFile = join(dataDir, 'inbox', 'talk.wav');
    writeFileSync(inboxFile, 'raw audio');
    utimesSync(inboxFile, RECORDED_AT, RECORDED_AT);
    await waitFor(() => app!.db.listDayUtterances(DAY).length === 8);

    // A new mtime changes the watcher's per-file signature, so it really ingests the same content
    // again; re-writing with the same signature only proves the in-memory skip. The second file
    // sorts after talk.wav and is handled by the same scan pass, which is what we wait on, so no
    // fixed sleep decides the outcome.
    const touched = new Date(RECORDED_AT.getTime() + 2000);
    writeFileSync(inboxFile, 'raw audio');
    utimesSync(inboxFile, touched, touched);
    const later = join(dataDir, 'inbox', 'zz-later.wav');
    writeFileSync(later, 'other raw audio');
    utimesSync(later, RECORDED_AT, RECORDED_AT);
    await waitFor(() => app!.db.listDaySegments(DAY).length === 2);

    const segments = app.db.listDaySegments(DAY);
    const talk = segments.find((segment) => segment.sourceName === 'talk.wav');
    expect(talk, 'the re-scanned drop kept its row').toBeDefined();
    expect(segments.filter((segment) => segment.sourceName === 'talk.wav')).toHaveLength(1);
    expect(app.db.listDayUtterances(DAY).filter((u) => u.segmentId === talk!.id)).toHaveLength(8);
  });
});
