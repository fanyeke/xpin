import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { XpinDb } from './db.ts';
import { storeSegment, type IngestDeps, type Transcode } from './ingest.ts';
import type { Logger } from './log.ts';
import { buildDayTimeline } from './timeline/day-timeline.ts';
import { renderTimelinePage } from './web/timeline-page.ts';
import type { SegmentFormat, SegmentRecord, SegmentTrigger } from './types.ts';

export type ServerDeps = {
  dataDir: string;
  db: XpinDb;
  log: Logger;
  transcode: Transcode;
  now?: () => Date;
  /** Called after an upload lands so the caller can wake the transcription queue. */
  onSegmentStored?: (record: SegmentRecord) => void;
};

export type StartOptions = { host?: string; port?: number };

export type HttpServer = {
  url: string;
  port: number;
  close(): Promise<void>;
};

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Segment ids end up in file paths, so the shape is checked instead of repaired. */
const SEGMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

const CONTENT_TYPES = new Map<string, SegmentFormat>([
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['audio/webm', 'opus-webm'],
  ['audio/ogg', 'other'],
  ['audio/opus', 'other'],
  ['audio/mp4', 'm4a'],
  ['audio/m4a', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/mpeg', 'mp3'],
  ['audio/flac', 'flac'],
]);

const EXTENSIONS = new Map<SegmentFormat, string>([
  ['wav', 'wav'],
  ['opus-webm', 'webm'],
  ['m4a', 'm4a'],
  ['mp3', 'mp3'],
  ['flac', 'flac'],
  ['other', 'bin'],
]);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

type Range = 'invalid' | { start: number; end: number } | null;

/** Single byte range only; anything else falls back to a full body, as RFC 9110 allows. */
export function parseRange(header: string | null | undefined, size: number): Range {
  if (header === null || header === undefined || header === '') return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return 'invalid';

  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}

async function readUpload(req: IncomingMessage, dest: string): Promise<void> {
  let received = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (received > MAX_UPLOAD_BYTES) {
        callback(new HttpError(413, 'upload_too_large'));
        return;
      }
      callback(null, chunk);
    },
  });
  await pipeline(req, limiter, createWriteStream(dest));
}

