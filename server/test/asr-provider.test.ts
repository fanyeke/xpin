import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WhisperRunner } from '../src/asr/whisper-cli.ts';
import type { Sentence } from '../src/asr/whisper-json.ts';
import { utterancesFromSentences, type AsrContext, type AsrProvider } from '../src/asr/provider.ts';
import { createWhisperProvider, WHISPER_PROVIDER_ID } from '../src/asr/whisper-provider.ts';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/whisper-zh-tokens.json', import.meta.url), 'utf8')) as unknown;
/** Built from local clock components, so 10:00 on Dec 29 stays Dec 29 in whatever zone the test runs. */
const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'pixel8-20261229-0007', startedAt: STARTED_AT.toISOString() };
const WAV = '/tmp/same-clip.wav';

/** First line of the recorded whisper fixture, spelled out as the oracle instead of re-parsed. */
const FIRST_SENTENCE: Sentence = {
  index: 0,
  offsetMs: 60,
  endOffsetMs: 4170,
  text: '今天早上8点半起床,先煮了一杯咖啡,',
};

const UTTERANCE_KEYS = ['asrProvider', 'day', 'end', 'id', 'offsetMs', 'segmentId', 'start', 'text'];

describe('ASR provider contract (docs/04 §6.2)', () => {
  it('turns whisper.cpp JSON into utterances anchored on the segment start', async () => {
    const calls: { segmentId: string; wavPath: string }[] = [];
    const run: WhisperRunner = async (input) => {
      calls.push({ segmentId: input.segmentId, wavPath: input.wavPath });
      return recorded;
    };

    const utterances = await createWhisperProvider(run).transcribe(WAV, CTX);

    expect(calls).toEqual([{ segmentId: CTX.segmentId, wavPath: WAV }]);
    expect(utterances[0]).toEqual({
      id: 'pixel8-20261229-0007-u0000',
      day: '2026-12-29',
      start: new Date(STARTED_AT.getTime() + 60).toISOString(),
      end: new Date(STARTED_AT.getTime() + 4170).toISOString(),
      text: '今天早上8点半起床,先煮了一杯咖啡,',
      segmentId: CTX.segmentId,
      offsetMs: 60,
      asrProvider: WHISPER_PROVIDER_ID,
    });
  });

  it('gives two different providers the same Utterance shape for the same WAV', async () => {
    const whisper = createWhisperProvider(async () => recorded);
    const mock: AsrProvider = {
      id: 'mock-provider',
      transcribe: async (_wav, ctx) => utterancesFromSentences('mock-provider', ctx, [FIRST_SENTENCE]),
    };

    const [fromWhisper, fromMock] = [
      await whisper.transcribe(WAV, CTX),
      await mock.transcribe(WAV, CTX),
    ];

    expect(whisper.id).toBe('whisper.cpp');
    expect(Object.keys(fromWhisper[0]!).sort()).toEqual(UTTERANCE_KEYS);
    expect(Object.keys(fromMock[0]!).sort()).toEqual(UTTERANCE_KEYS);
    expect(fromWhisper[0]!.start).toBe(new Date(STARTED_AT.getTime() + 60).toISOString());
    expect(fromWhisper[0]!.day).toBe('2026-12-29');
    // Same audio, same sentence: everything but the provider that produced it matches.
    expect(fromMock[0]).toEqual({ ...fromWhisper[0], asrProvider: 'mock-provider' });
  });

  it('stamps each provider id into its own utterances so a fallback cannot lie about its source', async () => {
    const sentences: Sentence[] = [{ index: 0, offsetMs: 0, endOffsetMs: 1000, text: '嗯' }];
    const first = utterancesFromSentences('sensevoice', CTX, sentences);
    const second = utterancesFromSentences('whisper.cpp', CTX, sentences);

    expect(first.map((u) => u.asrProvider)).toEqual(['sensevoice']);
    expect(second.map((u) => u.asrProvider)).toEqual(['whisper.cpp']);
    expect(first[0]!.id).toBe('pixel8-20261229-0007-u0000');
  });

  it('fails loudly when the segment start is not a timestamp', () => {
    expect(() => utterancesFromSentences('whisper.cpp', { ...CTX, startedAt: 'last tuesday' }, [FIRST_SENTENCE])).toThrow(
      /startedAt/,
    );
  });
});
