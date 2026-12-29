import type { Gap, SegmentRecord } from './types.ts';

/**
 * Silence the phone reports becomes a gap row once it is worth showing in the timeline (docs/04 §5.4).
 * Shorter silences between segments are normal turn-taking, not a hole in the day.
 */
export const MIN_REPORTED_GAP_MS = 15_000;

export type ReportedGapInput = {
  startedAt: string;
  durationMs?: number;
  prevGapMs?: number;
  interruptionBefore?: SegmentRecord['interruptionBefore'];
};

/**
 * The gap right before a segment, as the phone reported it. Returns undefined when there is nothing
 * worth recording: neither a long silence nor a named interruption.
 *
 * An interruption without a length yields a zero-width gap at the segment start: the phone explained
 * why it stopped, and that fact is worth keeping even though the duration is unknown.
 */
export function reportedGap(input: ReportedGapInput): Gap | undefined {
  const reported = input.interruptionBefore;
  const reason = reported !== undefined && reported !== 'none' ? reported : undefined;
  const gapMs = input.prevGapMs ?? 0;
  if (reason === undefined && gapMs <= MIN_REPORTED_GAP_MS) return undefined;

  const endMs = Date.parse(input.startedAt);
  if (Number.isNaN(endMs)) return undefined;
  return {
    start: new Date(endMs - gapMs).toISOString(),
    end: new Date(endMs).toISOString(),
    reason: reason ?? 'not_recorded',
  };
}
