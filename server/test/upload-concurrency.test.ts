import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type XpinDb } from '../src/db.ts';
import type { Transcode } from '../src/ingest.ts';
import { createLogger } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import { makeWav } from './helpers.ts';

const NOW = new Date(2026, 11, 29, 12, 0, 0);
const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const DAY = '2026-12-29';

let dataDir: string;
let db: XpinDb;
let pairing: PairingService;
let server: HttpServer;
/** Where both transcoders met: the two requests are guaranteed to overlap inside the transcoder. */
let arrived: string[];
let releaseGate!: () => void;

/** Bodies that are not 16 kHz mono, so both uploads go through the transcoder and meet at the gate. */
const bodyOf = (seconds: number): Buffer => makeWav({ seconds, sampleRate: 44_100, channels: 2 });

const gatedTranscode: Transcode = async ({ src, dest }) => {
  arrived.push(src);
  if (arrived.length === 2) releaseGate();
  await gate;
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, readFileSync(src));
  return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
};

let gate: Promise<void>;

function put(id: string, body: Buffer): Promise<Response> {
  return fetch(`${server.url}/v1/segments/${id}`, {
    method: 'PUT',
    headers: {
      'content-type': 'audio/wav',
      'x-xpin-format': 'wav',
      'x-xpin-device-id': 'pixel8',
      'x-xpin-started-at': RECORDED_AT.toISOString(),
    },
    body,
  });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-put-race-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  arrived = [];
  gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: gatedTranscode,
    now: () => NOW,
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('two PUTs for the same segment id arriving at once (H4)', () => {
  it('answers one 201 and one 204 for the same content, never a 500', async () => {
    const body = bodyOf(2);

    const responses = await Promise.all([put('pixel8-20261229-0007', body), put('pixel8-20261229-0007', body)]);
    const statuses = responses.map((response) => response.status).sort();

    expect(arrived).toHaveLength(2);
    // Each request streams into its own temp file: the two bodies cannot share one inode.
    expect(new Set(arrived).size).toBe(2);
    expect(statuses).toEqual([201, 204]);
    expect(db.listDaySegments(DAY).map((row) => row.id)).toEqual(['pixel8-20261229-0007']);
    expect(readFileSync(join(dataDir, 'audio', DAY, 'pixel8-20261229-0007.wav')).equals(body)).toBe(true);
    // No temp file is left behind once both requests are done.
    expect(readdirSync(join(dataDir, 'audio', DAY))).toEqual(['pixel8-20261229-0007.wav']);
  });

  it('stores exactly one of two different bodies for the same id, never a mix', async () => {
    const first = bodyOf(2);
    const second = bodyOf(3);

    const responses = await Promise.all([put('pixel8-20261229-0008', first), put('pixel8-20261229-0008', second)]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 204]);
    const stored = readFileSync(join(dataDir, 'audio', DAY, 'pixel8-20261229-0008.wav'));
    expect(stored.equals(first) || stored.equals(second)).toBe(true);
    expect(readdirSync(join(dataDir, 'audio', DAY))).toEqual(['pixel8-20261229-0008.wav']);
  });
});
