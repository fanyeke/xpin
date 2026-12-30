import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWhisperRunner } from '../src/asr/whisper-cli.ts';
import { toSentences, type Sentence } from '../src/asr/whisper-json.ts';

// 8.3 s of say -v Tingting speech, converted to 16 kHz mono, recorded 2026-12-30:
// "今天上午十点，我在时间轴上测试中文转写。关键词是咖啡和晴空，还有时间轴。"
const FIXTURE = new URL('./fixtures/say-zh-8s.wav', import.meta.url).pathname;
const BIN = process.env.XPIN_WHISPER_BIN ?? 'whisper-cli';
const MODEL = process.env.XPIN_WHISPER_MODEL ?? join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');
import {warnIfNotReady, WHISPER_READY} from './ready.ts';
warnIfNotReady('whisper-cli');

let dataDir: string;
let sentences: Sentence[];

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-whisper-it-'));
  const runWhisper = createWhisperRunner({
    whisperBin: BIN,
    modelPath: MODEL,
    lang: 'zh',
    dataDir,
  });
  sentences = toSentences(await runWhisper({ segmentId: 'it-fixture', wavPath: FIXTURE }));
}, 180_000);

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe.skipIf(!WHISPER_READY)('whisper-cli integration (docs/04 §6.2a, real model on this machine)', () => {
  it('has the local model the project promises instead of skipping', () => {
    // A missing model is a real failure: this machine is the CI box (scripts/ci.sh).
    expect(existsSync(MODEL), `model not found at ${MODEL}`).toBe(true);
  });

  it('transcribes the fixture into timestamped sentences carrying the spoken keywords', () => {
    const text = sentences.map((s) => s.text).join('');
    expect(text).toContain('时间轴');
    expect(text).toContain('咖啡');
    expect(sentences.length).toBeGreaterThan(0);
  });

  it('keeps every timestamp inside the 8.3 s file and in order', () => {
    let previousEnd = 0;
    for (const sentence of sentences) {
      expect(sentence.offsetMs).toBeGreaterThanOrEqual(previousEnd);
      expect(sentence.endOffsetMs).toBeGreaterThan(sentence.offsetMs);
      expect(sentence.endOffsetMs).toBeLessThanOrEqual(9_000);
      previousEnd = sentence.endOffsetMs;
    }
  });
});
