import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWavInfo, wavDurationMs } from '../src/audio.ts';

/** Canonical PCM WAV header + silent samples, built here so the oracle is plain arithmetic. */
function wav(options: { seconds: number; sampleRate?: number; channels?: number; extraChunk?: boolean }): Buffer {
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

  // ffmpeg writes a LIST/INFO chunk between fmt and data; make sure parsing survives it.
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

  return Buffer.concat([
    riff,
    fmt,
    options.extraChunk ? list : Buffer.alloc(0),
    dataHeader,
    Buffer.alloc(dataBytes),
  ]);
}

describe('wav header parsing (docs/04 §5.3 canonical 16 kHz mono storage)', () => {
  it('reads the format and duration of the transcoded file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xpin-wav-'));
    const file = join(dir, 'three-and-a-half.wav');
    try {
      writeFileSync(file, wav({ seconds: 3.5 }));
      expect(readWavInfo(wav({ seconds: 3.5 }))).toEqual({
        channels: 1,
        sampleRate: 16_000,
        bitsPerSample: 16,
        dataBytes: 112_000,
        durationMs: 3500,
      });
      expect(wavDurationMs(file)).toBe(3500);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips auxiliary chunks between fmt and data', () => {
    expect(readWavInfo(wav({ seconds: 1, extraChunk: true })).durationMs).toBe(1000);
  });

  it('reports the source format of a 48 kHz stereo file', () => {
    expect(readWavInfo(wav({ seconds: 2, sampleRate: 48_000, channels: 2 }))).toMatchObject({
      channels: 2,
      sampleRate: 48_000,
      bitsPerSample: 16,
      durationMs: 2000,
    });
  });

  it('fails closed on a file that is not a readable wav', () => {
    expect(() => readWavInfo(Buffer.from('not a wav at all'))).toThrow(/wav/i);
    expect(() => readWavInfo(Buffer.alloc(0))).toThrow(/wav/i);
    const truncated = wav({ seconds: 1 }).subarray(0, 30);
    expect(() => readWavInfo(truncated)).toThrow(/wav/i);
  });
});
