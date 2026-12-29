import { describe, expect, it } from 'vitest';
import { createProviderChain } from '../src/asr/chain.ts';
import type { AsrContext, AsrProvider } from '../src/asr/provider.ts';
import { utterancesFromSentences } from '../src/asr/provider.ts';
import type { Utterance } from '../src/types.ts';

const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'pixel8-20261229-0007', startedAt: STARTED_AT.toISOString() };
const WAV = '/tmp/clip.wav';

function provider(id: string, behaviour: () => Promise<Utterance[]>, calls?: string[]): AsrProvider {
  return {
    id,
    transcribe: async () => {
      calls?.push(id);
      return behaviour();
    },
  };
}

const ok = (id: string): AsrProvider =>
  provider(id, async () => utterancesFromSentences(id, CTX, [{ index: 0, offsetMs: 0, endOffsetMs: 500, text: '可以' }]));

const failing = (id: string, reason: string): AsrProvider =>
  provider(id, async () => {
    throw new Error(reason);
  });

describe('ASR provider chain (docs/04 §6.2 失败回退链)', () => {
  it('uses the first provider that answers and tags the lines with its id', async () => {
    const calls: string[] = [];
    const chain = createProviderChain({
      providers: [provider('sensevoice', async () => ok('sensevoice').transcribe(WAV, CTX), calls), failing('whisper.cpp', 'boom')],
      timeoutMs: 1_000,
    });

    const result = await chain.transcribe(WAV, CTX);

    expect(result.providerId).toBe('sensevoice');
    expect(result.failures).toEqual([]);
    expect(result.utterances.map((u) => u.asrProvider)).toEqual(['sensevoice']);
    expect(result.utterances[0]!.start).toBe(STARTED_AT.toISOString());
    expect(calls).toEqual(['sensevoice']);
  });

  it('falls back to the next provider when the first one throws', async () => {
    const calls: string[] = [];
    const chain = createProviderChain({
      providers: [failing('sensevoice', 'model not found'), provider('whisper.cpp', async () => ok('whisper.cpp').transcribe(WAV, CTX), calls)],
      timeoutMs: 1_000,
    });

    const result = await chain.transcribe(WAV, CTX);

    expect(calls).toEqual(['whisper.cpp']);
    expect(result.providerId).toBe('whisper.cpp');
    expect(result.utterances.map((u) => u.asrProvider)).toEqual(['whisper.cpp']);
    expect(result.failures).toEqual([{ providerId: 'sensevoice', reason: 'model not found' }]);
  });

  it('moves on when a provider hangs past the timeout instead of waiting forever', async () => {
    const calls: string[] = [];
    const hung: AsrProvider = provider(
      'sensevoice',
      () => new Promise<Utterance[]>(() => {}),
      calls,
    );
    const chain = createProviderChain({ providers: [hung, provider('whisper.cpp', async () => ok('whisper.cpp').transcribe(WAV, CTX), calls)], timeoutMs: 40 });

    const started = Date.now();
    const result = await chain.transcribe(WAV, CTX);

    expect(result.providerId).toBe('whisper.cpp');
    expect(result.failures).toEqual([{ providerId: 'sensevoice', reason: 'sensevoice timed out after 40 ms' }]);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(calls).toEqual(['sensevoice', 'whisper.cpp']);
  }, 10_000);

  it('tells a timed-out provider to stop', async () => {
    let seen: AbortSignal | undefined;
    const hung: AsrProvider = {
      id: 'sensevoice',
      transcribe: async (_wav, ctx) => {
        seen = ctx.signal;
        return new Promise<Utterance[]>(() => {});
      },
    };
    const chain = createProviderChain({ providers: [hung, failing('whisper.cpp', 'also down')], timeoutMs: 30 });

    await expect(chain.transcribe(WAV, CTX)).rejects.toThrow(/no ASR provider succeeded/);
    expect(seen?.aborted).toBe(true);
  }, 10_000);

  it('fails the whole attempt naming every provider that was tried', async () => {
    const chain = createProviderChain({
      providers: [failing('sensevoice', 'model not found'), failing('whisper.cpp', 'exit 134')],
      timeoutMs: 1_000,
    });

    await expect(chain.transcribe(WAV, CTX)).rejects.toThrow(
      'no ASR provider succeeded: sensevoice: model not found; whisper.cpp: exit 134',
    );
  });

  it('logs each provider that gave up so the error rate can be counted later', async () => {
    const events: { event: string; fields: Record<string, unknown> | undefined }[] = [];
    const chain = createProviderChain({
      providers: [failing('sensevoice', 'model not found'), ok('whisper.cpp')],
      timeoutMs: 1_000,
      log: (event, fields) => events.push({ event, fields }),
    });

    await chain.transcribe(WAV, CTX);

    expect(events).toEqual([
      {
        event: 'asr.provider_failed',
        fields: { provider: 'sensevoice', segmentId: CTX.segmentId, reason: 'model not found' },
      },
    ]);
  });

  it('refuses to build a chain with no providers at all', () => {
    expect(() => createProviderChain({ providers: [], timeoutMs: 1_000 })).toThrow(/at least one provider/);
  });
});
