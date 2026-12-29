/** Shared test helpers: synthetic WAV files and temp data directories. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Canonical PCM WAV (header + silent samples), built with plain arithmetic as the oracle. */
export function makeWav(options: { seconds: number; sampleRate?: number; channels?: number; extraChunk?: boolean }): Buffer {
  const sampleRate = options.sampleRate ?? 16_000;
  const channels = options.channels ?? 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const dataBytes = Math.round(byteRate * options.seconds);
  const blockAlign = (channels * bitsPerSample) / 8;

  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(byteRate, 16);
  fmt.writeUInt16LE(blockAlign, 20);
  fmt.writeUInt16LE(bitsPerSample, 22);

  // ffmpeg writes a LIST/INFO chunk between fmt and data; parsing must survive it.
  const list = Buffer.alloc(20);
  if (options.extraChunk) {
    list.write('LIST', 0, 'ascii');
    list.writeUInt32LE(12, 4);
    list.write('INFOISFT\0\0', 8, 'ascii');
  }

  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 'ascii');
  dataHeader.writeUInt32LE(dataBytes, 4);

  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + fmt.length + (options.extraChunk ? list.length : 0) + dataHeader.length + dataBytes, 4);
  riff.write('WAVE', 8, 'ascii');

  return Buffer.concat([riff, fmt, options.extraChunk ? list : Buffer.alloc(0), dataHeader, Buffer.alloc(dataBytes)]);
}

/** Writes a wav into <dataDir>/audio/<day>/ under the name the index expects. */
export function writeStoredWav(dataDir: string, relPath: string, seconds = 1): string {
  const path = join(dataDir, relPath);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, makeWav({ seconds }));
  return path;
}
