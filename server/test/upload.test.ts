import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Transcode } from '../src/ingest.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing, type PairingService } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const NOW = new Date(2026, 11, 30, 9, 0, 0);
/**
 * 00:30 on Dec 30 in the computer's zone. In UTC (and in Asia/Shanghai, where CI runs, it is Dec 29
 * 16:30Z) that is still Dec 29, so the stored day tells a local calendar day from a UTC one apart.
 */
const STARTED_AT = new Date(2026, 11, 30, 0, 30, 0);
const DAY = '2026-12-30';
const TOKEN = 'Bearer not-a-real-token';

type Headers = Record<string, string>;

const REQUIRED: Headers = {
  'content-type': 'audio/wav',
  'x-xpin-format': 'wav',
  'x-xpin-device-id': 'pixel-8',
  'x-xpin-started-at': STARTED_AT.toISOString(),
};


let dataDir: string;
let db: XpinDb;
let pairing: PairingService;
let server: HttpServer;
let transcodeCalls: { src: string; dest: string }[];
let handedToPipeline: SegmentRecord[];

/** Stands in for ffmpeg: records the call and writes a 1 s file whose bytes differ from any body below. */
const fakeTranscode: Transcode = async ({ src, dest }) => {
  transcodeCalls.push({ src, dest });
  mkdirSync(join(dest, '..'), { recursive: true });
  writeFileSync(`${dest}.part`, makeWav({ seconds: 1, extraChunk: true }));
  renameSync(`${dest}.part`, dest);
  return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 32_000, durationMs: 1000 };
};

/** The required headers, overridden and/or with some removed; the result is the complete header set. */
function headers(over: Headers = {}, omit: string[] = []): Headers {
  const all: Headers = { ...REQUIRED, ...over };
  for (const name of omit) delete all[name];
  return all;
}

/** `h` is the complete header set; start from `headers({...})`. */
function put(id: string, h: Headers = headers(), body: Buffer = makeWav({ seconds: 1 })): Promise<Response> {
  return fetch(`${server.url}/v1/segments/${id}`, { method: 'PUT', headers: h, body });
}

function storedPath(id: string, day = DAY): string {
  return join(dataDir, 'audio', day, `${id}.wav`);
}

