import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const MODELS = join(homedir(), '.cache/xpin/models');

describe('config (docs/04 §9.1 environment driven)', () => {
  it('defaults to ./data under the working directory and a loopback listener', () => {
    const config = loadConfig({}, '/srv/xpin');
    expect(config).toEqual({
      dataDir: '/srv/xpin/data',
      host: '127.0.0.1',
      port: 8787,
      whisperBin: 'whisper-cli',
      whisperModel: join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin'),
      ffmpegBin: 'ffmpeg',
      lang: 'zh',
      pollIntervalMs: 2000,
      asrProviders: ['sensevoice', 'whisper.cpp'],
      asrTimeoutMs: 300_000,
      senseVoice: {
        python: '/srv/xpin/.venv/bin/python',
        modelDir: join(MODELS, 'sense-voice'),
        vadModel: join(MODELS, 'silero_vad.onnx'),
      },
      cloudApi: undefined,
      skipAuth: false,
      retentionDays: 30,
      transcriptRetentionDays: 365,
      retentionAt: '03:30',
    });
  });

  it('reads every field from the environment and expands a leading ~', () => {
    const config = loadConfig(
      {
        XPIN_DATA_DIR: '/tmp/xpin-data',
        XPIN_HOST: '0.0.0.0',
        XPIN_PORT: '9001',
        XPIN_WHISPER_BIN: '/opt/homebrew/bin/whisper-cli',
        XPIN_WHISPER_MODEL: '~/models/ggml-small.bin',
        XPIN_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
        XPIN_LANG: 'en',
        XPIN_POLL_MS: '250',
        ASR_PROVIDER: 'whisper',
        ASR_TIMEOUT_MS: '90000',
        ASR_SENSEVOICE_PYTHON: '~/py/sherpa/bin/python',
        ASR_SENSEVOICE_MODEL: '/models/sv',
        ASR_SENSEVOICE_VAD: '/models/vad.onnx',
      },
      '/srv/xpin',
    );
    expect(config).toMatchObject({
      dataDir: '/tmp/xpin-data',
      host: '0.0.0.0',
      port: 9001,
      whisperBin: '/opt/homebrew/bin/whisper-cli',
      whisperModel: join(homedir(), 'models/ggml-small.bin'),
      ffmpegBin: '/opt/homebrew/bin/ffmpeg',
      lang: 'en',
      pollIntervalMs: 250,
      asrProviders: ['whisper.cpp'],
      asrTimeoutMs: 90_000,
      senseVoice: {
        python: join(homedir(), 'py/sherpa/bin/python'),
        modelDir: '/models/sv',
        vadModel: '/models/vad.onnx',
      },
    });
  });

  it('rejects an unparseable port instead of silently falling back to the default', () => {
    expect(() => loadConfig({ XPIN_PORT: 'http' }, '/srv/xpin')).toThrow(/XPIN_PORT/);
    expect(() => loadConfig({ XPIN_PORT: '70000' }, '/srv/xpin')).toThrow(/XPIN_PORT/);
    expect(() => loadConfig({ XPIN_POLL_MS: '-5' }, '/srv/xpin')).toThrow(/XPIN_POLL_MS/);
    expect(() => loadConfig({ ASR_TIMEOUT_MS: 'soon' }, '/srv/xpin')).toThrow(/ASR_TIMEOUT_MS/);
    expect(() => loadConfig({ XPIN_SKIP_AUTH: 'maybe' }, '/srv/xpin')).toThrow(/XPIN_SKIP_AUTH/);
  });
});

describe('retention configuration (docs/04 §9.1, §9.3)', () => {
  it('reads the two windows and the daily clean time from the environment', () => {
    const config = loadConfig(
      { XPIN_RETENTION_DAYS: '7', XPIN_TRANSCRIPT_RETENTION_DAYS: '90', XPIN_RETENTION_AT: '22:15' },
      '/srv/xpin',
    );
    expect(config).toMatchObject({ retentionDays: 7, transcriptRetentionDays: 90, retentionAt: '22:15' });
  });

  it('refuses a retention value it cannot honour instead of quietly using the default', () => {
    expect(() => loadConfig({ XPIN_RETENTION_DAYS: 'thirty' }, '/srv/xpin')).toThrow(/XPIN_RETENTION_DAYS/);
    expect(() => loadConfig({ XPIN_RETENTION_DAYS: '0' }, '/srv/xpin')).toThrow(/XPIN_RETENTION_DAYS/);
    expect(() => loadConfig({ XPIN_TRANSCRIPT_RETENTION_DAYS: '-1' }, '/srv/xpin')).toThrow(
      /XPIN_TRANSCRIPT_RETENTION_DAYS/,
    );
    expect(() => loadConfig({ XPIN_RETENTION_AT: '3:30' }, '/srv/xpin')).toThrow(/XPIN_RETENTION_AT/);
    expect(() => loadConfig({ XPIN_RETENTION_AT: '25:00' }, '/srv/xpin')).toThrow(/XPIN_RETENTION_AT/);
  });

  it('refuses a transcript window shorter than the audio window, which would hide the audio rule', () => {
    expect(() => loadConfig({ XPIN_RETENTION_DAYS: '90', XPIN_TRANSCRIPT_RETENTION_DAYS: '30' }, '/srv/xpin')).toThrow(
      /XPIN_TRANSCRIPT_RETENTION_DAYS/,
    );
    expect(loadConfig({ XPIN_RETENTION_DAYS: '30', XPIN_TRANSCRIPT_RETENTION_DAYS: '30' }, '/srv/xpin')).toMatchObject({
      retentionDays: 30,
      transcriptRetentionDays: 30,
    });
  });
});

