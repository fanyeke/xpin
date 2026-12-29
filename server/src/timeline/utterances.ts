import type { Sentence } from '../asr/whisper-json.ts';
import type { Utterance } from '../types.ts';

export type UtteranceInput = {
  segmentId: string;
  startedAt: string;
  sentences: Sentence[];
  asrProvider: string;
};

export function toUtterances(_input: UtteranceInput): Utterance[] {
  throw new Error('not implemented');
}
