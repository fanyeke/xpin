import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildWhisperArgs } from '../src/asr/whisper-cli.ts';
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

function pipeline(runWhisper: (input: { segmentId: string; wavPath: string }) => Promise<unknown>) {
  return createPipeline({
    db,
    dataDir,
    runWhisper,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
  });
}

const logText = (): string => readFileSync(join(dataDir, 'logs', `${localDay(NOW)}.log`), 'utf8');

describe('transcription pipeline (docs/04 §6.1, §6.2a)', () => {
  it('turns a received segment into timestamped utterances on its own day', async () => {
    const segment = received();
    const processed = await pipeline(async () => recorded).runOnce();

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
    expect(await pipeline(async () => recorded).runOnce()).toBe(0);
  });

  it('marks a segment failed, keeps the reason, and still transcribes the next one', async () => {
    const broken = received('inbox-broken-2222bbbb');
    const fine = received('inbox-fine-3333cccc');

    await pipeline(async ({ segmentId }) => {
      if (segmentId === broken.id) throw new Error('whisper-cli failed (exit 134)');
      return recorded;
    }).runOnce();

    expect(db.getSegment(broken.id)).toMatchObject({
      state: 'failed',
      error: 'whisper-cli failed (exit 134)',
    });
    expect(db.getSegment(fine.id)).toMatchObject({ state: 'transcribed' });
    expect(logText()).toContain('asr.failed');
  });

  it('picks up a segment left mid-flight by a crash', async () => {
    const segment = received();
    db.updateSegmentState(segment.id, 'transcribing');

    const instance = pipeline(async () => recorded);
    instance.recover();
    expect(db.getSegment(segment.id)?.state).toBe('received');

    expect(await instance.runOnce()).toBe(1);
    expect(db.getSegment(segment.id)?.state).toBe('transcribed');
  });

  it('fails the segment when the decoder returns an unreadable payload', async () => {
    const segment = received();
    await pipeline(async () => ({ unexpected: true })).runOnce();

    const stored = db.getSegment(segment.id);
    expect(stored?.state).toBe('failed');
    expect(stored?.error).toMatch(/transcription/);
    expect(db.listDayUtterances(localDay(RECORDED_AT))).toEqual([]);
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
