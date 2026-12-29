import type { DayTimeline, Gap, SegmentRecord, Utterance } from '../types.ts';

export type TimelineInput = {
  day: string;
  segments: SegmentRecord[];
  utterances: Utterance[];
};

export type HourGroup = { hour: number; utterances: Utterance[] };

/** Silence shorter than this between two segments is not worth calling a gap. */
const MIN_GAP_MS = 60_000;

const iso = (ms: number): string => new Date(ms).toISOString();
const ms = (timestamp: string): number => Date.parse(timestamp);

function sortedSegments(segments: SegmentRecord[]): SegmentRecord[] {
  return [...segments].sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
}

function collectGaps(segments: SegmentRecord[]): Gap[] {
  const gaps: Gap[] = [];

  for (let i = 1; i < segments.length; i += 1) {
    const previous = segments[i - 1]!;
    const next = segments[i]!;
    const previousEnd = ms(previous.startedAt) + previous.durationMs;
    const nextStart = ms(next.startedAt);
    if (nextStart - previousEnd > MIN_GAP_MS) {
      const reported = next.interruptionBefore;
      gaps.push({
        start: iso(previousEnd),
        end: iso(nextStart),
        reason: reported && reported !== 'none' ? reported : 'not_recorded',
      });
    }
  }

  for (const segment of segments) {
    if (segment.state !== 'failed') continue;
    const start = ms(segment.startedAt);
    gaps.push({ start: iso(start), end: iso(start + segment.durationMs), reason: 'asr_failed' });
  }

  return gaps.sort((a, b) => ms(a.start) - ms(b.start));
}

/** One day of audio as the timeline JSON the page, the Agent and the API all read (docs/04 §6.4). */
export function buildDayTimeline(input: TimelineInput): DayTimeline {
  const segments = sortedSegments(input.segments);
  const gaps = collectGaps(segments);
  const utterances = [...input.utterances].sort((a, b) => ms(a.start) - ms(b.start));

  return {
    day: input.day,
    segments,
    utterances,
    gaps,
    stats: {
      recordedMs: segments.reduce((sum, s) => sum + s.durationMs, 0),
      gapMs: gaps.reduce((sum, g) => sum + (ms(g.end) - ms(g.start)), 0),
      utteranceCount: utterances.length,
      chars: utterances.reduce((sum, u) => sum + u.text.replace(/\s+/g, '').length, 0),
    },
  };
}

/** Bucket a day of speech into local hours for the timeline page (docs/04 §8.1). */
export function groupByHour(utterances: Utterance[]): HourGroup[] {
  const buckets = new Map<number, Utterance[]>();
  const ordered = [...utterances].sort((a, b) => ms(a.start) - ms(b.start));

  for (const utterance of ordered) {
    const hour = new Date(utterance.start).getHours();
    const bucket = buckets.get(hour);
    if (bucket) bucket.push(utterance);
    else buckets.set(hour, [utterance]);
  }

  return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([hour, items]) => ({ hour, utterances: items }));
}
