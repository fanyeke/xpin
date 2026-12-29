import { describe, expect, it } from 'vitest';
import type { AsrContext } from '../src/asr/provider.ts';
import { parseSenseVoiceOutput } from '../src/asr/sensevoice-json.ts';
import {
  buildSenseVoiceArgs,
  createSenseVoiceProvider,
  SENSEVOICE_PROVIDER_ID,
  type CommandRunner,
} from '../src/asr/sensevoice-provider.ts';

const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'pixel8-20261229-0007', startedAt: STARTED_AT.toISOString() };
const WAV = '/data/audio/2026-12-29/pixel8-20261229-0007.wav';

/**
 * What `sensevoice_transcribe.py` prints for integration/fixtures/say-zh-8s.wav on 2026-12-30
 * (sherpa-onnx 2.0.4, SenseVoice int8 2025-09-09, Silero VAD): one JSON object, no word timestamps.
 */
const STDOUT = JSON.stringify({
  lines: [
    { startMs: 40, endMs: 1540, text: '今天上午十点' },
    { startMs: 1770, endMs: 7000, text: '我在时间轴上测试中文转写关键词是咖啡和晴空' },
    { startMs: 7300, endMs: 8610, text: '还有时间轴' },
  ],
});

const options = {
  python: '/srv/xpin/.venv/bin/python',
  scriptPath: '/srv/xpin/src/asr/sensevoice_transcribe.py',
  modelDir: '/Users/Admin/.cache/xpin/models/sense-voice',
  vadModel: '/Users/Admin/.cache/xpin/models/silero_vad.onnx',
  language: 'zh',
};

describe('SenseVoice output parsing (docs/04 §6.2b)', () => {
  it('reads the VAD segments the helper prints as start/end millisecond lines', () => {
    expect(parseSenseVoiceOutput(STDOUT)).toEqual([
      { startMs: 40, endMs: 1540, text: '今天上午十点' },
      { startMs: 1770, endMs: 7000, text: '我在时间轴上测试中文转写关键词是咖啡和晴空' },
      { startMs: 7300, endMs: 8610, text: '还有时间轴' },
    ]);
  });

  it('fails loudly on output that is not the helper contract', () => {
    expect(() => parseSenseVoiceOutput('today ten o clock')).toThrow(/SenseVoice output/);
    expect(() => parseSenseVoiceOutput('{"lines":[{"startMs":"0","endMs":1,"text":"x"}]}')).toThrow(/SenseVoice output/);
    expect(() => parseSenseVoiceOutput('{"lines":[{"startMs":5,"endMs":1,"text":"x"}]}')).toThrow(/SenseVoice output/);
    expect(() => parseSenseVoiceOutput('{}')).toThrow(/SenseVoice output/);
  });

  it('drops the empty lines SenseVoice produces over pure silence', () => {
    const lines = parseSenseVoiceOutput('{"lines":[{"startMs":0,"endMs":500,"text":"  "},{"startMs":600,"endMs":900,"text":"在"}]}');
    expect(lines).toEqual([{ startMs: 600, endMs: 900, text: '在' }]);
  });
});

describe('SenseVoice provider (docs/04 §6.2b, no word timestamps so VAD boundaries are the timestamps)', () => {
  it('folds adjacent VAD segments into one playable utterance on the segment clock', async () => {
    const calls: { bin: string; args: string[] }[] = [];
    const run: CommandRunner = async (bin, args) => {
      calls.push({ bin, args });
      return { stdout: STDOUT, stderr: '' };
    };
    const provider = createSenseVoiceProvider({ ...options, run });

    const utterances = await provider.transcribe(WAV, CTX);

    expect(provider.id).toBe(SENSEVOICE_PROVIDER_ID);
    expect(calls[0]!.bin).toBe(options.python);
    expect(utterances).toEqual([
      {
        id: 'pixel8-20261229-0007-u0000',
        day: '2026-12-29',
        start: new Date(STARTED_AT.getTime() + 40).toISOString(),
        end: new Date(STARTED_AT.getTime() + 8610).toISOString(),
        text: '今天上午十点我在时间轴上测试中文转写关键词是咖啡和晴空还有时间轴',
        segmentId: 'pixel8-20261229-0007',
        offsetMs: 40,
        asrProvider: 'sensevoice',
      },
    ]);
  });

  it('keeps a real pause as a sentence boundary', async () => {
    const run: CommandRunner = async () => ({
      stdout: '{"lines":[{"startMs":0,"endMs":1200,"text":"先说一件事"},{"startMs":3000,"endMs":4200,"text":"然后再说另一件"}]}',
      stderr: '',
    });
    const provider = createSenseVoiceProvider({ ...options, run });

    const utterances = await provider.transcribe(WAV, CTX);

    expect(utterances.map((u) => u.text)).toEqual(['先说一件事', '然后再说另一件']);
    expect(utterances.map((u) => u.offsetMs)).toEqual([0, 3000]);
    expect(utterances.map((u) => u.id)).toEqual([
      'pixel8-20261229-0007-u0000',
      'pixel8-20261229-0007-u0001',
    ]);
  });

  it('splits a VAD stretch with no pause inside it into playable lines', async () => {
    // A 15 s VAD segment with no punctuation: one atom of 100 characters covering 15 000 ms.
    const long = '今天上午十点我在时间轴上测试中文转写'.repeat(5).slice(0, 100).padEnd(100, '好');
    expect(long).toHaveLength(100);
    const run: CommandRunner = async () => ({
      stdout: JSON.stringify({ lines: [{ startMs: 0, endMs: 15_000, text: long }] }),
      stderr: '',
    });
    const provider = createSenseVoiceProvider({ ...options, run });

    const utterances = await provider.transcribe(WAV, CTX);

    expect(utterances.map((u) => u.text)).toEqual([long.slice(0, 60), long.slice(60)]);
    expect(utterances.map((u) => u.offsetMs)).toEqual([0, 9_000]);
    expect(utterances[1]!.end).toBe(new Date(STARTED_AT.getTime() + 15_000).toISOString());
  });

  it('asks the helper for the configured model, VAD and language', () => {
    expect(
      buildSenseVoiceArgs({
        scriptPath: options.scriptPath,
        modelDir: options.modelDir,
        vadModel: options.vadModel,
        wavPath: WAV,
        language: 'zh',
      }),
    ).toEqual([
      '/srv/xpin/src/asr/sensevoice_transcribe.py',
      '--model-dir',
      '/Users/Admin/.cache/xpin/models/sense-voice',
      '--vad-model',
      '/Users/Admin/.cache/xpin/models/silero_vad.onnx',
      '--wav',
      '/data/audio/2026-12-29/pixel8-20261229-0007.wav',
      '--language',
      'zh',
    ]);
  });

  it('reports a helper crash as a provider failure instead of an empty transcript', async () => {
    const run: CommandRunner = async () => {
      throw new Error('sensevoice_transcribe.py failed (exit 2): model.int8.onnx not found');
    };
    const provider = createSenseVoiceProvider({ ...options, run });

    await expect(provider.transcribe(WAV, CTX)).rejects.toThrow(/model.int8.onnx not found/);
  });
});
