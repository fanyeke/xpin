import type { Utterance } from '../types.ts';
import type { AsrContext, AsrProvider } from './provider.ts';

export type ProviderFailure = { providerId: string; reason: string };
/** Who actually answered this segment and which providers were tried before it (docs/04 §6.2 回退链). */
export type ChainResult = { providerId: string; utterances: Utterance[]; failures: ProviderFailure[] };
export type ChainLog = (event: string, fields: Record<string, unknown>) => void;
export type ChainOptions = { providers: AsrProvider[]; timeoutMs: number; log?: ChainLog };
export type ProviderChain = { transcribe(wavPath: string, ctx: AsrContext): Promise<ChainResult> };

/**
 * Runs providers in the configured order until one answers. A provider that throws or hangs past
 * `timeoutMs` is recorded and the next one is tried; the utterances always carry the id of the
 * provider that produced them, so a fallback can never be mistaken for the default.
 */
export function createProviderChain(options: ChainOptions): ProviderChain {
  if (options.providers.length === 0) throw new Error('provider chain needs at least one provider');

  return {
    async transcribe(wavPath, ctx) {
      const failures: ProviderFailure[] = [];

      for (const provider of options.providers) {
        try {
          const utterances = await attempt(provider, wavPath, ctx, options.timeoutMs);
          return { providerId: provider.id, utterances, failures };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          failures.push({ providerId: provider.id, reason });
          options.log?.('asr.provider_failed', { provider: provider.id, segmentId: ctx.segmentId, reason });
        }
      }

      const tried = failures.map((failure) => `${failure.providerId}: ${failure.reason}`).join('; ');
      throw new Error(`no ASR provider succeeded: ${tried}`);
    },
  };
}

/** One bounded attempt. The race is the guarantee: a provider that ignores its signal cannot hang the queue. */
async function attempt(provider: AsrProvider, wavPath: string, ctx: AsrContext, timeoutMs: number): Promise<Utterance[]> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;

  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${provider.id} timed out after ${timeoutMs} ms`));
      controller.abort(new Error(`timeout after ${timeoutMs} ms`));
    }, timeoutMs);
  });

  const running = provider.transcribe(wavPath, { ...ctx, signal: controller.signal });
  // The loser of the race must not surface as an unhandled rejection once the timer has fired.
  running.catch(() => {});

  try {
    return await Promise.race([running, timedOut]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
