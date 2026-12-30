import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider } from '../src/asr/provider.ts';
import { buildWhisperArgs } from '../src/asr/whisper-cli.ts';
import { createWhisperProvider } from '../src/asr/whisper-provider.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPipeline } from '../src/pipeline.ts';
import type { SegmentRecord } from '../src/types.ts';

const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const recorded = JSON.parse(readFileSync(new URL('./fixtures/whisper-zh-tokens.json', import.meta.url), 'utf8')) as unknown;

let dataDir: string;
let db: XpinDb;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-pipeline-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function received(id = 'inbox-talk-1111aaaa'): SegmentRecord {
  const record: SegmentRecord = {
    id,
    day: localDay(RECORDED_AT),
    startedAt: RECORDED_AT.toISOString(),
    durationMs: 30_000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'inbox',
    deviceId: 'local',
    sourceName: 'talk.wav',
    state: 'received',
    path: `audio/${localDay(RECORDED_AT)}/${id}.wav`,
  };
  db.insertSegment(record);
  return record;
}

function pipeline(providers: AsrProvider[], timeoutMs = 1_000) {
  return createPipeline({
    db,
    dataDir,
    providers,
    timeoutMs,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
  });
}

const whisperWith = (run: (input: { segmentId: string; wavPath: string }) => Promise<unknown>): AsrProvider =>
  createWhisperProvider(run);

const logText = (): string => readFileSync(join(dataDir, 'logs', `${localDay(NOW)}.log`), 'utf8');

