import type { DayTimeline, SegmentRecord, Utterance } from '../types.ts';

export type TimelineInput = {
  day: string;
  segments: SegmentRecord[];
  utterances: Utterance[];
};

export type HourGroup = { hour: number; utterances: Utterance[] };

export function buildDayTimeline(_input: TimelineInput): DayTimeline {
  throw new Error('not implemented');
}

export function groupByHour(_utterances: Utterance[]): HourGroup[] {
  throw new Error('not implemented');
}
