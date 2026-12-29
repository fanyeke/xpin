import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AsrContext } from '../src/asr/provider.ts';
import { createSenseVoiceProvider } from '../src/asr/sensevoice-provider.ts';

const SENSEVOICE_MODEL = process.env.ASR_SENSEVOICE_MODEL ?? join(homedir(), '.cache/xpin/models/sense-voice');
const SENSEVOICE_VAD = process.env.ASR_SENSEVOICE_VAD ?? join(homedir(), '.cache/xpin/models/silero_vad.onnx');
const PYTHON = process.env.ASR_SENSEVOICE_PYTHON ?? join(process.cwd(), '.venv', 'bin', 'python');

const READY = existsSync(join(SENSEVOICE_MODEL, 'model.int8.onnx')) && existsSync(SENSEVOICE_VAD) && existsSync(PYTHON);
if (!READY) {
  // Never a silent skip: a run without the model has not checked silence behaviour at all.
  console.warn(
    `skipped: model missing (sense-voice model at ${SENSEVOICE_MODEL}, vad at ${SENSEVOICE_VAD}, python at ${PYTHON})`,
  );
}

const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'it-silence-20s', startedAt: STARTED_AT.toISOString() };

/** 16 kHz mono 16-bit PCM WAV of digital silence, built by hand so the oracle is not our own parser. */
function silentWav(seconds: number): Buffer {
  const dataBytes = seconds * 16_000 * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(16_000, 24);
  header.writeUInt32LE(32_000, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, Buffer.alloc(dataBytes)]);
}

let dataDir: string;

afterAll(() => {
  if (dataDir !== undefined) rmSync(dataDir, { recursive: true, force: true });
});

describe.skipIf(!READY)('SenseVoice over pure silence (H8)', () => {
  it('reports no lines instead of hallucinating a word over 20 s of silence', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'xpin-sv-silence-'));
    const wav = join(dataDir, 'silence-20s.wav');
    writeFileSync(wav, silentWav(20));

    const utterances = await createSenseVoiceProvider({
      python: PYTHON,
      modelDir: SENSEVOICE_MODEL,
      vadModel: SENSEVOICE_VAD,
      language: 'zh',
    }).transcribe(wav, CTX);

    expect(utterances).toEqual([]);
  });
});
