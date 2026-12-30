import { toUtterances } from '../timeline/utterances.ts';
import type { Utterance } from '../types.ts';
import type { Sentence } from './whisper-json.ts';

/** What a provider needs to anchor relative offsets on the segment (docs/04 §6.3). */
export type AsrContext = {
  segmentId: string;
  startedAt: string;
  /** Aborted when the chain gives up on this provider, so a hung subprocess does not outlive the attempt. */
  signal?: AbortSignal;
};

/** A pluggable transcription backend (docs/04 §6.2). */
export type AsrProvider = {
  /** Written into Utterance.asrProvider, so the timeline always says who produced each line. */
  id: string;
  transcribe(wavPath: string, ctx: AsrContext): Promise<Utterance[]>;
};

/**
 * Every provider speaks sentences on the segment's own clock; absolute time is applied here and
 * nowhere else, so whisper, SenseVoice and a cloud API all come out in one Utterance shape.
 */
export function utterancesFromSentences(providerId: string, ctx: AsrContext, sentences: Sentence[]): Utterance[] {
  return toUtterances({
    segmentId: ctx.segmentId,
    startedAt: ctx.startedAt,
    sentences,
    asrProvider: providerId,
  });
}
