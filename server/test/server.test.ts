import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav, writeStoredWav } from './helpers.ts';

const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(RECORDED_AT);

let dataDir: string;
let db: XpinDb;
let server: HttpServer;

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: 'inbox-talk-1111aaaa',
    day: DAY,
    startedAt: RECORDED_AT.toISOString(),
    durationMs: 1000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'inbox',
    deviceId: 'local',
    sourceName: 'talk.wav',
    state: 'transcribed',
    path: `audio/${DAY}/inbox-talk-1111aaaa.wav`,
    ...over,
  };
}

function utterance(over: Partial<Utterance> = {}): Utterance {
  return {
    id: 'inbox-talk-1111aaaa-u0000',
    day: DAY,
    start: RECORDED_AT.toISOString(),
    end: new Date(RECORDED_AT.getTime() + 1000).toISOString(),
    text: '今天早上8点半起床,',
    segmentId: 'inbox-talk-1111aaaa',
    offsetMs: 60,
    asrProvider: 'whisper.cpp',
    ...over,
  };
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-server-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  const record = segment();
  db.insertSegment(record);
  writeStoredWav(dataDir, record.path);
  db.saveUtterances(record.id, [utterance()]);
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    transcode: async ({ dest }) => {
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, makeWav({ seconds: 2 }));
      return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 64_000, durationMs: 2000 };
    },
    now: () => NOW,
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('HTTP API (docs/04 §4 接口一览)', () => {
  it('lists the days that hold audio', async () => {
    const response = await fetch(`${server.url}/v1/days`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({
      days: [{ day: DAY, segmentCount: 1, utteranceCount: 1, recordedMs: 1000 }],
    });
  });

  it('serves the day timeline JSON the page and the Agent read', async () => {
    const response = await fetch(`${server.url}/v1/days/${DAY}/timeline`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;

    expect(body).toEqual({
      day: DAY,
      segments: [segment()],
      utterances: [utterance()],
      gaps: [],
      stats: { recordedMs: 1000, gapMs: 0, utteranceCount: 1, chars: 10 },
    });
  });

  it('answers 404 for a day without audio and 400 for a malformed day', async () => {
    expect((await fetch(`${server.url}/v1/days/2026-01-01/timeline`)).status).toBe(404);
    expect((await fetch(`${server.url}/v1/days/yesterday/timeline`)).status).toBe(400);
  });

  it('streams the segment audio with byte range support for playback', async () => {
    const url = `${server.url}/v1/audio/inbox-talk-1111aaaa`;
    const full = await fetch(url);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('audio/wav');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    const whole = Buffer.from(await full.arrayBuffer());
    expect(whole.length).toBe(32_044);

    const partial = await fetch(url, { headers: { Range: 'bytes=0-99' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(`bytes 0-99/${whole.length}`);
    expect(partial.headers.get('content-length')).toBe('100');
    const head = Buffer.from(await partial.arrayBuffer());
    expect(head.length).toBe(100);
    expect(head.equals(whole.subarray(0, 100))).toBe(true);

    const openEnded = await fetch(url, { headers: { Range: 'bytes=32000-' } });
    expect(openEnded.status).toBe(206);
    expect(openEnded.headers.get('content-range')).toBe(`bytes 32000-${whole.length - 1}/${whole.length}`);

    const beyond = await fetch(url, { headers: { Range: 'bytes=999999-' } });
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get('content-range')).toBe(`bytes */${whole.length}`);
  });

  it('answers 404 for audio it has no index row for', async () => {
    expect((await fetch(`${server.url}/v1/audio/does-not-exist`)).status).toBe(404);
  });

  it('accepts a phone style upload and indexes it as received', async () => {
    const response = await fetch(`${server.url}/v1/segments`, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        'x-xpin-segment-id': 'phone1-0007',
        'x-xpin-started-at': new Date(2026, 11, 29, 11, 0, 0).toISOString(),
        'x-xpin-device-id': 'pixel-8',
        'x-xpin-trigger': 'vad',
      },
      body: makeWav({ seconds: 1 }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ segmentId: 'phone1-0007', state: 'received' });
    expect(db.getSegment('phone1-0007')).toMatchObject({
      deviceId: 'pixel-8',
      trigger: 'vad',
      state: 'received',
      format: 'wav',
      durationMs: 2000,
      path: `audio/${DAY}/phone1-0007.wav`,
    });

    const again = await fetch(`${server.url}/v1/segments`, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        'x-xpin-segment-id': 'phone1-0007',
        'x-xpin-started-at': new Date(2026, 11, 29, 11, 0, 0).toISOString(),
      },
      body: makeWav({ seconds: 1 }),
    });
    expect(again.status).toBe(409);
  });

  it('rejects an upload without a usable segment id or start time', async () => {
    const noId = await fetch(`${server.url}/v1/segments`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', 'x-xpin-started-at': NOW.toISOString() },
      body: makeWav({ seconds: 1 }),
    });
    expect(noId.status).toBe(400);

    const traversal = await fetch(`${server.url}/v1/segments`, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        'x-xpin-segment-id': '../../etc/passwd',
        'x-xpin-started-at': NOW.toISOString(),
      },
      body: makeWav({ seconds: 1 }),
    });
    expect(traversal.status).toBe(400);

    const badTime = await fetch(`${server.url}/v1/segments`, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        'x-xpin-segment-id': 'phone1-0008',
        'x-xpin-started-at': 'yesterday',
      },
      body: makeWav({ seconds: 1 }),
    });
    expect(badTime.status).toBe(400);
    expect(db.listDaySegments(DAY).map((s) => s.id)).toEqual(['inbox-talk-1111aaaa']);
  });

  it('renders the timeline page at the root with the stored transcript', async () => {
    const response = await fetch(`${server.url}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html; charset=utf-8');
    const html = await response.text();
    expect(html).toContain('今天早上8点半起床,');
    expect(html).toContain('data-segment="inbox-talk-1111aaaa"');
  });

  it('answers 404 with a JSON body for an unknown route', async () => {
    const response = await fetch(`${server.url}/v1/nope`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
  });

  it('serves the stored wav bytes as they are on disk', async () => {
    const onDisk = readFileSync(join(dataDir, `audio/${DAY}/inbox-talk-1111aaaa.wav`));
    const response = await fetch(`${server.url}/v1/audio/inbox-talk-1111aaaa`);
    expect(Buffer.from(await response.arrayBuffer()).equals(onDisk)).toBe(true);
  });
});
