import { describe, expect, it } from 'vitest';
import { toUtterances } from '../src/timeline/utterances.ts';

// Built from local wall-clock time so the expected day never depends on the machine time zone.
const STARTED = new Date(2026, 11, 29, 10, 0, 0);
const sentence = (index: number, offsetMs: number, endOffsetMs: number, text: string) => ({
  index,
  offsetMs,
  endOffsetMs,
  text,
});

describe('utterances (docs/04 §6.3 absolute timestamps, §6.5 playback anchor)', () => {
  it('anchors relative sentence offsets on the segment start time', () => {
    const utterances = toUtterances({
      segmentId: 'inbox-abc-1234',
      startedAt: STARTED.toISOString(),
      sentences: [sentence(0, 60, 4170, '今天早上8点半起床,'), sentence(1, 4430, 8880, '然后我打开电脑,')],
      asrProvider: 'whisper.cpp',
    });

    expect(utterances).toEqual([
      {
        id: 'inbox-abc-1234-u0000',
        day: '2026-12-29',
        start: new Date(STARTED.getTime() + 60).toISOString(),
        end: new Date(STARTED.getTime() + 4170).toISOString(),
        text: '今天早上8点半起床,',
        segmentId: 'inbox-abc-1234',
        offsetMs: 60,
        asrProvider: 'whisper.cpp',
      },
      {
        id: 'inbox-abc-1234-u0001',
        day: '2026-12-29',
        start: new Date(STARTED.getTime() + 4430).toISOString(),
        end: new Date(STARTED.getTime() + 8880).toISOString(),
        text: '然后我打开电脑,',
        segmentId: 'inbox-abc-1234',
        offsetMs: 4430,
        asrProvider: 'whisper.cpp',
      },
    ]);
  });

  it('keeps a segment that runs past midnight on the day it started', () => {
    const lateNight = new Date(2026, 11, 29, 23, 59, 30);
    const utterances = toUtterances({
      segmentId: 'inbox-late-9999',
      startedAt: lateNight.toISOString(),
      sentences: [sentence(0, 0, 2000, '差半分钟到零点,'), sentence(1, 60_000, 63_000, '已经过零点了。')],
      asrProvider: 'whisper.cpp',
    });

    expect(utterances.map((u) => u.day)).toEqual(['2026-12-29', '2026-12-29']);
    // The absolute timestamp still crosses into the next calendar day.
    expect(new Date(utterances[1]!.start).getDate()).toBe(30);
  });

  it('returns nothing when the segment has no speech', () => {
    expect(
      toUtterances({
        segmentId: 'inbox-silent-0000',
        startedAt: STARTED.toISOString(),
        sentences: [],
        asrProvider: 'whisper.cpp',
      }),
    ).toEqual([]);
  });
});
