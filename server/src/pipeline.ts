import { join } from 'node:path';
import { createProviderChain, type ProviderChain } from './asr/chain.ts';
import type { AsrProvider } from './asr/provider.ts';
import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';
import type { SegmentRecord } from './types.ts';

/** Per-attempt ceiling before the chain falls back to the next provider (docs/04 §6.2). */
const DEFAULT_TIMEOUT_MS = 300_000;

export type PipelineDeps = {
  db: XpinDb;
  dataDir: string;
  log: Logger;
  /** Ordered providers: the first one that answers wins (docs/04 §6.2). */
  providers: AsrProvider[];
  timeoutMs?: number;
};

export type Pipeline = {
  /** Returns segments abandoned mid-transcription by a previous process to the queue. */
  recover(): void;
  /** Transcribes every queued segment serially; returns how many were attempted. */
  runOnce(): Promise<number>;
};

export function createPipeline(deps: PipelineDeps): Pipeline {
  const chain: ProviderChain = createProviderChain({
    providers: deps.providers,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    log: (event, fields) => deps.log.warn(event, fields),
  });

  return {
    recover() {
      const stuck = deps.db.listSegmentsByState('transcribing');
      for (const segment of stuck) deps.db.updateSegmentState(segment.id, 'received');
      if (stuck.length > 0) deps.log.warn('pipeline.recovered', { segments: stuck.length });
    },

    async runOnce() {
      let attempted = 0;

      for (const segment of deps.db.listSegmentsByState('received')) {
        attempted += 1;
        deps.db.updateSegmentState(segment.id, 'transcribing');

        /**
         * Re-reads the row after an await. The provider runs for seconds, so the day may have been
         * deleted, the segment re-uploaded or its audio purged meanwhile; writing a finished
         * transcription back would resurrect a deleted day, mark a fresh upload transcribed with
         * the old audio's text, or hide a purge behind a playable-looking row (docs/dev/retention.md).
         * Sqlite is synchronous, so the check and the writes that follow cannot be interleaved.
         */
        const stillOurs = (): SegmentRecord | undefined => {
          const current = deps.db.getSegment(segment.id);
          return current?.state === 'transcribing' ? current : undefined;
        };
        const drop = (reason?: string): void => {
          deps.log.warn('asr.dropped', {
            segmentId: segment.id,
            state: deps.db.getSegment(segment.id)?.state ?? 'missing',
            ...(reason === undefined ? {} : { reason }),
          });
        };

        try {
          const result = await chain.transcribe(join(deps.dataDir, segment.path), {
            segmentId: segment.id,
            startedAt: segment.startedAt,
          });
          if (stillOurs() === undefined) {
            drop();
            continue;
          }
          deps.db.saveUtterances(segment.id, result.utterances);
          // Keep the winning provider's lines for the quality dashboard: it compares providers on
          // the same audio and needs at least one side stored here (docs/04 §6.7).
          deps.db.saveTranscriptLines({
            segmentId: segment.id,
            day: segment.day,
            provider: result.providerId,
            lines: result.utterances.map((utterance) => ({
              offsetMs: utterance.offsetMs,
              endOffsetMs: utterance.offsetMs + (Date.parse(utterance.end) - Date.parse(utterance.start)),
              text: utterance.text,
            })),
          });
          deps.db.updateSegmentState(segment.id, 'transcribed');
          deps.log.info('asr.transcribed', {
            segmentId: segment.id,
            sentences: result.utterances.length,
            durationMs: segment.durationMs,
            provider: result.providerId,
            ...(result.failures.length === 0
              ? {}
              : { failedProviders: result.failures.map((failure) => failure.providerId) }),
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          if (stillOurs() === undefined) {
            drop(reason);
            continue;
          }
          deps.db.updateSegmentState(segment.id, 'failed', reason);
          deps.log.error('asr.failed', { segmentId: segment.id, reason });
        }
      }

      return attempted;
    },
  };
}
