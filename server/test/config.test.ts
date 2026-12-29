import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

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
      },
      '/srv/xpin',
    );
    expect(config).toEqual({
      dataDir: '/tmp/xpin-data',
      host: '0.0.0.0',
      port: 9001,
      whisperBin: '/opt/homebrew/bin/whisper-cli',
      whisperModel: join(homedir(), 'models/ggml-small.bin'),
      ffmpegBin: '/opt/homebrew/bin/ffmpeg',
      lang: 'en',
      pollIntervalMs: 250,
    });
  });

  it('rejects an unparseable port instead of silently falling back to the default', () => {
    expect(() => loadConfig({ XPIN_PORT: 'http' }, '/srv/xpin')).toThrow(/XPIN_PORT/);
    expect(() => loadConfig({ XPIN_PORT: '70000' }, '/srv/xpin')).toThrow(/XPIN_PORT/);
    expect(() => loadConfig({ XPIN_POLL_MS: '-5' }, '/srv/xpin')).toThrow(/XPIN_POLL_MS/);
  });
});
