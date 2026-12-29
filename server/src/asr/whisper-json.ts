export type Sentence = {
  index: number;
  offsetMs: number;
  endOffsetMs: number;
  text: string;
};

/** One timestamped piece of text from any provider: a whisper token, a VAD line, an API segment. */
export type Atom = { text: string; from: number; to: number };

/** A line break, question or exclamation ends a line no matter how short it is. */
const STRONG_BREAK = new Set(['。', '！', '？', '!', '?', ';', '；']);
/** A comma only ends a line once the line carries enough words to stand alone. */
const WEAK_BREAK = new Set(['，', ',', '、']);
/** Short clauses below this character count ride along with the next clause (docs/04 §6.3). */
const MIN_CHARS = 12;
/** Upper bounds for speech that whisper never punctuates. */
const MAX_CHARS = 60;
const MAX_MS = 20_000;
/** Silence wider than this is a real gap, not a whisper segment boundary mid-sentence. */
const MAX_MERGE_GAP_MS = 1000;

function fail(message: string): never {
  throw new Error(`whisper output: ${message}`);
}

function offsetsOf(value: unknown, what: string): { from: number; to: number } {
  if (typeof value !== 'object' || value === null) fail(`${what} is missing offsets`);
  const { from, to } = value as { from?: unknown; to?: unknown };
  if (typeof from !== 'number' || typeof to !== 'number') fail(`${what} has non-numeric offsets`);
  return { from, to };
}

function isSpecialToken(text: string): boolean {
  return /^\[.*\]$/.test(text) || /^<\|.*\|>$/.test(text);
}

function collectTokens(entry: unknown): Atom[] {
  if (typeof entry !== 'object' || entry === null) fail('transcription entry is not an object');
  const segment = entry as { text?: unknown; offsets?: unknown; tokens?: unknown };

  if (Array.isArray(segment.tokens) && segment.tokens.length > 0) {
    const tokens: Atom[] = [];
    for (const raw of segment.tokens) {
      if (typeof raw !== 'object' || raw === null) fail('token is not an object');
      const token = raw as { text?: unknown; offsets?: unknown };
      if (typeof token.text !== 'string') fail('token text is not a string');
      if (isSpecialToken(token.text) || token.text === '') continue;
      const { from, to } = offsetsOf(token.offsets, 'a token');
      tokens.push({ text: token.text, from, to });
    }
    return tokens;
  }

  // whisper-cli was not asked for token timestamps: the whole segment is one atom.
  if (typeof segment.text !== 'string') fail('transcription entry text is not a string');
  if (segment.text.trim() === '') return [];
  const { from, to } = offsetsOf(segment.offsets, 'a transcription entry');
  return [{ text: segment.text, from, to }];
}

/**
 * A provider can hand over one atom longer than a playable line (a SenseVoice VAD stretch with no
 * pause inside it). Split it on the character budget and share its time by character count, so the
 * line rules stay the same whichever provider produced the text.
 */
function chunkLongAtom(atom: Atom): Atom[] {
  if (atom.text.length <= MAX_CHARS) return [atom];
  const span = atom.to - atom.from;
  const parts: Atom[] = [];
  for (let start = 0; start < atom.text.length; start += MAX_CHARS) {
    const end = Math.min(start + MAX_CHARS, atom.text.length);
    const from = atom.from + Math.round((span * start) / atom.text.length);
    const to = end >= atom.text.length ? atom.to : atom.from + Math.round((span * end) / atom.text.length);
    parts.push({ text: atom.text.slice(start, end), from, to });
  }
  return parts;
}

/**
 * Folds timestamped atoms into playable lines (docs/04 §6.3): offsets stay relative to the segment
 * and absolute time is applied downstream, so every provider gets the same line rules.
 */
export function foldAtoms(atoms: Atom[]): Sentence[] {
  const pieces = atoms.flatMap(chunkLongAtom);
  const sentences: Sentence[] = [];
  let current: { text: string; from: number; to: number } | null = null;

  const flush = (): void => {
    if (current === null) return;
    const text = current.text.trim();
    if (text !== '') {
      sentences.push({ index: sentences.length, offsetMs: current.from, endOffsetMs: current.to, text });
    }
    current = null;
  };

  for (const atom of pieces) {
    if (current !== null && atom.from - current.to > MAX_MERGE_GAP_MS) flush();
    if (current === null) current = { text: '', from: atom.from, to: atom.to };
    // whisper tokens carry their own spacing; only two bare Latin words would otherwise run together.
    const needsSpace = /[A-Za-z0-9]$/.test(current.text) && /^[A-Za-z0-9]/.test(atom.text);
    current.text += needsSpace ? ` ${atom.text}` : atom.text;
    current.to = Math.max(current.to, atom.to);

    const trimmed = current.text.trim();
    const chars = trimmed.replace(/\s+/g, '').length;
    const last = trimmed.slice(-1);
    if (STRONG_BREAK.has(last)) flush();
    else if (WEAK_BREAK.has(last) && chars >= MIN_CHARS) flush();
    else if (chars >= MAX_CHARS || current.to - current.from >= MAX_MS) flush();
  }
  flush();
  return sentences;
}

/**
 * Fold whisper.cpp token timestamps into playable lines (docs/04 §6.3).
 * Offsets stay relative to the segment; absolute time is applied downstream.
 */
export function toSentences(whisperJson: unknown): Sentence[] {
  if (typeof whisperJson !== 'object' || whisperJson === null) fail('missing transcription array');
  const transcription = (whisperJson as { transcription?: unknown }).transcription;
  if (!Array.isArray(transcription)) fail('missing transcription array');

  const atoms: Atom[] = [];
  for (const entry of transcription) {
    for (const token of collectTokens(entry)) atoms.push(token);
  }
  return foldAtoms(atoms);
}