describe('ASR provider configuration (docs/04 §6.2)', () => {
  it('maps the documented local / api aliases onto provider ids in the order given', () => {
    const cloud = { ASR_CLOUD_BASE_URL: 'https://asr.example.com/v1', ASR_CLOUD_API_KEY: 'sk-test', ASR_CLOUD_MODEL: 'qwen3-asr-flash' };
    expect(loadConfig({ ASR_PROVIDER: 'api,local', ...cloud }, '/srv/xpin').asrProviders).toEqual(['cloud-api', 'sensevoice']);
    expect(loadConfig({ ASR_PROVIDER: 'sensevoice,whisper.cpp' }, '/srv/xpin').asrProviders).toEqual([
      'sensevoice',
      'whisper.cpp',
    ]);
  });

  it('refuses a provider id it does not know instead of skipping it', () => {
    expect(() => loadConfig({ ASR_PROVIDER: 'sensevoice,fire-red' }, '/srv/xpin')).toThrow(/ASR_PROVIDER.*fire-red/);
    expect(() => loadConfig({ ASR_PROVIDER: ' ' }, '/srv/xpin')).toThrow(/ASR_PROVIDER/);
  });

  it('turns the bearer check off only for the documented XPIN_SKIP_AUTH=1', () => {
    expect(loadConfig({}, '/srv/xpin').skipAuth).toBe(false);
    expect(loadConfig({ XPIN_SKIP_AUTH: '1' }, '/srv/xpin').skipAuth).toBe(true);
    expect(loadConfig({ XPIN_SKIP_AUTH: '0' }, '/srv/xpin').skipAuth).toBe(false);
  });

  it('refuses to skip auth on a host the LAN can reach (H7)', () => {
    // The escape hatch is for loopback tests and CI only; on 0.0.0.0 it would open every route.
    expect(() => loadConfig({ XPIN_SKIP_AUTH: '1', XPIN_HOST: '0.0.0.0' }, '/srv/xpin')).toThrow(/XPIN_SKIP_AUTH/);
    expect(() => loadConfig({ XPIN_SKIP_AUTH: '1', XPIN_HOST: '192.168.1.20' }, '/srv/xpin')).toThrow(/XPIN_SKIP_AUTH/);
    expect(() => loadConfig({ XPIN_SKIP_AUTH: '1', XPIN_HOST: '::' }, '/srv/xpin')).toThrow(/XPIN_SKIP_AUTH/);

    for (const host of ['127.0.0.1', 'localhost', '::1', 'LOCALHOST']) {
      expect(loadConfig({ XPIN_SKIP_AUTH: '1', XPIN_HOST: host }, '/srv/xpin').skipAuth, host).toBe(true);
    }
    // A LAN host is fine as long as the token check stays on.
    expect(loadConfig({ XPIN_HOST: '0.0.0.0' }, '/srv/xpin')).toMatchObject({ host: '0.0.0.0', skipAuth: false });
  });

  it('reads the OpenAI compatible cloud credentials when all three are present', () => {
    const config = loadConfig(
      {
        ASR_CLOUD_BASE_URL: 'https://asr.example.com/v1/',
        ASR_CLOUD_API_KEY: 'sk-test',
        ASR_CLOUD_MODEL: 'qwen3-asr-flash',
      },
      '/srv/xpin',
    );
    expect(config.cloudApi).toEqual({
      baseUrl: 'https://asr.example.com/v1',
      apiKey: 'sk-test',
      model: 'qwen3-asr-flash',
    });
  });

  it('refuses half a cloud configuration, and a cloud provider without credentials', () => {
    expect(() => loadConfig({ ASR_CLOUD_BASE_URL: 'https://asr.example.com/v1' }, '/srv/xpin')).toThrow(
      /ASR_CLOUD_API_KEY/,
    );
    expect(() => loadConfig({ ASR_PROVIDER: 'api,whisper' }, '/srv/xpin')).toThrow(/ASR_CLOUD_/);
  });
});
