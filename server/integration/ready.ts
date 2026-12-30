// Shared readiness probes so the same file runs for real on a machine that has the model and the
// binary, and skips loudly (never silently green) where it does not, e.g. on a CI runner.
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const WHISPER_BIN = process.env.XPIN_WHISPER_BIN ?? 'whisper-cli';
export const WHISPER_MODEL = process.env.XPIN_WHISPER_MODEL ?? join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');

function runs(bin: string): boolean {
  const probe = spawnSync(bin, ['--help'], {encoding: 'utf8', timeout: 10_000});
  return probe.status === 0 || probe.status === 1; // whisper-cli prints usage and exits 1 on --help
}

export const WHISPER_READY = existsSync(WHISPER_MODEL) && runs(WHISPER_BIN);

export function warnIfNotReady(label: string, ready = WHISPER_READY): void {
  if (!ready) {
    console.warn(`skipped: ${label} — whisper-cli binary or model not available on this machine`);
  }
}