describe('transcription pipeline (docs/04 §6.1, §6.2a)', () => {
  it('turns a received segment into timestamped utterances on its own day', async () => {
    const segment = received();
    const processed = await pipeline([whisperWith(async () => recorded)]).runOnce();

    expect(processed).toBe(1);
    expect(db.getSegment(segment.id)).toMatchObject({ state: 'transcribed' });

    const utterances = db.listDayUtterances(localDay(RECORDED_AT));
    expect(utterances).toHaveLength(8);
    expect(utterances[0]).toEqual({
      id: `${segment.id}-u0000`,
      day: localDay(RECORDED_AT),
      start: new Date(RECORDED_AT.getTime() + 60).toISOString(),
      end: new Date(RECORDED_AT.getTime() + 4170).toISOString(),
      text: '今天早上8点半起床,先煮了一杯咖啡,',
      segmentId: segment.id,
      offsetMs: 60,
      asrProvider: 'whisper.cpp',
    });
    expect(logText()).toContain('asr.transcribed');
  });

  it('does no work when there is nothing queued', async () => {
    expect(await pipeline([whisperWith(async () => recorded)]).runOnce()).toBe(0);
  });

  it('marks a segment failed, keeps the reason, and still transcribes the next one', async () => {
    const broken = received('inbox-broken-2222bbbb');
    const fine = received('inbox-fine-3333cccc');

    await pipeline([
      whisperWith(async ({ segmentId }) => {
        if (segmentId === broken.id) throw new Error('whisper-cli failed (exit 134)');
        return recorded;
      }),
    ]).runOnce();

    expect(db.getSegment(broken.id)).toMatchObject({
      state: 'failed',
      error: 'no ASR provider succeeded: whisper.cpp: whisper-cli failed (exit 134)',
    });
    expect(db.getSegment(fine.id)).toMatchObject({ state: 'transcribed' });
    expect(logText()).toContain('asr.failed');
  });

  it('falls back to the next provider when the first one throws', async () => {
    const segment = received();
    const calls: string[] = [];
    const sensevoice: AsrProvider = {
      id: 'sensevoice',
      transcribe: async () => {
        calls.push('sensevoice');
        throw new Error('sensevoice model not found');
      },
    };
    const whisper = whisperWith(async () => {
      calls.push('whisper.cpp');
      return recorded;
    });

    expect(await pipeline([sensevoice, whisper]).runOnce()).toBe(1);

    expect(calls).toEqual(['sensevoice', 'whisper.cpp']);
    const utterances = db.listDayUtterances(localDay(RECORDED_AT));
    expect(utterances).toHaveLength(8);
    expect(new Set(utterances.map((u) => u.asrProvider))).toEqual(new Set(['whisper.cpp']));
    expect(db.getSegment(segment.id)).toMatchObject({ state: 'transcribed' });
    // The log names who really answered, so the provider error rate can be counted later.
    expect(logText()).toContain('"provider":"whisper.cpp"');
    expect(logText()).toContain('asr.provider_failed');
  });

  it('stops at the first provider when it answers, so a working default costs nothing extra', async () => {
    received();
    const calls: string[] = [];
    const sensevoice: AsrProvider = {
      id: 'sensevoice',
      transcribe: async (_wav, ctx) => {
        calls.push('sensevoice');
        return [
          {
            id: `${ctx.segmentId}-u0000`,
            day: localDay(RECORDED_AT),
            start: ctx.startedAt,
            end: new Date(RECORDED_AT.getTime() + 500).toISOString(),
            text: '本地转写结果',
            segmentId: ctx.segmentId,
            offsetMs: 0,
            asrProvider: 'sensevoice',
          },
        ];
      },
    };
    const whisper = whisperWith(async () => {
      calls.push('whisper.cpp');
      return recorded;
    });

    await pipeline([sensevoice, whisper]).runOnce();

    expect(calls).toEqual(['sensevoice']);
    const utterances = db.listDayUtterances(localDay(RECORDED_AT));
    expect(utterances.map((u) => u.text)).toEqual(['本地转写结果']);
    expect(utterances.map((u) => u.asrProvider)).toEqual(['sensevoice']);
  });

  it('marks the segment failed when every provider fails, naming each of them', async () => {
    const segment = received();
    const sensevoice: AsrProvider = {
      id: 'sensevoice',
      transcribe: async () => {
        throw new Error('model not found');
      },
    };

    await pipeline([sensevoice, whisperWith(async () => {
      throw new Error('whisper-cli failed (exit 134)');
    })]).runOnce();

    expect(db.getSegment(segment.id)).toMatchObject({ state: 'failed' });
    expect(db.getSegment(segment.id)?.error).toBe(
      'no ASR provider succeeded: sensevoice: model not found; whisper.cpp: whisper-cli failed (exit 134)',
    );
    expect(db.listDayUtterances(localDay(RECORDED_AT))).toEqual([]);
  });

  it('picks up a segment left mid-flight by a crash', async () => {
    const segment = received();
    db.updateSegmentState(segment.id, 'transcribing');

    const instance = pipeline([whisperWith(async () => recorded)]);
    instance.recover();
    expect(db.getSegment(segment.id)?.state).toBe('received');

    expect(await instance.runOnce()).toBe(1);
    expect(db.getSegment(segment.id)?.state).toBe('transcribed');
  });

  it('marks a segment transcribed with no lines when the provider hears nothing (H8)', async () => {
    const segment = received();
    const silence: AsrProvider = { id: 'sensevoice', transcribe: async () => [] };

    expect(await pipeline([silence]).runOnce()).toBe(1);

    // Empty is empty: a silent segment is done, not failed and not retried forever.
    expect(db.getSegment(segment.id)).toMatchObject({ state: 'transcribed' });
    expect(db.listDayUtterances(localDay(RECORDED_AT))).toEqual([]);
    expect(db.getSegment(segment.id)?.error).toBeUndefined();
  });

  it('fails the segment when the decoder returns an unreadable payload', async () => {
    const segment = received();
    await pipeline([whisperWith(async () => ({ unexpected: true }))]).runOnce();

    const stored = db.getSegment(segment.id);
    expect(stored?.state).toBe('failed');
    expect(stored?.error).toMatch(/transcription/);
    expect(db.listDayUtterances(localDay(RECORDED_AT))).toEqual([]);
  });
});

