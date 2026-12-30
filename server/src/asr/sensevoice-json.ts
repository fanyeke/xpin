import { foldAtoms, type Atom, type Sentence } from './whisper-json.ts';

/** One VAD bounded stretch of speech: SenseVoice has no word timestamps, so this is the unit we get. */
export type SenseVoiceLine = { startMs: number; endMs: number; text: string };

function fail(message: string): never {
  throw new Error(`SenseVoice output: ${message}`);
}

/** Reads `sensevoice_transcribe.py` stdout. Anything else is a broken helper, not an empty transcript. */
export function parseSenseVoiceOutput(stdout: string): SenseVoiceLine[] {
  let payload: unknown;
  try {
    payload = JSON.parse(stdout) as unknown;
  } catch {
    fail(`stdout is not JSON: ${JSON.stringify(stdout.slice(0, 120))}`);
  }
  if (typeof payload !== 'object' || payload === null) fail('missing lines array');
  const { lines } = payload as { lines?: unknown };
  if (!Array.isArray(lines)) fail('missing lines array');

  const parsed: SenseVoiceLine[] = [];
  for (const raw of lines) {
    if (typeof raw !== 'object' || raw === null) fail('a line is not an object');
    const line = raw as { startMs?: unknown; endMs?: unknown; text?: unknown };
    if (typeof line.startMs !== 'number' || typeof line.endMs !== 'number') {
      fail('a line has non-numeric bounds');
    }
    if (line.endMs < line.startMs) fail('a line ends before it starts');
    if (typeof line.text !== 'string') fail('a line text is not a string');
    const text = line.text.trim();
    if (text === '') continue;
    parsed.push({ startMs: line.startMs, endMs: line.endMs, text });
  }
  return parsed;
}

/** VAD lines become the same playable sentences every other provider produces (docs/04 §6.3). */
export function toSenseVoiceSentences(lines: SenseVoiceLine[]): Sentence[] {
  const atoms: Atom[] = lines.map((line) => ({ text: line.text, from: line.startMs, to: line.endMs }));
  return foldAtoms(atoms);
}
