import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import {warnIfNotReady, WHISPER_READY} from './ready.ts';
warnIfNotReady('asr-providers');
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AsrContext } from '../src/asr/provider.ts';
import { createSenseVoiceProvider } from '../src/asr/sensevoice-provider.ts';
import { createWhisperRunner } from '../src/asr/whisper-cli.ts';
import { createWhisperProvider } from '../src/asr/whisper-provider.ts';
import type { Utterance } from '../src/types.ts';

// 10 s of `say -v Tingting` speech, 16 kHz mono, recorded 2026-12-30:
// "今天下午三点，我在客厅里整理上周的会议记录。关键词是咖啡和晴空，还有时间轴，最后一句记下来。"
const FIXTURE = new URL('./fixtures/say-zh-10s.wav', import.meta.url).pathname;
const WHISPER_BIN = process.env.XPIN_WHISPER_BIN ?? 'whisper-cli';
const WHISPER_MODEL = process.env.XPIN_WHISPER_MODEL ?? join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');
const SENSEVOICE_MODEL = process.env.ASR_SENSEVOICE_MODEL ?? join(homedir(), '.cache/xpin/models/sense-voice');
const SENSEVOICE_VAD = process.env.ASR_SENSEVOICE_VAD ?? join(homedir(), '.cache/xpin/models/silero_vad.onnx');
const PYTHON = process.env.ASR_SENSEVOICE_PYTHON ?? join(process.cwd(), '.venv', 'bin', 'python');

const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'it-say-10s', startedAt: STARTED_AT.toISOString() };

/** The SenseVoice side needs both the downloaded model (scripts/fetch-models.sh) and the venv. */
const SENSEVOICE_READY =
  existsSync(join(SENSEVOICE_MODEL, 'model.int8.onnx')) && existsSync(SENSEVOICE_VAD) && existsSync(PYTHON);
if (!SENSEVOICE_READY) {
  // Never let a run without the model look like a green SenseVoice check: say what was skipped.
  console.warn(
    `skipped: model missing — sensevoice cases did not run (model at ${SENSEVOICE_MODEL}, vad at ${SENSEVOICE_VAD}, python at ${PYTHON})`,
  );
}

let dataDir: string;
let whisper: Utterance[];
let sensevoice: Utterance[];

const text = (utterances: Utterance[]): string => utterances.map((utterance) => utterance.text).join('');

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-asr-it-'));
  const runWhisper = createWhisperRunner({ whisperBin: WHISPER_BIN, modelPath: WHISPER_MODEL, lang: 'zh', dataDir });
  whisper = await createWhisperProvider(runWhisper).transcribe(FIXTURE, CTX);

  if (SENSEVOICE_READY) {
    sensevoice = await createSenseVoiceProvider({
      python: PYTHON,
      modelDir: SENSEVOICE_MODEL,
      vadModel: SENSEVOICE_VAD,
      language: 'zh',
    }).transcribe(FIXTURE, CTX);
    // The owner reads these two lines side by side when deciding the default provider (docs/04 §6.7).
    console.log(`whisper.cpp : ${text(whisper)}\n sensevoice : ${text(sensevoice)}`);
  }
}, 300_000);

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe.skipIf(!WHISPER_READY)('whisper.cpp on a real 10 s clip (docs/04 §6.2a)', () => {
  it('carries the spoken keywords and stays inside the file', () => {
    expect(text(whisper)).toContain('咖啡');
    expect(text(whisper)).toContain('时间轴');
    expect(whisper.length).toBeGreaterThan(0);
    for (const utterance of whisper) {
      expect(Date.parse(utterance.start)).toBeGreaterThanOrEqual(STARTED_AT.getTime());
      expect(Date.parse(utterance.end)).toBeLessThanOrEqual(STARTED_AT.getTime() + 11_000);
      expect(utterance.asrProvider).toBe('whisper.cpp');
    }
  });
});

describe.skipIf(!SENSEVOICE_READY)('SenseVoice on the same 10 s clip (docs/04 §6.2b)', () => {
  it('transcribes the same speech into the same keywords', () => {
    expect(text(sensevoice)).toContain('咖啡');
    expect(text(sensevoice)).toContain('时间轴');
    expect(sensevoice.length).toBeGreaterThan(0);
    expect(sensevoice.every((utterance) => utterance.asrProvider === 'sensevoice')).toBe(true);
  });

  it('gives both providers the same utterance shape for the same wav', () => {
    expect(Object.keys(sensevoice[0]!).sort()).toEqual(Object.keys(whisper[0]!).sort());
    expect(sensevoice[0]!.segmentId).toBe(CTX.segmentId);
    expect(sensevoice[0]!.day).toBe('2026-12-29');
    expect(Date.parse(sensevoice[0]!.start)).toBeGreaterThanOrEqual(STARTED_AT.getTime());
    expect(Date.parse(sensevoice.at(-1)!.end)).toBeLessThanOrEqual(STARTED_AT.getTime() + 11_000);
  });
});
