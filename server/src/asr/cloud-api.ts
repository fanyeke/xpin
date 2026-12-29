import { readFileSync } from 'node:fs';
import { wavDurationMs } from '../audio.ts';
import type { Utterance } from '../types.ts';
import type { AsrContext, AsrProvider } from './provider.ts';
import { utterancesFromSentences } from './provider.ts';
import { foldAtoms, type Sentence } from './whisper-json.ts';

export const CLOUD_PROVIDER_ID = 'cloud-api';
/** Epsilon for the seconds -> milliseconds conversion of API timestamps. */
const SECONDS = 1000;

function fail(message: string): never {
  throw new Error(`cloud ASR: ${message}`);
}

function boundsOf(raw: unknown, what: string): { from: number; to: number } {
  if (typeof raw !== 'object' || raw === null) fail(`${what} is not an object`);
  const { start, end } = raw as { start?: unknown; end?: unknown };
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) {
    fail(`${what} has non-numeric start/end`);
  }
  return { from: Math.round(start * SECONDS), to: Math.round(end * SECONDS) };
}

/**
 * Reads an OpenAI compatible `verbose_json` answer. `segments` are seconds relative to the file;
 * a service that only returns `text` is folded into one line spanning the audio we sent, which is
 * the only bound we actually know (docs/04 §6.2c 逐句时间需实测).
 */
export function parseCloudTranscription(payload: unknown, fallbackDurationMs: number): Sentence[] {
  if (typeof payload !== 'object' || payload === null) fail('answer is not an object');
  const { segments, text } = payload as { segments?: unknown; text?: unknown };

  if (segments !== undefined) {
    if (!Array.isArray(segments)) fail('segments is not an array');
    const atoms = segments.map((segment, index) => {
      const { from, to } = boundsOf(segment, `segment ${index}`);
      if (to < from) fail(`segment ${index} ends before it starts`);
      const body = (segment as { text?: unknown }).text;
      if (typeof body !== 'string') fail(`segment ${index} has no text`);
      return { text: body, from, to };
    });
    if (atoms.length === 0) fail('segments is empty');
    const folded = foldAtoms(atoms);
    if (folded.length === 0) fail('segments carried no text');
    return folded;
  }

  if (typeof text !== 'string') fail('answer has neither segments nor text');
  const trimmed = text.trim();
  if (trimmed === '') fail('answer text is empty');
  return [{ index: 0, offsetMs: 0, endOffsetMs: fallbackDurationMs, text: trimmed }];
}

export type CloudProviderOptions = {
  /** Everything before /audio/transcriptions, e.g. https://dashscope.aliyuncs.com/compatible-mode/v1 */
  baseUrl: string;
  apiKey: string;
  model: string;
  language?: string;
  /** Test seam: a mock endpoint stands in for the real service. */
  fetch?: typeof fetch;
};

/**
 * An OpenAI compatible cloud ASR provider (docs/04 §6.2c). Only ever used when it is in the
 * configured chain, so audio leaves the machine only because the owner asked for it.
 */
export function createCloudProvider(options: CloudProviderOptions): AsrProvider {
  const doFetch = options.fetch ?? fetch;

  return {
    id: CLOUD_PROVIDER_ID,
    async transcribe(wavPath: string, ctx: AsrContext): Promise<Utterance[]> {
      const audio = readFileSync(wavPath);
      const durationMs = wavDurationMs(wavPath);

      const form = new FormData();
      form.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
      form.append('model', options.model);
      form.append('response_format', 'verbose_json');
      if (options.language !== undefined) form.append('language', options.language);

      const response = await doFetch(`${options.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: form,
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        fail(`answered ${response.status}: ${body.trim().slice(-400)}`);
      }

      return utterancesFromSentences(CLOUD_PROVIDER_ID, ctx, parseCloudTranscription(await response.json(), durationMs));
    },
  };
}
