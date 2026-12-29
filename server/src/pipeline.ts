import { join } from 'node:path';
import type { WhisperRunner } from './asr/whisper-cli.ts';
import { toSentences } from './asr/whisper-json.ts';
import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';
import { toUtterances } from './timeline/utterances.ts';

export type PipelineDeps = {
  db: XpinDb;
  dataDir: string;
  runWhisper: WhisperRunner;
  log: Logger;
  asrProvider?: string;
};

export type Pipeline = {
  /** Returns segments abandoned mid-transcription by a previous process to the queue. */
  recover(): void;
  /** Transcribes every queued segment serially; returns how many were attempted. */
  runOnce(): Promise<number>;
};

export function createPipeline(deps: PipelineDeps): Pipeline {
  const asrProvider = deps.asrProvider ?? 'whisper.cpp';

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
        try {
          const payload = await deps.runWhisper({
            segmentId: segment.id,
            wavPath: join(deps.dataDir, segment.path),
          });
          const sentences = toSentences(payload);
          const utterances = toUtterances({
            segmentId: segment.id,
            startedAt: segment.startedAt,
            sentences,
            asrProvider,
          });
          deps.db.saveUtterances(segment.id, utterances);
          deps.db.updateSegmentState(segment.id, 'transcribed');
          deps.log.info('asr.transcribed', {
            segmentId: segment.id,
            sentences: sentences.length,
            durationMs: segment.durationMs,
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          deps.db.updateSegmentState(segment.id, 'failed', reason);
          deps.log.error('asr.failed', { segmentId: segment.id, reason });
        }
      }

      return attempted;
    },
  };
}
