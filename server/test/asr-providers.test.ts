import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AsrContext } from '../src/asr/provider.ts';
import { buildProviders, canonicalProviderId } from '../src/asr/providers.ts';
import type { WhisperRunnerOptions } from '../src/asr/whisper-cli.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { makeWav } from './helpers.ts';

const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'pixel8-20261229-0007', startedAt: STARTED_AT.toISOString() };
const MODELS = join(homedir(), '.cache/xpin/models');

let scratch: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'xpin-providers-'));
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function config(env: Record<string, string> = {}): Config {
  return loadConfig({ XPIN_DATA_DIR: '/tmp/xpin-providers', ...env }, '/srv/xpin');
}

describe('ASR provider wiring (docs/04 §6.2, §6.2b, §6.2c)', () => {
  it('builds the chain in the configured order, SenseVoice first by default', () => {
    expect(buildProviders(config()).map((provider) => provider.id)).toEqual(['sensevoice', 'whisper.cpp']);
  });

  it('hands SenseVoice the configured interpreter, model directory and VAD', async () => {
    const calls: { bin: string; args: string[] }[] = [];
    const providers = buildProviders(config(), {
      commandRunner: async (bin, args) => {
        calls.push({ bin, args });
        return { stdout: '{"lines":[]}', stderr: '' };
      },
    });

    await providers[0]!.transcribe('/data/audio/2026-12-29/seg.wav', CTX);

    expect(calls).toEqual([
      {
        bin: '/srv/xpin/.venv/bin/python',
        args: [
          expect.stringMatching(/sensevoice_transcribe\.py$/),
          '--model-dir',
          join(MODELS, 'sense-voice'),
          '--vad-model',
          join(MODELS, 'silero_vad.onnx'),
          '--wav',
          '/data/audio/2026-12-29/seg.wav',
          '--language',
          'zh',
        ],
      },
    ]);
  });

  it('hands whisper the configured binary, model and scratch directory', async () => {
    let seen: WhisperRunnerOptions | undefined;
    const providers = buildProviders(
      config({ ASR_PROVIDER: 'whisper', XPIN_WHISPER_BIN: '/opt/bin/whisper-cli', XPIN_WHISPER_MODEL: '/models/w.bin' }),
      {
        whisperRunner: (options) => {
          seen = options;
          return async () => ({ transcription: [] });
        },
      },
    );

    expect(seen).toEqual({
      whisperBin: '/opt/bin/whisper-cli',
      modelPath: '/models/w.bin',
      lang: 'zh',
      dataDir: '/tmp/xpin-providers',
    });
    expect(providers[0]!.id).toBe('whisper.cpp');
  });

  it('builds the cloud provider from ASR_CLOUD_* and speaks the provider contract', async () => {
    const requested: { url: string; authorization: unknown }[] = [];
    const providers = buildProviders(
      config({
        ASR_PROVIDER: 'api',
        ASR_CLOUD_BASE_URL: 'https://asr.example.com/v1',
        ASR_CLOUD_API_KEY: 'sk-test',
        ASR_CLOUD_MODEL: 'qwen3-asr-flash',
      }),
      {
        fetch: async (input, init) => {
          requested.push({ url: String(input), authorization: (init?.headers as Record<string, unknown>)?.authorization });
          return new Response(
            JSON.stringify({ text: '云上回来的文字', segments: [{ start: 0, end: 1.5, text: '云上回来的文字' }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      },
    );

    expect(providers.map((provider) => provider.id)).toEqual(['cloud-api']);
    const wav = join(scratch, 'cloud.wav');
    writeFileSync(wav, makeWav({ seconds: 1 }));

    const utterances = await providers[0]!.transcribe(wav, CTX);

    expect(requested).toEqual([
      { url: 'https://asr.example.com/v1/audio/transcriptions', authorization: 'Bearer sk-test' },
    ]);
    expect(utterances).toEqual([
      {
        id: 'pixel8-20261229-0007-u0000',
        day: '2026-12-29',
        start: STARTED_AT.toISOString(),
        end: new Date(STARTED_AT.getTime() + 1500).toISOString(),
        text: '云上回来的文字',
        segmentId: 'pixel8-20261229-0007',
        offsetMs: 0,
        asrProvider: 'cloud-api',
      },
    ]);
  });

  it('refuses an unknown provider name and names the ones it knows', () => {
    expect(() => canonicalProviderId('fire-red', 'ASR_PROVIDER')).toThrow(/unknown ASR provider "fire-red".*sensevoice/s);
    expect(canonicalProviderId('local', 'ASR_PROVIDER')).toBe('sensevoice');
    expect(canonicalProviderId('api', 'ASR_PROVIDER')).toBe('cloud-api');
  });
});
