import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { AsrProvider } from './asr/provider.ts';
import { LEFT_PROVIDER, RIGHT_PROVIDER, samplePairs, tallyJudgements } from './asr/quality.ts';
import { adoptCanonicalWav } from './audio.ts';
import type { XpinDb } from './db.ts';
import { deleteDay, type DayDeleteDeps } from './day-delete.ts';
import { isLoopback } from './host.ts';
import { failingChecks, hasReportedGap, HealthBodyError, parseHealthEvent, type HealthEvent } from './health.ts';
import { segmentFile, storeSegment, type IngestDeps, type Transcode } from './ingest.ts';
import { localDay, type Logger } from './log.ts';
import type { PairingService } from './pairing.ts';
import { buildDayTimeline } from './timeline/day-timeline.ts';
import type { Judgement, SegmentRecord, TranscriptLine } from './types.ts';
import { parseUploadHeaders, UploadError, type UploadMeta } from './upload.ts';
import { dayAudioBytes } from './storage.ts';
import { serverVersion } from './version.ts';
import { renderAdminPage } from './web/admin-page.ts';
import type { RetentionService } from './retention.ts';
import { renderAsrPage } from './web/asr-page.ts';
import { renderPairPage } from './web/pair-page.ts';
import { renderTimelinePage } from './web/timeline-page.ts';

export type ServerDeps = {
  dataDir: string;
  db: XpinDb;
  log: Logger;
  transcode: Transcode;
  /** Token plus the one pairing code currently on screen (docs/04 §5.2, §5.6). */
  pairing: PairingService;
  auth: ServerAuth;
  /**
   * The two providers the quality dashboard compares (docs/04 §6.7). Absent in servers that carry
   * no comparison: the dashboard still renders stored lines, only POST /admin/asr/compare is closed.
   */
  quality?: { left: AsrProvider; right: AsrProvider };
  /**
   * Retention policy (docs/04 §9.3). Absent in servers that were not given one: the admin page then
   * shows no retention controls and the retention endpoints answer 503.
   */
  retention?: RetentionService;
  now?: () => Date;
  /** Called after an upload lands so the caller can wake the transcription queue. */
  onSegmentStored?: (record: SegmentRecord) => void;
};

export type ServerAuth = {
  token: string;
  /** XPIN_SKIP_AUTH=1 — the local test and CI escape hatch, never the default. */
  skip: boolean;
  /** Bound to anything but loopback: then even the pages and reads need the token (docs/04 §8.5). */
  lan: boolean;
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

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Re-exported so existing callers (and tests) keep importing it from the server module. */
export { isLoopback };

/**
 * A write coming from another site. Any page open in the owner's browser can post to
 * 127.0.0.1, so the loopback-only server would delete days for a stranger's page without this.
 * Browsers label such requests with `Sec-Fetch-Site: cross-site` or an `Origin` whose host differs
 * from the `Host` header; curl and the phone send neither, so they are unaffected. Anything that
 * cannot be read (a missing Host, an unparseable Origin such as `null`) is refused, never waved
 * through (docs/dev/server.md).
 */
export function isCrossSiteRequest(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && site.trim().toLowerCase() === 'cross-site') return true;

  const origin = req.headers.origin;
  if (typeof origin !== 'string') return false;

  const host = req.headers.host;
  if (host === undefined || host.trim() === '') return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return true;
  }
  return originHost.toLowerCase() !== host.trim().toLowerCase();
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

function sendHtml(res: ServerResponse, method: string, html: string): void {
  const payload = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
  });
  if (method === 'HEAD') res.end();
  else res.end(payload);
}

