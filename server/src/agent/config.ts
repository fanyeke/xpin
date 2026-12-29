/**
 * Model gateway settings. The owner keeps them in `<repo>/.env.local`, which is gitignored; the
 * server runs from `server/`, so the lookup walks the working directory and then its parent.
 * Nothing here is ever logged: the key travels from the file into the client's headers only.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type LlmConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
};

const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_RETRIES = 3;
const PARENT_LOOKUPS = 2;

/** Reads a dotenv-style file; comments, blank lines and surrounding quotes are dropped. */
export function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const body = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trim() : trimmed;
    const eq = body.indexOf('=');
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    let value = body.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** Merges the local env file under the process environment: an explicit variable always wins. */
export function withEnvFile(cwd: string, env: Record<string, string | undefined>): Record<string, string | undefined> {
  const explicit = env.XPIN_ENV_FILE;
  let found: string | undefined;
  if (explicit !== undefined && explicit !== '') {
    found = resolve(cwd, explicit);
  } else {
    let dir = resolve(cwd);
    for (let i = 0; i <= PARENT_LOOKUPS && found === undefined; i += 1) {
      const candidate = join(dir, '.env.local');
      if (existsSync(candidate)) found = candidate;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  if (found === undefined) return env;
  return { ...readEnvFile(found), ...env };
}

function positiveInteger(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^[0-9]+$/.test(raw)) throw new Error(`${name} must be an integer, got ${JSON.stringify(raw)}`);
  const value = Number(raw);
  if (value < 0) throw new Error(`${name} must be positive, got ${value}`);
  return value;
}

/** Undefined unless base url, key and model are all present: the server still runs without a model. */
export function loadLlmConfig(env: Record<string, string | undefined>): LlmConfig | undefined {
  const baseUrl = env.LLM_BASE_URL;
  const apiKey = env.LLM_API_KEY;
  const model = env.LLM_MODEL;
  if (baseUrl === undefined || baseUrl === '' || apiKey === undefined || apiKey === '' || model === undefined || model === '') {
    return undefined;
  }
  return {
    baseUrl,
    apiKey,
    model,
    timeoutMs: positiveInteger(env, 'LLM_TIMEOUT_MS', DEFAULT_TIMEOUT_MS),
    maxRetries: positiveInteger(env, 'LLM_MAX_RETRIES', DEFAULT_MAX_RETRIES),
  };
}
