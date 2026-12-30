import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLlmConfig, readEnvFile, withEnvFile } from '../src/agent/config.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-env-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('agent config (model gateway from the local env file)', () => {
  it('reads key=value pairs, skipping comments, blank lines and quotes', () => {
    const file = join(dir, '.env.local');
    writeFileSync(
      file,
      ['# 本机网关', '', 'LLM_BASE_URL="https://gateway.example/v1"', "LLM_API_KEY='sk-test'", 'LLM_MODEL=group/cheap-models', 'export LLM_TIMEOUT_MS=5000'].join('\n'),
    );
    expect(readEnvFile(file)).toEqual({
      LLM_BASE_URL: 'https://gateway.example/v1',
      LLM_API_KEY: 'sk-test',
      LLM_MODEL: 'group/cheap-models',
      LLM_TIMEOUT_MS: '5000',
    });
  });

  it('returns an empty record when the file does not exist', () => {
    expect(readEnvFile(join(dir, 'missing.env'))).toEqual({});
  });

  it('lets the process environment win over the file', () => {
    const file = join(dir, '.env.local');
    writeFileSync(file, 'LLM_MODEL=from-file\nLLM_BASE_URL=https://file.example/v1\n');
    const merged = withEnvFile(dir, { LLM_MODEL: 'from-env' });
    expect(merged.LLM_MODEL).toBe('from-env');
    expect(merged.LLM_BASE_URL).toBe('https://file.example/v1');
  });

  it('looks for the env file in the working directory and then its parent', () => {
    const nested = join(dir, 'server');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(dir, '.env.local'), 'LLM_MODEL=parent\n');
    expect(withEnvFile(nested, {}).LLM_MODEL).toBe('parent');
  });

  it('honours XPIN_ENV_FILE when it points at a specific file', () => {
    const file = join(dir, 'custom.env');
    writeFileSync(file, 'LLM_MODEL=custom\n');
    expect(withEnvFile(dir, { XPIN_ENV_FILE: file }).LLM_MODEL).toBe('custom');
  });

  it('returns the environment untouched when no env file exists', () => {
    expect(withEnvFile(dir, { FOO: 'bar' })).toMatchObject({ FOO: 'bar' });
  });

  it('builds the llm config with documented defaults', () => {
    const config = loadLlmConfig({ LLM_BASE_URL: 'https://gateway.example/v1', LLM_API_KEY: 'sk-test', LLM_MODEL: 'group/cheap-models' });
    expect(config).toEqual({
      baseUrl: 'https://gateway.example/v1',
      apiKey: 'sk-test',
      model: 'group/cheap-models',
      timeoutMs: 180_000,
      maxRetries: 3,
    });
  });

  it('is undefined when the gateway is not configured at all, so the server can still run', () => {
    expect(loadLlmConfig({})).toBeUndefined();
    expect(loadLlmConfig({ LLM_BASE_URL: 'https://gateway.example/v1' })).toBeUndefined();
    expect(loadLlmConfig({ LLM_BASE_URL: 'https://x', LLM_API_KEY: 'k' })).toBeUndefined();
  });

  it('rejects an unparseable timeout or retry count instead of falling back silently', () => {
    const base = { LLM_BASE_URL: 'https://gateway.example/v1', LLM_API_KEY: 'k', LLM_MODEL: 'm' };
    expect(() => loadLlmConfig({ ...base, LLM_TIMEOUT_MS: 'soon' })).toThrow(/LLM_TIMEOUT_MS/);
    expect(() => loadLlmConfig({ ...base, LLM_MAX_RETRIES: '-1' })).toThrow(/LLM_MAX_RETRIES/);
  });
});
