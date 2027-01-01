import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const MODELS = join(homedir(), '.cache/xpin/models');

describe('config (docs/04 §9.1 environment driven)', () => {
  it('defaults to ./data under the working directory and the local provider chain', () => {
    const config = loadConfig({}, '/srv/xpin');
    expect(config).toEqual({
      dataDir: '/srv/xpin/data',
      whisperBin: 'whisper-cli',
      whisperModel: join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin'),
      ffmpegBin: 'ffmpeg',
      lang: 'zh',
      asrProviders: ['sensevoice', 'whisper.cpp'],
      asrTimeoutMs: 300_000,
      senseVoice: {
        python: '/srv/xpin/.venv/bin/python',
        modelDir: join(MODELS, 'sense-voice'),
        vadModel: join(MODELS, 'silero_vad.onnx'),
      },
      cloudApi: undefined,
    });
  });

  it('reads every field from the environment and expands a leading ~', () => {
    const config = loadConfig(
      {
        XPIN_DATA_DIR: '/tmp/xpin-data',
        XPIN_WHISPER_BIN: '/opt/homebrew/bin/whisper-cli',
        XPIN_WHISPER_MODEL: '~/models/ggml-small.bin',
        XPIN_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
        XPIN_LANG: 'en',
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
      whisperBin: '/opt/homebrew/bin/whisper-cli',
      whisperModel: join(homedir(), 'models/ggml-small.bin'),
      ffmpegBin: '/opt/homebrew/bin/ffmpeg',
      lang: 'en',
      asrProviders: ['whisper.cpp'],
      asrTimeoutMs: 90_000,
      senseVoice: {
        python: join(homedir(), 'py/sherpa/bin/python'),
        modelDir: '/models/sv',
        vadModel: '/models/vad.onnx',
      },
    });
  });

  it('rejects an unparseable or out-of-range timeout instead of silently falling back to the default', () => {
    expect(() => loadConfig({ ASR_TIMEOUT_MS: 'soon' }, '/srv/xpin')).toThrow(/ASR_TIMEOUT_MS/);
    expect(() => loadConfig({ ASR_TIMEOUT_MS: '10' }, '/srv/xpin')).toThrow(/ASR_TIMEOUT_MS/);
    expect(() => loadConfig({ ASR_TIMEOUT_MS: '90000000' }, '/srv/xpin')).toThrow(/ASR_TIMEOUT_MS/);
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
