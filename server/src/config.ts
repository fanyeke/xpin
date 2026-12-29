import { homedir } from 'node:os';
import { join } from 'node:path';

export type Config = {
  dataDir: string;
  host: string;
  port: number;
  whisperBin: string;
  whisperModel: string;
  ffmpegBin: string;
  lang: string;
  pollIntervalMs: number;
};

const DEFAULT_WHISPER_MODEL = join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');

function expandHome(value: string): string {
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return join(homedir(), value.slice(2));
  return value;
}

/** Unreadable or out-of-range numbers fail loudly: a silent default would hide a typo. */
function integer(env: Record<string, string | undefined>, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^[0-9]+$/.test(raw)) throw new Error(`${name} must be an integer, got ${JSON.stringify(raw)}`);
  const value = Number(raw);
  if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}, got ${value}`);
  return value;
}

export function loadConfig(env: Record<string, string | undefined>, cwd: string): Config {
  const dataDir = env.XPIN_DATA_DIR ? expandHome(env.XPIN_DATA_DIR) : join(cwd, 'data');
  return {
    dataDir,
    host: env.XPIN_HOST || '127.0.0.1',
    port: integer(env, 'XPIN_PORT', 8787, 1, 65_535),
    whisperBin: env.XPIN_WHISPER_BIN || 'whisper-cli',
    whisperModel: expandHome(env.XPIN_WHISPER_MODEL || DEFAULT_WHISPER_MODEL),
    ffmpegBin: env.XPIN_FFMPEG_BIN || 'ffmpeg',
    lang: env.XPIN_LANG || 'zh',
    pollIntervalMs: integer(env, 'XPIN_POLL_MS', 2000, 10, 3_600_000),
  };
}
