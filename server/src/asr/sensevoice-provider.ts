import { fileURLToPath } from 'node:url';
import { runCommand, type RunOptions } from '../exec.ts';
import type { AsrContext, AsrProvider } from './provider.ts';
import { utterancesFromSentences } from './provider.ts';
import { parseSenseVoiceOutput, toSenseVoiceSentences } from './sensevoice-json.ts';
import type { Utterance } from '../types.ts';

export const SENSEVOICE_PROVIDER_ID = 'sensevoice';

/** Swappable so tests (and a future in-process binding) do not need a Python interpreter. */
export type CommandRunner = (
  bin: string,
  args: string[],
  options?: RunOptions,
) => Promise<{ stdout: string; stderr: string }>;

export type SenseVoiceArgsInput = {
  scriptPath: string;
  modelDir: string;
  vadModel: string;
  wavPath: string;
  language: string;
};

/** The helper is a subprocess: sherpa-onnx is a Python package, Node talks to it over argv/stdout. */
export function buildSenseVoiceArgs(input: SenseVoiceArgsInput): string[] {
  return [
    input.scriptPath,
    '--model-dir',
    input.modelDir,
    '--vad-model',
    input.vadModel,
    '--wav',
    input.wavPath,
    '--language',
    input.language,
  ];
}

export type SenseVoiceProviderOptions = {
  /** Interpreter with sherpa-onnx installed (the checked out server's .venv by default). */
  python: string;
  scriptPath?: string;
  modelDir: string;
  vadModel: string;
  language: string;
  run?: CommandRunner;
};

const DEFAULT_SCRIPT = fileURLToPath(new URL('./sensevoice_transcribe.py', import.meta.url));

/**
 * SenseVoice behind the provider seam (docs/04 §6.2b). No word timestamps: the Silero VAD segments
 * cut inside the helper are the timestamps, and adjacent segments fold into sentences here.
 */
export function createSenseVoiceProvider(options: SenseVoiceProviderOptions): AsrProvider {
  const scriptPath = options.scriptPath ?? DEFAULT_SCRIPT;
  const run = options.run ?? runCommand;

  return {
    id: SENSEVOICE_PROVIDER_ID,
    async transcribe(wavPath: string, ctx: AsrContext): Promise<Utterance[]> {
      const { stdout } = await run(
        options.python,
        buildSenseVoiceArgs({
          scriptPath,
          modelDir: options.modelDir,
          vadModel: options.vadModel,
          wavPath,
          language: options.language,
        }),
        ctx.signal === undefined ? undefined : { signal: ctx.signal },
      );
      return utterancesFromSentences(SENSEVOICE_PROVIDER_ID, ctx, toSenseVoiceSentences(parseSenseVoiceOutput(stdout)));
    },
  };
}
