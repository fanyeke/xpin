import { homedir } from 'node:os';
import { join } from 'node:path';
import { canonicalProviderId } from './asr/providers.ts';
import { isLoopback } from './host.ts';
import { parseRunAt } from './retention.ts';

export type SenseVoiceConfig = {
  /** Interpreter that has sherpa-onnx installed; the server's own .venv by default. */
  python: string;
  /** Directory with model.int8.onnx and tokens.txt (scripts/fetch-models.sh fills it). */
  modelDir: string;
  /** silero_vad.onnx, used to cut SenseVoice's sub-segments. */
  vadModel: string;
};

export type CloudApiConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type Config = {
  dataDir: string;
  host: string;
  port: number;
  whisperBin: string;
  whisperModel: string;
  ffmpegBin: string;
  lang: string;
  pollIntervalMs: number;
  /** Ordered transcription providers, first one that answers wins (docs/04 §6.2). */
  asrProviders: string[];
  asrTimeoutMs: number;
  senseVoice: SenseVoiceConfig;
  /** Only set when the cloud provider is configured (or asked for). */
  cloudApi: CloudApiConfig | undefined;
  /** XPIN_SKIP_AUTH=1 turns the bearer token check off for local tests and CI. Never the default. */
  skipAuth: boolean;
  /** XPIN_RETENTION_DAYS: days whose original audio is kept before retention deletes it (docs/04 §9.3). */
  retentionDays: number;
  /** XPIN_TRANSCRIPT_RETENTION_DAYS: days kept whole; transcripts and cards outlive the audio. */
  transcriptRetentionDays: number;
  /** XPIN_RETENTION_AT, local HH:MM: when the daily clean runs. */
  retentionAt: string;
};

const DEFAULT_WHISPER_MODEL = join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');
const XPIN_MODELS = join(homedir(), '.cache/xpin/models');
const DEFAULT_ASR_PROVIDERS = 'sensevoice,whisper';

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

/** `XPIN_SKIP_AUTH=1` is the documented spelling; 'true' is accepted, anything else is off. */
function flag(env: Record<string, string | undefined>, name: string): boolean {
  const raw = (env[name] ?? '').trim().toLowerCase();
  if (raw === '' || raw === '0' || raw === 'false') return false;
  if (raw === '1' || raw === 'true') return true;
  throw new Error(`${name} must be 0 or 1, got ${JSON.stringify(env[name])}`);
}

/** `ASR_PROVIDER=api,local` — aliases from docs/04 §6.2 plus the concrete provider ids. */
function providerChain(raw: string | undefined): string[] {
  const text = raw === undefined ? DEFAULT_ASR_PROVIDERS : raw;
  const ids = text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (ids.length === 0) throw new Error(`ASR_PROVIDER must name at least one provider, got ${JSON.stringify(raw)}`);
  return ids.map((id) => canonicalProviderId(id, 'ASR_PROVIDER'));
}

/**
 * Cloud credentials come as a set: OpenAI compatible endpoints need a base url, a key and a model.
 * Half of them is a configuration bug, and silently running without the cloud provider would hide it.
 */
function cloudApi(env: Record<string, string | undefined>): CloudApiConfig | undefined {
  const baseUrl = (env.ASR_CLOUD_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (env.ASR_CLOUD_API_KEY ?? '').trim();
  const model = (env.ASR_CLOUD_MODEL ?? '').trim();
  const missing = [
    baseUrl === '' ? 'ASR_CLOUD_BASE_URL' : undefined,
    apiKey === '' ? 'ASR_CLOUD_API_KEY' : undefined,
    model === '' ? 'ASR_CLOUD_MODEL' : undefined,
  ].filter((name): name is string => name !== undefined);

  if (missing.length === 3) return undefined;
  if (missing.length > 0) throw new Error(`cloud ASR is half configured, missing: ${missing.join(', ')}`);
  return { baseUrl, apiKey, model };
}

/** `XPIN_RETENTION_AT=03:30` — the local clock time of the daily clean; the shape is parseRunAt's. */
function retentionAt(env: Record<string, string | undefined>): string {
  const raw = (env.XPIN_RETENTION_AT ?? '').trim();
  if (raw === '') return '03:30';
  try {
    parseRunAt(raw);
  } catch {
    throw new Error(`XPIN_RETENTION_AT must be HH:MM (local time), got ${JSON.stringify(env.XPIN_RETENTION_AT)}`);
  }
  return raw;
}

export function loadConfig(env: Record<string, string | undefined>, cwd: string): Config {
  const dataDir = env.XPIN_DATA_DIR ? expandHome(env.XPIN_DATA_DIR) : join(cwd, 'data');
  const asrProviders = providerChain(env.ASR_PROVIDER);
  const cloud = cloudApi(env);
  if (asrProviders.includes('cloud-api') && cloud === undefined) {
    throw new Error('ASR_PROVIDER asks for cloud-api but ASR_CLOUD_BASE_URL / ASR_CLOUD_API_KEY / ASR_CLOUD_MODEL are unset');
  }
  const retentionDays = integer(env, 'XPIN_RETENTION_DAYS', 30, 1, 3_650);
  const transcriptRetentionDays = integer(env, 'XPIN_TRANSCRIPT_RETENTION_DAYS', 365, 1, 36_500);
  // Audio outliving its own transcript would quietly make the audio window meaningless.
  if (transcriptRetentionDays < retentionDays) {
    throw new Error(
      `XPIN_TRANSCRIPT_RETENTION_DAYS (${transcriptRetentionDays}) must not be smaller than XPIN_RETENTION_DAYS (${retentionDays})`,
    );
  }

  const host = env.XPIN_HOST || '127.0.0.1';
  const skipAuth = flag(env, 'XPIN_SKIP_AUTH');
  // The escape hatch is for loopback tests and CI only. On a LAN address it would open every route
  // — pages, deletes, uploads — to anyone on the network, so it is a configuration error (H7).
  if (skipAuth && !isLoopback(host)) {
    throw new Error(
      `XPIN_SKIP_AUTH=1 is only allowed on a loopback host (127.0.0.1 / localhost / ::1), got XPIN_HOST=${JSON.stringify(host)}`,
    );
  }

  return {
    dataDir,
    host,
    port: integer(env, 'XPIN_PORT', 8787, 1, 65_535),
    whisperBin: env.XPIN_WHISPER_BIN || 'whisper-cli',
    whisperModel: expandHome(env.XPIN_WHISPER_MODEL || DEFAULT_WHISPER_MODEL),
    ffmpegBin: env.XPIN_FFMPEG_BIN || 'ffmpeg',
    lang: env.XPIN_LANG || 'zh',
    pollIntervalMs: integer(env, 'XPIN_POLL_MS', 2000, 10, 3_600_000),
    asrProviders,
    asrTimeoutMs: integer(env, 'ASR_TIMEOUT_MS', 300_000, 100, 86_400_000),
    senseVoice: {
      python: expandHome(env.ASR_SENSEVOICE_PYTHON || join(cwd, '.venv', 'bin', 'python')),
      modelDir: expandHome(env.ASR_SENSEVOICE_MODEL || join(XPIN_MODELS, 'sense-voice')),
      vadModel: expandHome(env.ASR_SENSEVOICE_VAD || join(XPIN_MODELS, 'silero_vad.onnx')),
    },
    cloudApi: cloud,
    skipAuth,
    retentionDays,
    transcriptRetentionDays,
    retentionAt: retentionAt(env),
  };
}