/** Reads a small request body as text; anything larger is a client error. */
async function readBodyText(req: IncomingMessage, limitBytes = 8_192): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limitBytes) throw new HttpError(413, 'request_too_large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads a small JSON body; anything larger or unparseable is a client error, never a silent {} */
async function readJsonBody(req: IncomingMessage, limitBytes = 8_192): Promise<unknown> {
  const text = await readBodyText(req, limitBytes);
  if (text.trim() === '') throw new HttpError(400, 'invalid_body');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

const JUDGEMENTS: readonly Judgement[] = ['left', 'right', 'both-wrong'];

/**
 * Which requests must carry `Authorization: Bearer <token>` (docs/04 §4.2, §8.5). The phone's own
 * endpoints always do; pages and reads stay open on a loopback-only server so the local
 * "drop a file into data/inbox" workflow needs no token, and close as soon as the LAN can reach us.
 * The pairing endpoints exist to hand out a token, so they are always open.
 */
export function needsToken(method: string, parts: string[], auth: ServerAuth): boolean {
  if (auth.skip) return false;
  const section = `${parts[0] ?? ''}/${parts[1] ?? ''}`;
  if (method === 'PUT' && section === 'v1/segments') return true;
  if (method === 'POST' && section === 'v1/segments') return true;
  if (section === 'v1/status') return true;
  // The phone's health report is a phone endpoint: it always carries the token, like /v1/status.
  if (method === 'POST' && section === 'v1/health') return true;
  if (section === 'v1/inbox') return true;
  if (method === 'DELETE' && section === 'v1/days') return true;
  if (section === 'v1/pair' || parts[0] === 'pair') return false;
  return auth.lan;
}

/** Timing-safe comparison of the presented bearer token with the one in data/config.json. */
function presentedTokenMatches(header: string | undefined, expected: string): boolean {
  if (header === undefined) return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (match === null) return false;
  const presented = match[1]!.trim();
  const left = Buffer.from(presented, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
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

/** Decodes one path segment; a malformed escape is an id that cannot be valid, not a server error. */
function decodePart(part: string): string | undefined {
  try {
    return decodeURIComponent(part);
  } catch {
    return undefined;
  }
}

/** Streams the request body to `dest`, refusing more than MAX_UPLOAD_BYTES. Returns the bytes written. */
async function readUpload(req: IncomingMessage, dest: string): Promise<number> {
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
  return received;
}

export async function startServer(deps: ServerDeps, options: StartOptions = {}): Promise<HttpServer> {
  const ingestDeps: IngestDeps = {
    dataDir: deps.dataDir,
    db: deps.db,
    transcode: deps.transcode,
    log: deps.log,
  };

  const deleteDeps: DayDeleteDeps = {
    dataDir: deps.dataDir,
    db: deps.db,
    log: deps.log,
    ...(deps.now === undefined ? {} : { now: deps.now }),
  };

  /** A page form body; an oversized body is a client error and the caller stops handling the request. */
  const readForm = async (req: IncomingMessage, res: ServerResponse): Promise<URLSearchParams | undefined> => {
    try {
      return new URLSearchParams(await readBodyText(req));
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      sendJson(res, error.status, { error: error.message });
      return undefined;
    }
  };

  const handleAudio = (req: IncomingMessage, res: ServerResponse, segmentId: string): void => {
    const segment = deps.db.getSegment(segmentId);
    if (segment === undefined) {
      sendJson(res, 404, { error: 'unknown_segment' });
      return;
    }
    // Retention deleted the original audio on purpose: gone for good, not missing by accident (docs/04 §9.3).
    if (segment.state === 'purged') {
      sendJson(res, 410, { error: 'audio_purged' });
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

  /**
   * PUT /v1/segments/{id} (docs/04 §4, §5.1), also behind the POST /v1/segments alias. The id is the
   * idempotency key: the first upload is 201, a repeat replaces the file and the row and is 204.
   * `idSource` names where the id came from, for the 400 detail.
   */
  const handleUpload = async (
    req: IncomingMessage,
    res: ServerResponse,
    segmentId: string | undefined,
    idSource: string,
  ): Promise<void> => {
    if (segmentId === undefined || !SEGMENT_ID_PATTERN.test(segmentId)) {
      sendJson(res, 400, { error: 'invalid_segment_id', detail: `${idSource} must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}` });
      return;
    }
    let meta: UploadMeta;
    try {
      meta = parseUploadHeaders(req.headers);
    } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      sendJson(res, error.status, { error: error.code, header: error.header, detail: error.detail });
      return;
    }

    const { day, relPath } = segmentFile(meta.startedAt, segmentId);
    // The body lands as a .tmp next to its destination, so the final rename stays on one filesystem
    // whatever the upload turns out to need (docs/04 §5.1 atomic rename). The name carries a
    // per-request uuid: two PUTs for one id must never stream into the same file, or the second
    // request writes into the renamed audio while the first one adopts it (H4).
    const tmpPath = join(deps.dataDir, `${relPath}.${randomUUID()}.tmp`);
    mkdirSync(dirname(tmpPath), { recursive: true });

    try {
      let bytes: number;
      try {
        bytes = await readUpload(req, tmpPath);
      } catch (error) {
        if (error instanceof HttpError) {
          sendJson(res, error.status, { error: error.message });
          return;
        }
        throw error;
      }

      // A body that already is 16 kHz mono is moved into place; everything else goes through ffmpeg,
      // then the row joins the same transcription queue as a dropped file.
      const transcode: Transcode = async (input) => adoptCanonicalWav(input) ?? deps.transcode(input);
      const stored = await storeSegment({ ...ingestDeps, transcode }, {
        segmentId,
        srcFile: tmpPath,
        startedAt: meta.startedAt,
        format: meta.format,
        sourceName: `${segmentId}.wav`,
        trigger: meta.trigger,
        deviceId: meta.deviceId,
        replace: true,
        ...(meta.interruptionBefore === undefined ? {} : { interruptionBefore: meta.interruptionBefore }),
        ...(meta.prevGapMs === undefined ? {} : { prevGapMs: meta.prevGapMs }),
      });

      if (stored.status === 'day_deleted') {
        // The owner deleted this day while the body was arriving: a segment recorded before that
        // delete is not new data, and the phone is told "success" so it stops re-sending it.
        deps.log.info('upload.dropped_deleted_day', {
          segmentId,
          day: stored.day,
          startedAt: meta.startedAt.toISOString(),
          deletedAt: stored.deletedAt,
        });
        res.writeHead(204);
        res.end();
        return;
      }
      if (stored.status === 'already_indexed') throw new Error(`storeSegment refused to replace ${segmentId}`);
      const record = stored.record;

      deps.onSegmentStored?.(record);
      deps.log.info('upload.accepted', {
        segmentId,
        day,
        bytes,
        contentType: meta.contentType,
        auth: meta.auth,
        sampleRate: meta.sampleRate,
        ...(meta.durationMs === undefined ? {} : { reportedDurationMs: meta.durationMs }),
        replaced: stored.replaced,
      });
      if (stored.replaced) {
        res.writeHead(204);
        res.end();
        return;
      }
      sendJson(res, 201, { segmentId: record.id, day: record.day, state: record.state });
    } finally {
      rmSync(tmpPath, { force: true });
    }
  };

  const inboxPath = join(deps.dataDir, 'inbox');
  /** Filled in once the listener is up, so the pairing page can print the address it answers on. */
  let boundUrl = '';
  let loopbackOnly = true;

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://xpin.local');
    const parts = url.pathname.split('/').filter((part) => part !== '');
    const method = req.method ?? 'GET';

    // Nothing but a read is allowed to change state on a request a foreign page started. This runs
    // before the token check: a cross-site request is refused whether or not it carries a token.
    if (method !== 'GET' && method !== 'HEAD' && isCrossSiteRequest(req)) {
      sendJson(res, 403, { error: 'cross_site_refused' });
      return;
    }

    if (needsToken(method, parts, deps.auth) && !presentedTokenMatches(req.headers.authorization, deps.auth.token)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts.length === 0) {
      const days = deps.db.listDays();
      const requested = url.searchParams.get('day') ?? undefined;
      const day = requested !== undefined && DAY_PATTERN.test(requested) ? requested : days[0]?.day;
      const segments = day === undefined ? [] : deps.db.listDaySegments(day);
      const timeline =
        day === undefined || segments.length === 0
          ? undefined
          : buildDayTimeline({
              day,
              segments,
              utterances: deps.db.listDayUtterances(day),
              gaps: deps.db.listDayGaps(day),
            });
      const html = renderTimelinePage({ days, timeline, inboxPath });
      sendHtml(res, method, html);
      return;
    }

    if (method === 'GET' && parts[0] === 'v1' && parts[1] === 'days' && parts.length === 2) {
      sendJson(res, 200, { days: deps.db.listDays() });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'days' && parts[3] === 'timeline' && parts.length === 4) {
      const day = decodePart(parts[2]!);
      if (day === undefined || !DAY_PATTERN.test(day)) {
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
        buildDayTimeline({ day, segments, utterances: deps.db.listDayUtterances(day), gaps: deps.db.listDayGaps(day) }),
      );
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'audio' && parts.length === 3) {
      // A malformed escape is an id that cannot name a segment, not a server error (H9).
      const segmentId = decodePart(parts[2]!);
      if (segmentId === undefined) {
        sendJson(res, 400, { error: 'invalid_segment_id' });
        return;
      }
      handleAudio(req, res, segmentId);
      return;
    }

    // --- v0.1.8: delete one day (docs/04 §5.5) ---
    if (method === 'DELETE' && parts[0] === 'v1' && parts[1] === 'days' && parts.length === 3) {
      const day = decodePart(parts[2]!);
      if (day === undefined || !DAY_PATTERN.test(day)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      // Deleting is irreversible, so the caller has to say it twice: once with DELETE, once with ?confirm=1.
      if (url.searchParams.get('confirm') !== '1') {
        sendJson(res, 400, { error: 'confirm_required', detail: 'pass ?confirm=1 to delete a day' });
        return;
      }
      const outcome = deleteDay(deleteDeps, day, { source: 'api', force: url.searchParams.get('force') === '1' });
      if (outcome.status === 'not_found') {
        sendJson(res, 404, { error: 'unknown_day', day });
        return;
      }
      if (outcome.status === 'starred') {
        sendJson(res, 409, { error: 'day_starred', day, detail: 'unstar the day or pass ?force=1' });
        return;
      }
      sendJson(res, 200, outcome);
      return;
    }
    // --- end v0.1.8 delete route ---

    // --- v0.1.3: admin (docs/04 §8.5 基础) ---
    if ((method === 'GET' || method === 'HEAD') && parts.length === 1 && parts[0] === 'admin') {
      const days = deps.db.listAdminDays().map((summary) => ({
        ...summary,
        bytes: dayAudioBytes(deps.dataDir, summary.day),
      }));
      const retention =
        deps.retention === undefined
          ? undefined
          : {
              audioDays: deps.retention.policy.audioDays,
              transcriptDays: deps.retention.policy.transcriptDays,
              runAt: deps.retention.policy.runAt,
              preview: deps.retention.preview(),
            };
      sendHtml(
        res,
        method,
        renderAdminPage({
          days,
          healthEvents: deps.db.listHealthEvents(50),
          ...(retention === undefined ? {} : { retention }),
        }),
      );
      return;
    }

    // --- v0.1.8: admin page star toggle and day delete (docs/04 §8.4) ---
    if (method === 'POST' && parts[0] === 'admin' && parts[1] === 'days' && parts.length === 4 && parts[3] === 'star') {
      const day = decodePart(parts[2]!);
      if (day === undefined || !DAY_PATTERN.test(day)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const form = await readForm(req, res);
      if (form === undefined) return;
      if (deps.db.listDaySegments(day).length === 0) {
        sendJson(res, 404, { error: 'unknown_day', day });
        return;
      }
      const starred = form.get('starred') === '1';
      deps.db.setDayStarred(day, starred);
      deps.log.info(starred ? 'day.starred' : 'day.unstarred', { day, source: 'admin' });
      res.writeHead(303, { location: '/admin' });
      res.end();
      return;
    }

    if (method === 'POST' && parts[0] === 'admin' && parts[1] === 'days' && parts.length === 4 && parts[3] === 'delete') {
      const day = decodePart(parts[2]!);
      if (day === undefined || !DAY_PATTERN.test(day)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const form = await readForm(req, res);
      if (form === undefined) return;
      // Second confirmation (docs/04 §8.4): the typed day has to match the row being deleted.
      if ((form.get('confirmDay') ?? '').trim() !== day) {
        sendJson(res, 400, { error: 'confirm_mismatch', day, detail: 'type the day into confirmDay to delete it' });
        return;
      }
      const outcome = deleteDay(deleteDeps, day, { source: 'admin', force: form.get('force') === '1' });
      if (outcome.status === 'not_found') {
        sendJson(res, 404, { error: 'unknown_day', day });
        return;
      }
      if (outcome.status === 'starred') {
        sendJson(res, 409, { error: 'day_starred', day, detail: 'unstar the day first' });
        return;
      }
      res.writeHead(303, { location: '/admin' });
      res.end();
      return;
    }
    // --- end v0.1.8 admin day routes ---

    // --- v0.1.8: retention preview and manual run (docs/04 §9.3) ---
    if (method === 'GET' && parts[0] === 'admin' && parts[1] === 'retention' && parts.length === 3 && parts[2] === 'preview') {
      const retention = deps.retention;
      if (retention === undefined) {
        sendJson(res, 503, { error: 'retention_not_configured' });
        return;
      }
      sendJson(res, 200, retention.preview());
      return;
    }

    if (method === 'POST' && parts[0] === 'admin' && parts[1] === 'retention' && parts.length === 3 && parts[2] === 'run') {
      const retention = deps.retention;
      if (retention === undefined) {
        sendJson(res, 503, { error: 'retention_not_configured' });
        return;
      }
      // Synchronous on purpose: the admin page reloads with the result in hand (docs/04 §9.3).
      sendJson(res, 200, retention.run());
      return;
    }
    // --- end v0.1.8 retention routes ---

    // --- v0.1.3: transcription quality dashboard (docs/04 §6.7) ---
    if ((method === 'GET' || method === 'HEAD') && parts.length === 2 && parts[0] === 'admin' && parts[1] === 'asr') {
      const requested = url.searchParams.get('day');
      const days = deps.db.listDays().map((summary) => summary.day);
      const day = requested !== null && DAY_PATTERN.test(requested) ? requested : days[0];
      const judgements = day === undefined ? [] : deps.db.listDayJudgements(day);
      const pairs =
        day === undefined
          ? []
          : samplePairs({
              left: deps.db.listDayTranscriptLines(day, LEFT_PROVIDER),
              right: deps.db.listDayTranscriptLines(day, RIGHT_PROVIDER),
              judgements: new Map(judgements.map((row) => [`${row.segmentId}|${row.offsetMs}`, row.judgement])),
            });
      sendHtml(
        res,
        method,
        renderAsrPage({
          day,
          days,
          pairs,
          tally: tallyJudgements(judgements),
          leftProvider: LEFT_PROVIDER,
          rightProvider: RIGHT_PROVIDER,
        }),
      );
      return;
    }

    if (method === 'POST' && parts.length === 3 && parts[0] === 'admin' && parts[1] === 'asr' && parts[2] === 'judge') {
      const form = await readForm(req, res);
      if (form === undefined) return;
      const day = form.get('day') ?? '';
      const segmentId = form.get('segmentId') ?? '';
      const offsetMs = Number(form.get('offsetMs') ?? '');
      const judgement = JUDGEMENTS.find((value) => value === form.get('judgement'));
      if (!DAY_PATTERN.test(day) || segmentId === '' || !Number.isSafeInteger(offsetMs) || offsetMs < 0 || judgement === undefined) {
        sendJson(res, 400, { error: 'invalid_judgement', detail: 'day, segmentId, offsetMs and left|right|both-wrong are required' });
        return;
      }
      deps.db.saveJudgement({
        day,
        segmentId,
        offsetMs,
        leftProvider: LEFT_PROVIDER,
        rightProvider: RIGHT_PROVIDER,
        judgement,
        judgedAt: (deps.now ?? ((): Date => new Date()))().toISOString(),
      });
      deps.log.info('asr.judged', { day, segmentId, offsetMs, judgement });
      // Post/redirect/get, so a reload of the page does not re-submit the verdict.
      res.writeHead(303, { location: `/admin/asr?day=${encodeURIComponent(day)}` });
      res.end();
      return;
    }

    if (method === 'POST' && parts.length === 3 && parts[0] === 'admin' && parts[1] === 'asr' && parts[2] === 'compare') {
      const requested = url.searchParams.get('day');
      if (requested === null || !DAY_PATTERN.test(requested)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const quality = deps.quality;
      if (quality === undefined) {
        sendJson(res, 503, { error: 'quality_not_configured' });
        return;
      }
      for (const segment of deps.db.listDaySegments(requested)) {
        for (const provider of [quality.left, quality.right]) {
          const already = deps.db.listDayTranscriptLines(requested, provider.id).some((line) => line.segmentId === segment.id);
          if (already) continue;
          try {
            const utterances = await provider.transcribe(join(deps.dataDir, segment.path), {
              segmentId: segment.id,
              startedAt: segment.startedAt,
            });
            const lines: TranscriptLine[] = utterances.map((utterance) => ({
              offsetMs: utterance.offsetMs,
              endOffsetMs: utterance.offsetMs + (Date.parse(utterance.end) - Date.parse(utterance.start)),
              text: utterance.text,
            }));
            deps.db.saveTranscriptLines({ segmentId: segment.id, day: requested, provider: provider.id, lines });
          } catch (error) {
            deps.log.warn('asr.compare_failed', {
              segmentId: segment.id,
              provider: provider.id,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
      res.writeHead(303, { location: `/admin/asr?day=${encodeURIComponent(requested)}` });
      res.end();
      return;
    }
    // --- end v0.1.3 quality routes ---

    // --- v0.1.3: pairing, status (docs/04 §5.2, §5.5, §5.6) ---
    if ((method === 'GET' || method === 'HEAD') && parts.length === 1 && parts[0] === 'pair') {
      sendHtml(res, method, renderPairPage({ code: deps.pairing.code(), url: boundUrl, loopbackOnly }));
      return;
    }

    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'pair' && parts.length === 2) {
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        sendJson(res, error.status, { error: error.message });
        return;
      }
      const code = (body as { code?: unknown } | null)?.code;
      if (typeof code !== 'string') {
        sendJson(res, 400, { error: 'invalid_body' });
        return;
      }
      const token = deps.pairing.redeem(code);
      if (token === undefined) {
        // The code itself is never logged: a rejected guess must not leak a valid one.
        deps.log.warn('pair.rejected', { reason: 'invalid_pairing_code' });
        sendJson(res, 401, { error: 'invalid_pairing_code' });
        return;
      }
      deps.log.info('pair.accepted', {});
      sendJson(res, 200, { token, serverVersion: serverVersion() });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'status' && parts.length === 2) {
      const requested = url.searchParams.get('day');
      if (requested === null || !DAY_PATTERN.test(requested)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const segments = deps.db.listDaySegments(requested);
      // `received` counts every segment the server holds for the day, not just the untranscribed
      // ones: the phone uses it to check that its uploads arrived (docs/04 §5.5). `deletedAt` tells
      // the reconciler the owner deleted this day, so it stops re-uploading it (docs/dev/retention.md).
      sendJson(res, 200, {
        day: requested,
        received: segments.length,
        transcribed: segments.filter((segment) => segment.state === 'transcribed').length,
        segmentIds: segments.map((segment) => segment.id),
        deletedAt: deps.db.getDeletedDay(requested) ?? null,
      });
      return;
    }

    // --- health events the phone reports (docs/dev/health.md) ---
    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'health' && parts.length === 2) {
      let raw: unknown;
      try {
        raw = await readJsonBody(req, 16_384);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        sendJson(res, error.status, { error: error.message });
        return;
      }
      let event: HealthEvent;
      try {
        event = parseHealthEvent(raw);
      } catch (error) {
        if (!(error instanceof HealthBodyError)) throw error;
        sendJson(res, 400, { error: 'invalid_body', detail: error.detail });
        return;
      }
      const day = localDay(new Date(event.ts));
      deps.db.saveHealthEvent({ ...event, day });
      // A kill or a boot hole explains a stretch of silence: it belongs in the gaps the timeline shows.
      if (hasReportedGap(event)) {
        deps.db.saveGap(localDay(new Date(event.gap.startedAtMs)), {
          start: new Date(event.gap.startedAtMs).toISOString(),
          end: new Date(event.gap.endedAtMs).toISOString(),
          reason: event.gap.reason,
        });
      }
      deps.log.info('health.received', {
        day,
        deviceId: event.deviceId,
        type: event.type,
        ok: event.ok,
        failing: failingChecks(event.checks),
      });
      sendJson(res, 200, { ok: true, stored: 1 });
      return;
    }
    // --- end v0.1.3 routes ---

    if (method === 'PUT' && parts[0] === 'v1' && parts[1] === 'segments' && parts.length === 3) {
      await handleUpload(req, res, decodePart(parts[2]!), 'path segment id');
      return;
    }

    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'segments' && parts.length === 2) {
      // Compatibility alias for the first phone build, removed in v0.1.2 (docs/dev/server.md).
      const id = req.headers['x-xpin-segment-id'];
      await handleUpload(req, res, Array.isArray(id) ? id[0] : id, 'X-Xpin-Segment-Id');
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
  boundUrl = url;
  loopbackOnly = isLoopback(host);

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
