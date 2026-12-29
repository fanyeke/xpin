import type { Utterance } from '../types.ts';
import type { AsrContext, AsrProvider } from './provider.ts';
import { utterancesFromSentences } from './provider.ts';
import type { WhisperRunner } from './whisper-cli.ts';
import { toSentences } from './whisper-json.ts';

export const WHISPER_PROVIDER_ID = 'whisper.cpp';

/** whisper.cpp behind the provider seam (docs/04 §6.2a): its JSON becomes the shared Utterance shape. */
export function createWhisperProvider(run: WhisperRunner, id: string = WHISPER_PROVIDER_ID): AsrProvider {
  return {
    id,
    async transcribe(wavPath: string, ctx: AsrContext): Promise<Utterance[]> {
      const payload = await run({
        segmentId: ctx.segmentId,
        wavPath,
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
      });
      return utterancesFromSentences(id, ctx, toSentences(payload));
    },
  };
}