describe('a transcription result that lands after the row changed (H2)', () => {
  /** A provider that answers only when the test says so, so the middle of a run is reachable. */
  function gatedProvider(gate: Promise<void>, calls: string[] = []): AsrProvider {
    return {
      id: 'sensevoice',
      transcribe: async (_wav, ctx) => {
        calls.push(ctx.segmentId);
        await gate;
        return [
          {
            id: `${ctx.segmentId}-u0000`,
            day: localDay(RECORDED_AT),
            start: ctx.startedAt,
            end: new Date(RECORDED_AT.getTime() + 500).toISOString(),
            text: '迟到的转写',
            segmentId: ctx.segmentId,
            offsetMs: 0,
            asrProvider: 'sensevoice',
          },
        ];
      },
    };
  }

  function gate(): { promise: Promise<void>; release: () => void } {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  it('drops the result when the day was deleted while the provider was running', async () => {
    const segment = received();
    const day = localDay(RECORDED_AT);
    const running = gate();
    const run = pipeline([gatedProvider(running.promise)]).runOnce();
    expect(db.getSegment(segment.id)?.state).toBe('transcribing');

    db.deleteDay(day);
    running.release();
    expect(await run).toBe(1);

    expect(db.getSegment(segment.id)).toBeUndefined();
    expect(db.listDayUtterances(day)).toEqual([]);
    expect(logText()).toContain('"event":"asr.dropped"');
    expect(logText()).not.toContain('asr.transcribed');
  });

  it('drops the result when the segment was replaced while the provider was running', async () => {
    const segment = received();
    const day = localDay(RECORDED_AT);
    const running = gate();
    const run = pipeline([gatedProvider(running.promise)]).runOnce();

    // A re-upload replaces the row with a fresh "received" one and rewrites the audio.
    db.replaceSegment({ ...segment, state: 'received', durationMs: 4000 });
    running.release();
    expect(await run).toBe(1);

    // The old result must not mark the new audio transcribed, nor carry its text.
    expect(db.getSegment(segment.id)).toMatchObject({ state: 'received', durationMs: 4000 });
    expect(db.listDayUtterances(day)).toEqual([]);
    expect(db.listDayTranscriptLines(day, 'sensevoice')).toEqual([]);
    expect(logText()).toContain('"event":"asr.dropped"');
  });

  it('drops the result when retention purged the segment while the provider was running', async () => {
    const segment = received();
    const day = localDay(RECORDED_AT);
    const running = gate();
    const run = pipeline([gatedProvider(running.promise)]).runOnce();

    db.updateSegmentState(segment.id, 'purged');
    running.release();
    expect(await run).toBe(1);

    // Audio deleted on purpose stays "purged": the caller must get 410, not a transcribed row.
    expect(db.getSegment(segment.id)?.state).toBe('purged');
    expect(db.listDayUtterances(day)).toEqual([]);
    expect(logText()).toContain('"event":"asr.dropped"');
  });

  it('marks the segment failed only when it is still the one being transcribed', async () => {
    const segment = received();
    const day = localDay(RECORDED_AT);
    let fail!: (error: Error) => void;
    const provider: AsrProvider = {
      id: 'sensevoice',
      transcribe: () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    };
    const run = pipeline([provider]).runOnce();

    db.replaceSegment({ ...segment, state: 'received' });
    fail(new Error('sensevoice crashed'));
    expect(await run).toBe(1);

    expect(db.getSegment(segment.id)).toMatchObject({ state: 'received' });
    expect(db.getSegment(segment.id)?.error).toBeUndefined();
    expect(db.listDayUtterances(day)).toEqual([]);
  });
});

describe('whisper-cli invocation (docs/04 §6.2a)', () => {
  it('asks for Chinese, token level timestamps and a caller supplied output prefix', () => {
    const args = buildWhisperArgs({
      modelPath: '/models/ggml-large-v3-turbo.bin',
      lang: 'zh',
      wavPath: '/data/audio/2026-12-29/seg.wav',
      outPrefix: '/data/tmp/whisper-abc/out',
    });

    expect(args).toEqual([
      '-m',
      '/models/ggml-large-v3-turbo.bin',
      '-f',
      '/data/audio/2026-12-29/seg.wav',
      '-l',
      'zh',
      '-ojf',
      '-np',
      '-of',
      '/data/tmp/whisper-abc/out',
    ]);
  });
});
