import type { Judgement, StoredTranscriptLine } from '../types.ts';

/** How many sentences the dashboard asks the owner to judge per day (docs/04 §6.7). */
export const SAMPLE_SIZE = 20;

/** The two providers the dashboard compares: whisper baseline on the left, SenseVoice on the right. */
export const LEFT_PROVIDER = 'whisper.cpp';
export const RIGHT_PROVIDER = 'sensevoice';

export type ComparisonPair = {
  segmentId: string;
  offsetMs: number;
  leftText: string;
  rightText: string;
  /** What the owner already decided for this pair, if anything. */
  judgement: Judgement | undefined;
};

export type Tally = { left: number; right: number; bothWrong: number; total: number };

export const pairKey = (segmentId: string, offsetMs: number): string => `${segmentId}|${offsetMs}`;

export function tallyJudgements(judgements: { judgement: Judgement }[]): Tally {
  const tally: Tally = { left: 0, right: 0, bothWrong: 0, total: judgements.length };
  for (const { judgement } of judgements) {
    if (judgement === 'left') tally.left += 1;
    else if (judgement === 'right') tally.right += 1;
    else tally.bothWrong += 1;
  }
  return tally;
}

function overlaps(left: StoredTranscriptLine, right: StoredTranscriptLine): boolean {
  return right.offsetMs < left.endOffsetMs && left.offsetMs < right.endOffsetMs;
}

/**
 * Pairs each left line with the right provider's text for the same stretch of audio. Providers cut
 * sentences differently, so the match is by time overlap inside the same segment, never by index.
 */
function rightTextFor(left: StoredTranscriptLine, rightBySegment: Map<string, StoredTranscriptLine[]>): string {
  const candidates = rightBySegment.get(left.segmentId) ?? [];
  return candidates
    .filter((line) => overlaps(left, line))
    .map((line) => line.text)
    .join('');
}

/**
 * Samples up to `SAMPLE_SIZE` sentences for the owner to judge. The sample is deterministic (an even
 * stride through the day) so opening the page twice does not reshuffle what is being compared.
 */
export function samplePairs(input: {
  left: StoredTranscriptLine[];
  right: StoredTranscriptLine[];
  judgements: Map<string, Judgement>;
  limit?: number;
}): ComparisonPair[] {
  const limit = input.limit ?? SAMPLE_SIZE;
  const left = [...input.left].sort((a, b) => a.offsetMs - b.offsetMs);
  if (left.length === 0) return [];

  const rightBySegment = new Map<string, StoredTranscriptLine[]>();
  for (const line of input.right) {
    const bucket = rightBySegment.get(line.segmentId);
    if (bucket) bucket.push(line);
    else rightBySegment.set(line.segmentId, [line]);
  }

  // Even spacing over the day, first and last sentence included, so one page judges morning and evening.
  const count = Math.min(limit, left.length);
  const picked: StoredTranscriptLine[] = [];
  for (let step = 0; step < count; step += 1) {
    const index = count === 1 ? 0 : Math.round((step * (left.length - 1)) / (count - 1));
    const candidate = left[index]!;
    if (picked[picked.length - 1] !== candidate) picked.push(candidate);
  }

  return picked.map((line) => ({
    segmentId: line.segmentId,
    offsetMs: line.offsetMs,
    leftText: line.text,
    rightText: rightTextFor(line, rightBySegment),
    judgement: input.judgements.get(pairKey(line.segmentId, line.offsetMs)),
  }));
}
