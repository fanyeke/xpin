import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { runCommand } from './exec.ts';

export type WavInfo = {
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
  durationMs: number;
};

/** The single audio format the service stores and serves (docs/04 §5.3). */
export const CANONICAL = { sampleRate: 16_000, channels: 1, bitsPerSample: 16 } as const;

function fail(message: string): never {
  throw new Error(`wav: ${message}`);
}

/** Reads the RIFF header. Unreadable or truncated files throw instead of reporting zero. */
export function readWavInfo(buffer: Buffer): WavInfo {
  if (buffer.length < 12) fail('file is too short to hold a header');
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    fail('file is not a RIFF/WAVE file');
  }

  let channels: number | undefined;
  let sampleRate: number | undefined;
  let byteRate: number | undefined;
  let bitsPerSample: number | undefined;
  let dataBytes: number | undefined;

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;

    if (id === 'fmt ') {
      if (body + 16 > buffer.length) fail('fmt chunk is truncated');
      const audioFormat = buffer.readUInt16LE(body);
      if (audioFormat !== 1) fail(`only PCM is supported, got format ${audioFormat}`);
      channels = buffer.readUInt16LE(body + 2);
      sampleRate = buffer.readUInt32LE(body + 4);
      byteRate = buffer.readUInt32LE(body + 8);
      bitsPerSample = buffer.readUInt16LE(body + 14);
    } else if (id === 'data') {
      if (body + size > buffer.length) fail('data chunk is truncated');
      dataBytes = size;
      break;
    }
    // Chunks are word aligned: an odd payload carries a pad byte we must step over.
    offset = body + size + (size % 2);
  }

  if (channels === undefined || sampleRate === undefined || byteRate === undefined) fail('missing fmt chunk');
  if (bitsPerSample === undefined) fail('missing fmt chunk');
  if (dataBytes === undefined) fail('missing data chunk');
  if (byteRate === 0) fail('fmt chunk reports a zero byte rate');

  return {
    channels,
    sampleRate,
    bitsPerSample,
    dataBytes,
    durationMs: Math.round((dataBytes * 1000) / byteRate),
  };
}

export function wavDurationMs(file: string): number {
  return readWavInfo(readFileSync(file)).durationMs;
}

/**
 * An upload body that already is the stored format is moved into place instead of paying ffmpeg to
 * re-encode an identical file. Returns undefined for anything else, so the caller falls back to
 * transcodeToWav; an unreadable file is "not canonical", never "fine", and ffmpeg then fails loudly.
 */
export function adoptCanonicalWav(input: { src: string; dest: string }): WavInfo | undefined {
  let info: WavInfo;
  try {
    info = readWavInfo(readFileSync(input.src));
  } catch {
    return undefined;
  }
  if (
    info.channels !== CANONICAL.channels ||
    info.sampleRate !== CANONICAL.sampleRate ||
    info.bitsPerSample !== CANONICAL.bitsPerSample
  ) {
    return undefined;
  }
  mkdirSync(dirname(input.dest), { recursive: true });
  renameSync(input.src, input.dest);
  return info;
}

export type TranscodeInput = { src: string; dest: string; ffmpegBin: string };

/**
 * Any input ffmpeg can read -> 16 kHz mono PCM WAV, written to a temp name and renamed on success
 * so the watcher never indexes a half-written file (docs/04 §5.1 atomic rename).
 */
export async function transcodeToWav(input: TranscodeInput): Promise<WavInfo> {
  mkdirSync(dirname(input.dest), { recursive: true });
  const part = `${input.dest}.part`;
  try {
    await runCommand(input.ffmpegBin, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      input.src,
      '-ac',
      String(CANONICAL.channels),
      '-ar',
      String(CANONICAL.sampleRate),
      '-c:a',
      'pcm_s16le',
      '-f',
      'wav',
      part,
    ]);
    const info = readWavInfo(readFileSync(part));
    if (
      info.channels !== CANONICAL.channels ||
      info.sampleRate !== CANONICAL.sampleRate ||
      info.bitsPerSample !== CANONICAL.bitsPerSample
    ) {
      fail(`transcoded file is not 16 kHz mono 16-bit: ${JSON.stringify(info)}`);
    }
    renameSync(part, input.dest);
    return info;
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}
