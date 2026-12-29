import { describe, expect, it } from 'vitest';
import { buildDayTimeline, groupByHour } from '../src/timeline/day-timeline.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';

const at = (h: number, m: number, s = 0): Date => new Date(2026, 11, 29, h, m, s);

type SegmentInput = Omit<Partial<SegmentRecord>, 'startedAt'> & {
  id: string;
  startedAt: Date;
  durationMs: number;
};

function segment(over: SegmentInput): SegmentRecord {
  const { startedAt, ...rest } = over;
  return {
    day: '2026-12-29',
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'inbox',
    deviceId: 'local',
    sourceName: `${over.id}.wav`,
    state: 'transcribed',
    path: `audio/2026-12-29/${over.id}.wav`,
    ...rest,
    startedAt: startedAt.toISOString(),
  };
}

function utterance(id: string, startedAt: Date, offsetMs: number, text: string): Utterance {
  return {
    id,
    day: '2026-12-29',
    start: new Date(startedAt.getTime() + offsetMs).toISOString(),
    end: new Date(startedAt.getTime() + offsetMs + 3000).toISOString(),
    text,
    segmentId: 'seg-a',
    offsetMs,
    asrProvider: 'whisper.cpp',
  };
}

describe('day timeline (docs/04 §6.4 gaps and stats)', () => {
  it('marks a hole between segments wider than a minute as not recorded', () => {
    const timeline = buildDayTimeline({
      day: '2026-12-29',
      segments: [
        segment({ id: 'seg-b', startedAt: at(10, 5, 0), durationMs: 60_000 }),
        segment({ id: 'seg-a', startedAt: at(10, 0, 0), durationMs: 60_000 }),
      ],
      utterances: [],
    });

    expect(timeline.segments.map((s) => s.id)).toEqual(['seg-a', 'seg-b']);
    expect(timeline.gaps).toEqual([
      { start: at(10, 1, 0).toISOString(), end: at(10,5,0).toISOString(), reason: 'not_recorded' },
    ]);
    expect(timeline.stats).toEqual({
      recordedMs: 120_000,
      gapMs: 240_000,
      utteranceCount: 0,
      chars: 0,
    });
  });

  it('does not invent a gap when consecutive segments nearly touch', () => {
    const timeline = buildDayTimeline({
      day: '2026-12-29',
      segments: [
        segment({ id: 'seg-a', startedAt: at(10, 0, 0), durationMs: 60_000 }),
        segment({ id: 'seg-b', startedAt: at(10, 1, 30), durationMs: 30_000 }),
      ],
      utterances: [],
    });

    expect(timeline.gaps).toEqual([]);
    expect(timeline.stats.gapMs).toBe(0);
  });

  it('keeps the phone reported interruption reason when the gap is explained', () => {
    const timeline = buildDayTimeline({
      day: '2026-12-29',
      segments: [
        segment({ id: 'seg-a', startedAt: at(10, 0, 0), durationMs: 60_000 }),
        segment({
          id: 'seg-b',
          startedAt: at(10, 20, 0),
          durationMs: 30_000,
          interruptionBefore: 'call',
          prevGapMs: 1_140_000,
        }),
      ],
      utterances: [],
    });

    expect(timeline.gaps).toEqual([
      { start: at(10, 1, 0).toISOString(), end: at(10, 20, 0).toISOString(), reason: 'call' },
    ]);
  });

  it('reports a failed transcription as its own gap and counts only transcribed text', () => {
    const timeline = buildDayTimeline({
      day: '2026-12-29',
      segments: [
        segment({ id: 'seg-a', startedAt: at(10, 0, 0), durationMs: 60_000 }),
        segment({ id: 'seg-b', startedAt: at(10, 1, 10), durationMs: 30_000, state: 'failed', error: 'exit 1' }),
        segment({ id: 'seg-c', startedAt: at(10, 2, 0), durationMs: 60_000 }),
      ],
      utterances: [utterance('seg-a-u0000', at(10, 0, 0), 60, '今天早上8点半起床'), utterance('seg-a-u0001', at(10, 0, 0), 4430, '先煮了一杯咖啡')],
    });

    expect(timeline.gaps).toEqual([
      { start: at(10, 1, 10).toISOString(), end: at(10, 1, 40).toISOString(), reason: 'asr_failed' },
    ]);
    expect(timeline.stats).toEqual({
      recordedMs: 150_000,
      gapMs: 30_000,
      utteranceCount: 2,
      chars: 16,
    });
  });
});

describe('hour grouping for the timeline page (docs/04 §8.1)', () => {
  it('groups utterances by local hour in ascending order', () => {
    const groups = groupByHour([
      utterance('u0', at(10, 0, 30), 0, '十点第一句'),
      utterance('u1', at(9, 59, 50), 0, '九点五十九'),
      utterance('u2', at(10, 5, 0), 0, '十点第二句'),
      utterance('u3', at(23, 30, 0), 0, '晚上十一点半'),
    ]);

    expect(groups.map((g) => g.hour)).toEqual([9, 10, 23]);
    expect(groups[1]!.utterances.map((u) => u.id)).toEqual(['u0', 'u2']);
  });

  it('returns no groups for a day without speech', () => {
    expect(groupByHour([])).toEqual([]);
  });
});
