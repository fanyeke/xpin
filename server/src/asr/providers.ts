import type { Config } from '../config.ts';
import { createCloudProvider } from './cloud-api.ts';
import type { AsrProvider } from './provider.ts';
import { createSenseVoiceProvider, type CommandRunner } from './sensevoice-provider.ts';
import { createWhisperRunner, type WhisperRunner, type WhisperRunnerOptions } from './whisper-cli.ts';
import { createWhisperProvider } from './whisper-provider.ts';

/** Every provider id the service knows, plus the short aliases docs/04 §6.2 uses. */
const PROVIDER_IDS: Record<string, string> = {
  local: 'sensevoice',
  sensevoice: 'sensevoice',
  whisper: 'whisper.cpp',
  'whisper.cpp': 'whisper.cpp',
  api: 'cloud-api',
  'cloud-api': 'cloud-api',
};

/** Resolves one configured provider name; an unknown name is a configuration bug, not a skip. */
export function canonicalProviderId(name: string, source: string): string {
  const id = PROVIDER_IDS[name];
  if (id === undefined) {
    throw new Error(`${source}: unknown ASR provider ${JSON.stringify(name)} (known: ${Object.keys(PROVIDER_IDS).join(', ')})`);
  }
  return id;
}

export type ProviderOverrides = {
  /** Test seams; the real subprocess runners and fetch are used when these are omitted. */
  commandRunner?: CommandRunner;
  whisperRunner?: (options: WhisperRunnerOptions) => WhisperRunner;
  fetch?: typeof fetch;
};

/** Builds the configured provider chain in order; the first one listed is the default (docs/04 §6.2). */
export function buildProviders(config: Config, overrides: ProviderOverrides = {}): AsrProvider[] {
  return config.asrProviders.map((id) => buildProvider(id, config, overrides));
}

/** One provider by canonical id, whether or not it is in the configured chain (the dashboard needs both). */
export function buildProvider(id: string, config: Config, overrides: ProviderOverrides = {}): AsrProvider {
  {
    switch (id) {
      case 'sensevoice':
        return createSenseVoiceProvider({
          python: config.senseVoice.python,
          modelDir: config.senseVoice.modelDir,
          vadModel: config.senseVoice.vadModel,
          language: config.lang,
          ...(overrides.commandRunner === undefined ? {} : { run: overrides.commandRunner }),
        });
      case 'whisper.cpp': {
        const options: WhisperRunnerOptions = {
          whisperBin: config.whisperBin,
          modelPath: config.whisperModel,
          lang: config.lang,
          dataDir: config.dataDir,
        };
        return createWhisperProvider((overrides.whisperRunner ?? createWhisperRunner)(options));
      }
      case 'cloud-api': {
        const cloud = config.cloudApi;
        if (cloud === undefined) throw new Error('cloud-api provider requested without ASR_CLOUD_* configuration');
        return createCloudProvider({
          baseUrl: cloud.baseUrl,
          apiKey: cloud.apiKey,
          model: cloud.model,
          language: config.lang,
          ...(overrides.fetch === undefined ? {} : { fetch: overrides.fetch }),
        });
      }
      default:
        throw new Error(`unknown ASR provider: ${JSON.stringify(id)}`);
    }
  }
}
