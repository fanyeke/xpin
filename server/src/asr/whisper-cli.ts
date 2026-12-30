import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runCommand } from '../exec.ts';

export type WhisperRunnerInput = { segmentId: string; wavPath: string; signal?: AbortSignal };
export type WhisperRunner = (input: WhisperRunnerInput) => Promise<unknown>;

export type WhisperArgsInput = {
  modelPath: string;
  lang: string;
  wavPath: string;
  outPrefix: string;
};

/** -ojf keeps token timestamps, which is what turns whisper output into per-sentence playback (docs/04 §6.2a). */
export function buildWhisperArgs(input: WhisperArgsInput): string[] {
  return ['-m', input.modelPath, '-f', input.wavPath, '-l', input.lang, '-ojf', '-np', '-of', input.outPrefix];
}

export type WhisperRunnerOptions = {
  whisperBin: string;
  modelPath: string;
  lang: string;
  /** Scratch space for whisper's JSON output lives under <dataDir>/tmp and is removed after each run. */
  dataDir: string;
  log?: (event: string, fields?: Record<string, unknown>) => void;
};

export function createWhisperRunner(options: WhisperRunnerOptions): WhisperRunner {
  return async ({ segmentId, wavPath, signal }) => {
    const scratch = join(options.dataDir, 'tmp', `whisper-${segmentId}-${randomUUID().slice(0, 8)}`);
    mkdirSync(scratch, { recursive: true });
    const outPrefix = join(scratch, 'out');
    try {
      await runCommand(
        options.whisperBin,
        buildWhisperArgs({
          modelPath: options.modelPath,
          lang: options.lang,
          wavPath,
          outPrefix,
        }),
        signal === undefined ? undefined : { signal },
      );
      const jsonPath = `${outPrefix}.json`;
      let payload: string;
      try {
        payload = readFileSync(jsonPath, 'utf8');
      } catch {
        throw new Error(`${options.whisperBin} produced no JSON result for ${segmentId}`);
      }
      return JSON.parse(payload) as unknown;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
}
