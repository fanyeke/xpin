import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import { MIN_REPORTED_GAP_MS, reportedGap } from '../src/gaps.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import { buildDayTimeline } from '../src/timeline/day-timeline.ts';
import type { SegmentRecord } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(AT);

describe('phone reported gaps (docs/04 §5.4 gaps table, §3 Gap)', () => {
  it('turns a long reported silence into a gap row with the reason the phone sent', () => {
    expect(reportedGap({ startedAt: AT.toISOString(), prevGapMs: 1_140_000, interruptionBefore: 'call' })).toEqual({
      start: new Date(AT.getTime() - 1_140_000).toISOString(),
      end: AT.toISOString(),
      reason: 'call',
    });
  });

  it('says not_recorded when the phone only reports a long gap', () => {
    expect(reportedGap({ startedAt: AT.toISOString(), prevGapMs: MIN_REPORTED_GAP_MS + 1 })).toMatchObject({
      reason: 'not_recorded',
    });
  });

  it('ignores a short gap and an unbroken run', () => {
    expect(reportedGap({ startedAt: AT.toISOString(), prevGapMs: MIN_REPORTED_GAP_MS })).toBeUndefined();
    expect(reportedGap({ startedAt: AT.toISOString(), interruptionBefore: 'none' })).toBeUndefined();
    expect(reportedGap({ startedAt: AT.toISOString(), prevGapMs: 2_000, interruptionBefore: 'none' })).toBeUndefined();
    expect(reportedGap({ startedAt: AT.toISOString() })).toBeUndefined();
  });

  it('keeps the reported interruption even when the gap length is unknown', () => {
    expect(reportedGap({ startedAt: AT.toISOString(), interruptionBefore: 'pause' })).toEqual({
      start: AT.toISOString(),
      end: AT.toISOString(),
      reason: 'pause',
    });
  });

  it('prefers the reported reason over not_recorded when both say something', () => {
    expect(reportedGap({ startedAt: AT.toISOString(), prevGapMs: 600_000, interruptionBefore: 'focus-loss' })).toMatchObject({
      reason: 'focus-loss',
    });
  });
});

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'dropped-1111aaaa',
    day: DAY,
    startedAt: AT.toISOString(),
    durationMs: 30_000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'inbox',
    deviceId: 'local',
    sourceName: 'talk.wav',
    state: 'transcribed',
    path: `audio/${DAY}/dropped-1111aaaa.wav`,
    ...over,
  };
}

describe('gaps in the day timeline (docs/04 §6.4)', () => {
  it('keeps a stored phone gap next to the derived ones', () => {
    // The previous segment ends exactly 600 s before this one starts, so the reported silence and
    // the derived silence cover the same stretch of the day.
    const first = segment({ id: 'a', startedAt: new Date(AT.getTime() - 660_000).toISOString(), durationMs: 60_000 });
    const second = segment({ id: 'b' });
    const stored = reportedGap({ startedAt: second.startedAt, prevGapMs: 600_000, interruptionBefore: 'call' })!;

    const timeline = buildDayTimeline({ day: DAY, segments: [first, second], utterances: [], gaps: [stored] });

    // The derived not_recorded gap covered the same silence; the phone's explanation replaces it.
    expect(timeline.gaps).toEqual([stored]);
    expect(timeline.stats.gapMs).toBe(600_000);
  });

  it('lists a reported silence once even when the segment row explains it too (H5)', () => {
    const first = segment({ id: 'a', startedAt: new Date(AT.getTime() - 660_000).toISOString(), durationMs: 60_000 });
    // The segment row alone would derive the same 'call' gap from interruptionBefore.
    const second = segment({ id: 'b', interruptionBefore: 'call' });
    const stored = reportedGap({ startedAt: second.startedAt, prevGapMs: 600_000, interruptionBefore: 'call' })!;

    const timeline = buildDayTimeline({ day: DAY, segments: [first, second], utterances: [], gaps: [stored] });

    expect(timeline.gaps).toEqual([stored]);
    expect(timeline.stats.gapMs).toBe(600_000);
  });

  it('shows a stored gap on a day whose segments are otherwise back to back', () => {
    const stored = reportedGap({ startedAt: segment().startedAt, prevGapMs: 120_000, interruptionBefore: 'app-killed' })!;

    const timeline = buildDayTimeline({ day: DAY, segments: [segment()], utterances: [], gaps: [stored] });

    expect(timeline.gaps).toEqual([stored]);
    expect(timeline.stats.gapMs).toBe(120_000);
  });

  it('still derives not_recorded gaps and asr_failed rows when no gap was stored', () => {
    const first = segment({ id: 'a', startedAt: new Date(AT.getTime() - 600_000).toISOString(), durationMs: 60_000 });
    const failed = segment({ id: 'b', state: 'failed' });

    const timeline = buildDayTimeline({ day: DAY, segments: [first, failed], utterances: [] });

    expect(timeline.gaps.map((gap) => gap.reason)).toEqual(['not_recorded', 'asr_failed']);
  });
});

describe('gaps written by PUT /v1/segments/{id} (docs/04 §6.6)', () => {
  let dataDir: string;
  let db: XpinDb;
  let server: HttpServer;

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'xpin-gaps-'));
    db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
    const pairing = createPairing({ configPath: join(dataDir, 'config.json') });
    server = await startServer({
      dataDir,
      db,
      log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
      pairing,
      auth: { token: pairing.token(), skip: true, lan: false },
      transcode: async ({ dest }) => {
        mkdirSync(join(dest, '..'), { recursive: true });
        writeFileSync(dest, makeWav({ seconds: 2 }));
        return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
      },
      now: () => NOW,
    });
  });

  afterEach(async () => {
    await server.close();
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function putSegment(id: string, headers: Record<string, string>): Promise<Response> {
    return fetch(`${server.url}/v1/segments/${id}`, {
      method: 'PUT',
      headers: {
        'content-type': 'audio/wav',
        'x-xpin-device-id': 'pixel8',
        'x-xpin-started-at': AT.toISOString(),
        'x-xpin-format': 'wav',
        ...headers,
      },
      body: makeWav({ seconds: 2 }),
    });
  }

  it('records a gap when the phone reports a long silence or an interruption', async () => {
    expect((await putSegment('pixel8-20261229-0007', { 'x-xpin-prev-gap-ms': '1140000', 'x-xpin-interruption-before': 'call' })).status).toBe(201);

    const timeline = (await fetch(`${server.url}/v1/days/${DAY}/timeline`).then((r) => r.json())) as {
      gaps: { start: string; end: string; reason: string }[];
    };
    expect(timeline.gaps).toEqual([
      {
        start: new Date(AT.getTime() - 1_140_000).toISOString(),
        end: AT.toISOString(),
        reason: 'call',
      },
    ]);
  });

  it('records a gap for an interruption even when the gap length is not sent', async () => {
    await putSegment('pixel8-20261229-0008', { 'x-xpin-interruption-before': 'pause' });

    const timeline = (await fetch(`${server.url}/v1/days/${DAY}/timeline`).then((r) => r.json())) as {
      gaps: { reason: string }[];
    };
    expect(timeline.gaps.map((gap) => gap.reason)).toEqual(['pause']);
  });

  it('writes no gap for a normal upload with a short or absent gap', async () => {
    await putSegment('pixel8-20261229-0009', { 'x-xpin-prev-gap-ms': '2000', 'x-xpin-interruption-before': 'none' });

    expect(db.listDayGaps(DAY)).toEqual([]);
  });
});