export async function startServer(deps: ServerDeps, options: StartOptions = {}): Promise<HttpServer> {
  const ingestDeps: IngestDeps = {
    dataDir: deps.dataDir,
    db: deps.db,
    transcode: deps.transcode,
    log: deps.log,
  };

  const handleAudio = (req: IncomingMessage, res: ServerResponse, segmentId: string): void => {
    const segment = deps.db.getSegment(segmentId);
    if (segment === undefined) {
      sendJson(res, 404, { error: 'unknown_segment' });
      return;
    }
    const file = join(deps.dataDir, segment.path);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      // The index points at a file we cannot read: report it, never pretend the audio is empty.
      deps.log.error('audio.missing', { segmentId, path: segment.path });
      sendJson(res, 404, { error: 'audio_missing' });
      return;
    }

    const range = parseRange(req.headers.range, size);
    const headers: Record<string, string> = {
      'content-type': 'audio/wav',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    };

    if (range === 'invalid') {
      res.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });
      res.end();
      return;
    }

    if (range === null) {
      res.writeHead(200, { ...headers, 'content-length': size });
      if (req.method === 'HEAD') res.end();
      else pipeline(createReadStream(file), res).catch(() => res.destroy());
      return;
    }

    res.writeHead(206, {
      ...headers,
      'content-length': range.end - range.start + 1,
      'content-range': `bytes ${range.start}-${range.end}/${size}`,
    });
    if (req.method === 'HEAD') res.end();
    else pipeline(createReadStream(file, { start: range.start, end: range.end }), res).catch(() => res.destroy());
  };

  const handleUpload = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const header = (name: string): string | undefined => {
      const value = req.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };

    const segmentId = header('x-xpin-segment-id');
    const startedAtRaw = header('x-xpin-started-at');
    if (segmentId === undefined || !SEGMENT_ID_PATTERN.test(segmentId)) {
      sendJson(res, 400, { error: 'invalid_segment_id', detail: 'X-Xpin-Segment-Id must match [A-Za-z0-9._-]{1,64}' });
      return;
    }
    if (startedAtRaw === undefined || Number.isNaN(Date.parse(startedAtRaw))) {
      sendJson(res, 400, { error: 'invalid_started_at', detail: 'X-Xpin-Started-At must be an ISO 8601 timestamp' });
      return;
    }
    if (deps.db.getSegment(segmentId) !== undefined) {
      // The phone treats 409 as success: the segment is already safe on this machine (docs/04 §4.2).
      sendJson(res, 409, { error: 'already_received', segmentId });
      return;
    }

    const contentType = (header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const format = CONTENT_TYPES.get(contentType) ?? 'other';
    const tmpPath = join(deps.dataDir, 'tmp', `upload-${segmentId}-${Date.now()}.${EXTENSIONS.get(format)}`);
    mkdirSync(join(deps.dataDir, 'tmp'), { recursive: true });

    try {
      await readUpload(req, tmpPath);
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      throw error;
    }

    try {
      const prevGapRaw = header('x-xpin-prev-gap-ms');
      const record = await storeSegment(ingestDeps, {
        segmentId,
        srcFile: tmpPath,
        startedAt: new Date(startedAtRaw),
        format,
        sourceName: header('x-xpin-source-name') ?? `${segmentId}.${EXTENSIONS.get(format)}`,
        trigger: (header('x-xpin-trigger') as SegmentTrigger | undefined) ?? 'continuous',
        deviceId: header('x-xpin-device-id') ?? 'unknown',
        ...(header('x-xpin-interruption-before') !== undefined
          ? {
              interruptionBefore: header('x-xpin-interruption-before') as SegmentRecord['interruptionBefore'],
            }
          : {}),
        ...(prevGapRaw !== undefined && /^[0-9]+$/.test(prevGapRaw) ? { prevGapMs: Number(prevGapRaw) } : {}),
      });
      if (record === undefined) {
        sendJson(res, 409, { error: 'already_received', segmentId });
        return;
      }
      deps.onSegmentStored?.(record);
      sendJson(res, 201, { segmentId: record.id, day: record.day, state: record.state });
    } finally {
      rmSync(tmpPath, { force: true });
    }
  };

  const inboxPath = join(deps.dataDir, 'inbox');

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://xpin.local');
    const parts = url.pathname.split('/').filter((part) => part !== '');
    const method = req.method ?? 'GET';

    if ((method === 'GET' || method === 'HEAD') && parts.length === 0) {
      const days = deps.db.listDays();
      const requested = url.searchParams.get('day') ?? undefined;
      const day = requested !== undefined && DAY_PATTERN.test(requested) ? requested : days[0]?.day;
      const segments = day === undefined ? [] : deps.db.listDaySegments(day);
      const timeline =
        day === undefined || segments.length === 0
          ? undefined
          : buildDayTimeline({ day, segments, utterances: deps.db.listDayUtterances(day) });
      const html = renderTimelinePage({ days, timeline, inboxPath });
      const payload = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': payload.length,
        'cache-control': 'no-store',
      });
      if (method === 'HEAD') res.end();
      else res.end(payload);
      return;
    }

    if (method === 'GET' && parts[0] === 'v1' && parts[1] === 'days' && parts.length === 2) {
      sendJson(res, 200, { days: deps.db.listDays() });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'days' && parts[3] === 'timeline' && parts.length === 4) {
      const day = decodeURIComponent(parts[2]!);
      if (!DAY_PATTERN.test(day)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const segments = deps.db.listDaySegments(day);
      if (segments.length === 0) {
        sendJson(res, 404, { error: 'unknown_day', day });
        return;
      }
      sendJson(
        res,
        200,
        buildDayTimeline({ day, segments, utterances: deps.db.listDayUtterances(day) }),
      );
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'audio' && parts.length === 3) {
      handleAudio(req, res, decodeURIComponent(parts[2]!));
      return;
    }

    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'segments' && parts.length === 2) {
      await handleUpload(req, res);
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  };

  const server = createServer((req, res) => {
    handler(req, res).catch((error: unknown) => {
      deps.log.error('http.failed', {
        method: req.method,
        url: req.url,
        reason: error instanceof Error ? error.message : String(error),
      });
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
      else res.destroy();
    });
  });

  const port = options.port ?? 0;
  const host = options.host ?? '127.0.0.1';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address !== null ? address.port : port;
  const url = `http://${host}:${boundPort}`;

  return {
    url,
    port: boundPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
