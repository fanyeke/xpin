import type { Sentence } from '../asr/whisper-json.ts';
import { localDay } from '../log.ts';
import type { Utterance } from '../types.ts';

export type UtteranceInput = {
  segmentId: string;
  startedAt: string;
  sentences: Sentence[];
  asrProvider: string;
};

/** Relative offsets -> absolute timestamps, anchored on the segment start (docs/04 §6.3). */
export function toUtterances(input: UtteranceInput): Utterance[] {
  const startedMs = Date.parse(input.startedAt);
  if (Number.isNaN(startedMs)) throw new Error(`startedAt is not a timestamp: ${input.startedAt}`);
  // A segment belongs to the day it started, even when it runs past midnight (docs/04 §5.3).
  const day = localDay(new Date(startedMs));

  return input.sentences.map((sentence) => ({
    id: `${input.segmentId}-u${String(sentence.index).padStart(4, '0')}`,
    day,
    start: new Date(startedMs + sentence.offsetMs).toISOString(),
    end: new Date(startedMs + sentence.endOffsetMs).toISOString(),
    text: sentence.text,
    segmentId: input.segmentId,
    offsetMs: sentence.offsetMs,
    asrProvider: input.asrProvider,
  }));
}