function logEvents(event: string): Record<string, unknown>[] {
  const text = readFileSync(join(dataDir, 'logs', `${localDay(NOW)}.log`), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((record) => record.event === event);
}

function utterance(segmentId: string): Utterance {
  return {
    id: `${segmentId}-u0000`,
    day: DAY,
    start: STARTED_AT.toISOString(),
    end: new Date(STARTED_AT.getTime() + 1000).toISOString(),
    text: '上一版音频转出来的文字,',
    segmentId,
    offsetMs: 0,
    asrProvider: 'whisper.cpp',
  };
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-upload-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  pairing = createPairing({ configPath: join(dataDir, 'config.json') });
  transcodeCalls = [];
  handedToPipeline = [];
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    // XPIN_SKIP_AUTH=1: these cases predate pairing and test other contracts; test/auth-http.test.ts
    // covers the real bearer check.
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: fakeTranscode,
    onSegmentStored: (record) => handedToPipeline.push(record),
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('PUT /v1/segments/{id} (docs/04 §4, §5.1)', () => {
  it('stores the body under data/audio/<day>/<id>.wav, indexes it as received and hands it to the pipeline', async () => {
    const response = await put('phone1-0007', headers({
      'x-xpin-trigger': 'vad',
      'x-xpin-interruption-before': 'call',
      'x-xpin-prev-gap-ms': '1500',
    }), makeWav({ seconds: 2, sampleRate: 44_100, channels: 2 }));

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ segmentId: 'phone1-0007', day: DAY, state: 'received' });

    // Not 16 kHz mono, so it goes through the transcoder: from a per-request .tmp next to the destination.
    expect(transcodeCalls).toHaveLength(1);
    expect(transcodeCalls[0]!.dest).toBe(storedPath('phone1-0007'));
    const tmp = transcodeCalls[0]!.src;
    expect(tmp.startsWith(`${storedPath('phone1-0007')}.`)).toBe(true);
    expect(tmp.endsWith('.tmp')).toBe(true);
    expect(tmp).not.toBe(`${storedPath('phone1-0007')}.tmp`);
    expect(existsSync(storedPath('phone1-0007'))).toBe(true);
    expect(readdirSync(join(dataDir, 'audio', DAY))).toEqual(['phone1-0007.wav']);

    expect(db.getSegment('phone1-0007')).toMatchObject({
      day: DAY,
      startedAt: STARTED_AT.toISOString(),
      state: 'received',
      format: 'wav',
      sampleRate: 16_000,
      durationMs: 1000,
      deviceId: 'pixel-8',
      trigger: 'vad',
      interruptionBefore: 'call',
      prevGapMs: 1500,
      path: `audio/${DAY}/phone1-0007.wav`,
    });
    expect(handedToPipeline.map((record) => record.id)).toEqual(['phone1-0007']);
  });

  it('keeps a body that already is 16 kHz mono as stored, skipping the transcoder', async () => {
    const body = makeWav({ seconds: 2 });
    const response = await put('phone1-0008', headers(), body);

    expect(response.status).toBe(201);
    expect(transcodeCalls).toEqual([]);
    expect(readFileSync(storedPath('phone1-0008')).equals(body)).toBe(true);
    expect(readdirSync(join(dataDir, 'audio', DAY))).toEqual(['phone1-0008.wav']);
    // Only the required headers: optional metadata takes its documented defaults.
    expect(db.getSegment('phone1-0008')).toMatchObject({ durationMs: 2000, sampleRate: 16_000, trigger: 'continuous' });
    expect(db.getSegment('phone1-0008')).not.toHaveProperty('interruptionBefore');
    expect(db.getSegment('phone1-0008')).not.toHaveProperty('prevGapMs');
  });

  it('clears the old provider lines, judgements and reported gap when the same id is uploaded again (H5)', async () => {
    const first = await put(
      'phone1-0007',
      headers({ 'x-xpin-prev-gap-ms': '1140000', 'x-xpin-interruption-before': 'call' }),
    );
    expect(first.status).toBe(201);
    for (const provider of ['whisper.cpp', 'sensevoice']) {
      db.saveTranscriptLines({
        segmentId: 'phone1-0007',
        day: DAY,
        provider,
        lines: [{ offsetMs: 0, endOffsetMs: 1000, text: '旧音频的转写' }],
      });
    }
    db.saveJudgement({
      day: DAY,
      segmentId: 'phone1-0007',
      offsetMs: 0,
      leftProvider: 'sensevoice',
      rightProvider: 'whisper.cpp',
      judgement: 'left',
      judgedAt: STARTED_AT.toISOString(),
    });
    expect(db.listDayGaps(DAY).map((gap) => gap.reason)).toEqual(['call']);

    const second = await put('phone1-0007', headers({ 'x-xpin-interruption-before': 'pause' }));

    expect(second.status).toBe(204);
    expect(db.listDayTranscriptLines(DAY, 'whisper.cpp')).toEqual([]);
    expect(db.listDayTranscriptLines(DAY, 'sensevoice')).toEqual([]);
    expect(db.listDayJudgements(DAY)).toEqual([]);
    expect(db.listDayGaps(DAY)).toEqual([
      { start: STARTED_AT.toISOString(), end: STARTED_AT.toISOString(), reason: 'pause' },
    ]);
  });

  it('answers 204 on a repeated PUT and replaces the file and the index row', async () => {
    const first = await put('phone1-0007', headers({ 'x-xpin-started-at': new Date(2026, 11, 29, 11, 0, 0).toISOString() }));
    expect(first.status).toBe(201);
    expect(db.listDaySegments('2026-12-29').map((s) => s.id)).toEqual(['phone1-0007']);
    // The first upload has been transcribed by now; a re-upload must not keep that stale transcript.
    db.updateSegmentState('phone1-0007', 'transcribed');
    db.saveUtterances('phone1-0007', [utterance('phone1-0007')]);

    const second = makeWav({ seconds: 3 });
    const response = await put('phone1-0007', headers({ 'x-xpin-device-id': 'pixel-9' }), second);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(db.getSegment('phone1-0007')).toMatchObject({
      day: DAY,
      deviceId: 'pixel-9',
      state: 'received',
      durationMs: 3000,
      path: `audio/${DAY}/phone1-0007.wav`,
    });
    expect(readFileSync(storedPath('phone1-0007')).equals(second)).toBe(true);
    expect(existsSync(storedPath('phone1-0007', '2026-12-29'))).toBe(false);
    expect(db.listDaySegments('2026-12-29')).toEqual([]);
    expect(db.listDayUtterances(DAY)).toEqual([]);
    expect(handedToPipeline.map((record) => record.id)).toEqual(['phone1-0007', 'phone1-0007']);
  });

  it.each([
    ['X-Xpin-Device-Id', 'x-xpin-device-id'],
    ['X-Xpin-Started-At', 'x-xpin-started-at'],
    ['X-Xpin-Format', 'x-xpin-format'],
  ])('answers 400 when %s is missing and stores nothing', async (canonical, name) => {
    for (const variant of [headers({}, [name]), headers({ [name]: '' })]) {
      const response = await put('phone1-0007', variant);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'invalid_header', header: canonical });
    }
    expect(transcodeCalls).toEqual([]);
    expect(db.listDaySegments(DAY)).toEqual([]);
    expect(existsSync(join(dataDir, 'audio'))).toBe(false);
  });

  it.each(['yesterday', '2026-12-29T10:00:00', '2026-12-29', '2026-12-29 10:00:00', '2026-02-30T10:00:00Z'])(
    'answers 400 for a start time that is not ISO 8601 with a timezone: %s',
    async (startedAt) => {
      const response = await put('phone1-0007', headers({ 'x-xpin-started-at': startedAt }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'invalid_header', header: 'X-Xpin-Started-At' });
    },
  );

  it('accepts a start time with a numeric UTC offset', async () => {
    const response = await put('phone1-0007', headers({ 'x-xpin-started-at': '2026-12-30T00:30:00+08:00' }));
    expect(response.status).toBe(201);
    expect(db.getSegment('phone1-0007')).toMatchObject({ startedAt: '2026-12-29T16:30:00.000Z' });
  });

  it.each([
    ['X-Xpin-Duration-Ms', 'x-xpin-duration-ms', 'two seconds'],
    ['X-Xpin-Sample-Rate', 'x-xpin-sample-rate', '16k'],
    ['X-Xpin-Prev-Gap-Ms', 'x-xpin-prev-gap-ms', '-5'],
    ['X-Xpin-Trigger', 'x-xpin-trigger', 'inbox'],
    ['X-Xpin-Interruption-Before', 'x-xpin-interruption-before', 'app-killed'],
  ])('answers 400 for a malformed %s instead of dropping it silently', async (canonical, name, value) => {
    const response = await put('phone1-0007', headers({ [name]: value }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_header', header: canonical });
    expect(db.listDaySegments(DAY)).toEqual([]);
  });

  it('answers 415 for a format or content type this version does not accept', async () => {
    const format = await put('phone1-0007', headers({ 'x-xpin-format': 'opus-webm' }));
    expect(format.status).toBe(415);
    expect(await format.json()).toMatchObject({ error: 'unsupported_media_type', header: 'X-Xpin-Format' });

    const contentType = await put('phone1-0007', headers({ 'content-type': 'audio/webm' }));
    expect(contentType.status).toBe(415);
    expect(await contentType.json()).toMatchObject({ error: 'unsupported_media_type', header: 'Content-Type' });

    const octetStream = await put('phone1-0008', headers({ 'content-type': 'application/octet-stream' }));
    expect(octetStream.status).toBe(201);
    expect(transcodeCalls).toEqual([]);
  });

  it('answers 413 over 200 MB and leaves neither a partial file nor an index row behind', async () => {
    function* chunks() {
      const mib = Buffer.alloc(1024 * 1024, 1);
      for (let i = 0; i < 201; i++) yield mib;
    }
    const response = await fetch(`${server.url}/v1/segments/phone1-0007`, {
      method: 'PUT',
      headers: headers({ 'content-type': 'application/octet-stream' }),
      body: ReadableStream.from(chunks()),
      duplex: 'half',
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'upload_too_large' });
    expect(transcodeCalls).toEqual([]);
    expect(db.getSegment('phone1-0007')).toBeUndefined();
    expect(existsSync(storedPath('phone1-0007'))).toBe(false);
    const dayDir = join(dataDir, 'audio', DAY);
    expect(existsSync(dayDir) ? readdirSync(dayDir) : []).toEqual([]);
  });

  it('records the presented token and the reported metadata without validating or logging the token', async () => {
    const response = await put('phone1-0007', headers({
      authorization: `Bearer ${TOKEN}`,
      'x-xpin-duration-ms': '2000',
      'x-xpin-sample-rate': '48000',
    }));
    expect(response.status).toBe(201);
    const withoutToken = await put('phone1-0008');
    expect(withoutToken.status).toBe(201);

    const accepted = logEvents('upload.accepted');
    expect(accepted.map((record) => [record.segmentId, record.auth, record.sampleRate, record.reportedDurationMs])).toEqual([
      ['phone1-0007', 'bearer', 48000, 2000],
      ['phone1-0008', 'none', 16_000, undefined],
    ]);
    expect(JSON.stringify(accepted)).not.toContain(TOKEN);
  });

  it('answers 400 for a path id that cannot be a file name', async () => {
    const traversal = await fetch(`${server.url}/v1/segments/..%2Fetc%2Fpasswd`, { method: 'PUT', headers: headers() });
    expect(traversal.status).toBe(400);
    expect(await traversal.json()).toMatchObject({ error: 'invalid_segment_id' });

    const leadingDash = await put('-not-an-id');
    expect(leadingDash.status).toBe(400);
    expect(db.listSegmentsByState('received')).toEqual([]);
    expect(existsSync(join(dataDir, 'audio'))).toBe(false);
  });

  it('routes only PUT /v1/segments/{id} to the handler', async () => {
    const noId = await fetch(`${server.url}/v1/segments`, { method: 'PUT', headers: headers() });
    expect(noId.status).toBe(404);
    const extra = await fetch(`${server.url}/v1/segments/phone1-0007/extra`, { method: 'PUT', headers: headers() });
    expect(extra.status).toBe(404);
    const post = await fetch(`${server.url}/v1/segments/phone1-0007`, { method: 'POST', headers: headers() });
    expect(post.status).toBe(404);
    expect(db.listSegmentsByState('received')).toEqual([]);
  });
});

describe('POST /v1/segments (compatibility alias, removed in v0.1.2)', () => {
  /** The alias reads the id from X-Xpin-Segment-Id; everything else is the PUT contract. */
  function post(h: Headers = headers()): Promise<Response> {
    return fetch(`${server.url}/v1/segments`, {
      method: 'POST',
      headers: { ...h, 'x-xpin-segment-id': 'phone1-0007' },
      body: makeWav({ seconds: 1 }),
    });
  }

  it('runs the same handler with the id from X-Xpin-Segment-Id', async () => {
    const created = await post();
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ segmentId: 'phone1-0007', day: DAY, state: 'received' });

    const repeated = await post();
    expect(repeated.status).toBe(204);
    expect(handedToPipeline.map((record) => record.id)).toEqual(['phone1-0007', 'phone1-0007']);
  });

  it('answers 400 without a usable X-Xpin-Segment-Id, and under the same header rules as PUT', async () => {
    const missing = await fetch(`${server.url}/v1/segments`, { method: 'POST', headers: headers(), body: makeWav({ seconds: 1 }) });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: 'invalid_segment_id' });

    const noFormat = await post(headers({ 'x-xpin-format': '' }));
    expect(noFormat.status).toBe(400);
    expect(await noFormat.json()).toMatchObject({ error: 'invalid_header', header: 'X-Xpin-Format' });
    expect(db.listSegmentsByState('received')).toEqual([]);
  });
});
