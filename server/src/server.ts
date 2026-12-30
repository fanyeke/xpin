import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join, normalize, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { AlreadyGeneratedError, DayEmptyError, type CardPipeline } from './agent/pipeline.ts';
import type { AsrProvider } from './asr/provider.ts';
import { LEFT_PROVIDER, RIGHT_PROVIDER, samplePairs, tallyJudgements } from './asr/quality.ts';
import { adoptCanonicalWav } from './audio.ts';
import type { XpinDb } from './db.ts';
import { deleteDay, type DayDeleteDeps } from './day-delete.ts';
import { isLoopback } from './host.ts';
import { failingChecks, hasReportedGap, HealthBodyError, parseHealthEvent, type HealthEvent } from './health.ts';
import { segmentFile, storeSegment, type IngestDeps, type Transcode } from './ingest.ts';
import { localDay, type Logger } from './log.ts';
import { refreshPreferences } from './memory/preferences.ts';
import type { MemoryStore } from './memory/store.ts';
import type { PairingService } from './pairing.ts';
import { buildDayTimeline } from './timeline/day-timeline.ts';
import type { CardFeedback, Judgement, RunRecord, SegmentRecord, TranscriptLine } from './types.ts';
import { parseUploadHeaders, UploadError, type UploadMeta } from './upload.ts';
import { dayAudioBytes } from './storage.ts';
import { serverVersion } from './version.ts';
import { renderAdminPage } from './web/admin-page.ts';
import type { RetentionService } from './retention.ts';
import { renderAsrPage } from './web/asr-page.ts';
import { renderInboxPage, type InboxFilter } from './web/inbox-page.ts';
import { renderPairPage } from './web/pair-page.ts';
import { DEFAULT_DESIGN_DIR, designDirFromEnv, loadThemes, pickTheme, selectTheme, themeCookie, themeFromCookieHeader, themeFromQuery, type Theme } from './web/theme.ts';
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
  /** Card pipeline; without it the generate endpoint answers 503 instead of pretending. */
  cards?: CardPipeline;
  /** Memory files; when present, feedback refreshes the 卡片偏好 section after every rating. */
  memory?: MemoryStore;
  /** Where design/themes lives; defaults to the design directory beside this service. */
  designDir?: string;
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
const MAX_JSON_BODY_BYTES = 16 * 1024;
const FEEDBACK_VALUES = new Set<string>(['useful', 'not_useful', 'dont_show_again']);
/** Value of `X-Xpin-Dropped` on the 204 that answers an upload of a deleted day (issue #27 O1). */
const DROPPED_DAY_DELETED = 'day-deleted';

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

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...headers,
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
  if (method === 'DELETE' && section === 'v1/days') return true;
  // /v1/inbox follows the default rule: the inbox page fetches it from the browser without a
  // token, so loopback stays open and the LAN still requires it.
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

/** Reads a small JSON body (feedback); anything unreadable is a 400, never a silent default. */
async function readJsonBody(req: IncomingMessage, maxBytes: number = MAX_JSON_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > maxBytes) throw new HttpError(413, 'body_too_large');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'invalid_body');
  }
}

/**
 * Where a theme switch sends the browser back to. Only a plain path on this host is a destination:
 * `//host` is protocol-relative, `\` is read as `/` by some browsers, and a control character is
 * worse because the URL parser drops it — `/<tab>/evil.example` lands on `//evil.example`. Anything
 * else goes to the root instead of being repaired.
 */
function redirectTarget(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '/';
  if (/[\x00-\x1f\x7f]/.test(value)) return '/';
  if (!/^\/(?!\/)[^\s\\]*$/.test(value)) return '/';
  return value;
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
  const clock = deps.now ?? ((): Date => new Date());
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
        // delete is not new data, and the phone is told "success" so it stops re-sending it. The
        // 204 carries `X-Xpin-Dropped` because a plain 204 is also the idempotent re-upload: the
        // phone has to tell "delivered" from "the user threw this day away" (issue #27 O1).
        deps.log.info('upload.dropped_deleted_day', {
          segmentId,
          day: stored.day,
          startedAt: meta.startedAt.toISOString(),
          deletedAt: stored.deletedAt,
        });
        res.writeHead(204, { 'x-xpin-dropped': DROPPED_DAY_DELETED });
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
  const designDir = deps.designDir ?? designDirFromEnv() ?? DEFAULT_DESIGN_DIR;
  /**
   * The packs are read once at startup, not per request. A manifest that cannot be trusted falls
   * back to the built-in default pack and is reported here, so a broken pack is visible in the log.
   */
  const manifest = loadThemes(designDir, (reason) => {
    deps.log.error('themes.manifest_failed', { designDir, reason });
  });
  /** Days with a generate in flight (docs/04 §7.8): a second request waits for the first instead of racing it. */
  const generating = new Set<string>();

  /** GET /themes/<path> — the design packs are static assets the inbox page loads cover art from. */
  const handleThemeAsset = (req: IncomingMessage, res: ServerResponse, relPath: string): void => {
    const root = join(designDir, 'themes');
    const target = normalize(join(root, relPath));
    // Only files under design/themes; a `..` segment or an absolute path is a probe, not a request.
    if (!target.startsWith(`${root}${sep}`)) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    let size: number;
    try {
      size = statSync(target).size;
    } catch {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const contentType =
      target.endsWith('.webp')
        ? 'image/webp'
        : target.endsWith('.png')
          ? 'image/png'
          : target.endsWith('.json')
            ? 'application/json; charset=utf-8'
            : 'application/octet-stream';
    // Cover art is big and changes rarely; a manifest is small and may gain a pack between loads.
    const cacheControl = contentType.startsWith('application/json')
      ? 'public, max-age=60, must-revalidate'
      : 'public, max-age=3600';
    res.writeHead(200, { 'content-type': contentType, 'content-length': size, 'cache-control': cacheControl });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    pipeline(createReadStream(target), res).catch(() => res.destroy());
  };

  /** The pack a request asks for: cookie first, then `?theme=`, then the manifest default. */
  const themeFor = (req: IncomingMessage, url: URL): Theme =>
    selectTheme(manifest, { cookie: themeFromCookieHeader(req.headers.cookie), query: themeFromQuery(url) });

  /** Runs queued by the async endpoint; `close()` waits for them so nothing writes to a closed db. */
  const pendingRuns = new Set<Promise<void>>();

  const refreshMemoryPreferences = (): void => {
    if (deps.memory === undefined) return;
    try {
      refreshPreferences({ db: deps.db, memory: deps.memory, today: localDay(clock()), log: deps.log });
    } catch (error) {
      // The rating itself is stored; a memory file we could not write is reported, not hidden.
      deps.log.error('preferences.refresh_failed', { reason: error instanceof Error ? error.message : String(error) });
    }
  };

  const runResponse = (run: RunRecord): RunRecord & { durationMs: number } => {
    const end = run.finished === null ? clock().getTime() : Date.parse(run.finished);
    return { ...run, durationMs: Math.max(0, end - Date.parse(run.started)) };
  };

  /**
   * POST /v1/inbox/{day}/generate (docs/04 §4, §7.8). Default answers 202 with the queued run and
   * works in the background; `?sync=1` keeps the old synchronous call so tests need no polling.
   */
  const handleGenerate = async (
    req: IncomingMessage,
    res: ServerResponse,
    day: string,
    force: boolean,
    sync: boolean,
  ): Promise<void> => {
    if (!DAY_PATTERN.test(day)) {
      sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
      return;
    }
    if (deps.cards === undefined) {
      sendJson(res, 503, { error: 'agent_not_configured' });
      return;
    }
    if (generating.has(day)) {
      sendJson(res, 409, { error: 'generating', day });
      return;
    }

    if (!sync) {
      // Refuse what can be refused before queueing, so the caller reads it from the status code.
      if (!force && deps.db.listDayCards(day).length > 0) {
        sendJson(res, 409, { error: 'already_generated', day });
        return;
      }
      if (deps.db.listDayUtterances(day).length === 0) {
        sendJson(res, 404, { error: 'unknown_day', day });
        return;
      }

      const runId = deps.db.insertRun({ day, started: clock().toISOString(), status: 'queued', stage: 'queued' });
      generating.add(day);
      sendJson(res, 202, { runId, day, status: 'queued' });
      // The work starts on the next tick so the 202 is already on its way out.
      setImmediate(() => {
        const cards = deps.cards!;
        const task = (async (): Promise<void> => {
          try {
            const result = await cards.generate(day, { force, runId });
            deps.log.info('inbox.generated', { day, cards: result.cards.length, runId, force, async: true });
          } catch (error) {
            deps.log.error('inbox.generate_failed', {
              day,
              runId,
              reason: error instanceof Error ? error.message : String(error),
            });
          } finally {
            generating.delete(day);
          }
        })();
        pendingRuns.add(task);
        void task.finally(() => pendingRuns.delete(task));
      });
      return;
    }

    generating.add(day);
    try {
      const result = await deps.cards.generate(day, { force });
      deps.log.info('inbox.generated', { day, cards: result.cards.length, runId: result.run.id, force });
      sendJson(res, 200, {
        day,
        cards: result.cards,
        run: result.run,
        events: result.events.length,
        dropped: result.dropped,
        degraded: result.degraded,
        suppressed: result.suppressed,
        memoryPatches: result.memoryPatches,
      });
    } catch (error) {
      if (error instanceof AlreadyGeneratedError) {
        sendJson(res, 409, { error: 'already_generated', day });
        return;
      }
      if (error instanceof DayEmptyError) {
        sendJson(res, 404, { error: 'unknown_day', day });
        return;
      }
      const detail = error instanceof Error ? error.message : String(error);
      deps.log.error('inbox.generate_failed', { day, reason: detail });
      sendJson(res, 502, { error: 'agent_failed', detail });
    } finally {
      generating.delete(day);
    }
  };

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
      const html = renderTimelinePage({
        days,
        timeline,
        inboxPath,
        theme: themeFor(req, url),
        themes: manifest.themes,
      });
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

    // GET /v1/themes — the same manifest the web pages read, for the phone to switch packs with.
    if (method === 'GET' && parts[0] === 'v1' && parts[1] === 'themes' && parts.length === 2) {
      sendJson(res, 200, manifest);
      return;
    }

    // POST /v1/theme {id} — remember a pack in the xpin_theme cookie and answer with the pack.
    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'theme' && parts.length === 2) {
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        if (error instanceof HttpError) {
          sendJson(res, error.status, { error: error.message });
          return;
        }
        throw error;
      }
      const requested = (body as { id?: unknown } | null)?.id;
      if (typeof requested !== 'string' || requested === '') {
        sendJson(res, 400, { error: 'invalid_theme', detail: 'body must be { id: "<theme id>" }' });
        return;
      }
      const theme = pickTheme(manifest, requested);
      deps.log.info('theme.selected', { requested, theme: theme.id });
      sendJson(res, 200, { theme }, { 'set-cookie': themeCookie(theme.id) });
      return;
    }

    // GET /theme/<id>?next=<path> — the switcher's link: set the cookie, then go back where we were.
    if (method === 'GET' && parts[0] === 'theme' && parts.length === 2) {
      const requested = decodePart(parts[1]!) ?? '';
      const theme = pickTheme(manifest, requested);
      deps.log.info('theme.selected', { requested, theme: theme.id });
      res.writeHead(303, {
        location: redirectTarget(url.searchParams.get('next')),
        'set-cookie': themeCookie(theme.id),
        'cache-control': 'no-store',
      });
      res.end();
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'themes' && parts.length >= 2) {
      const relPath = parts
        .slice(1)
        .map((part) => decodePart(part))
        .join('/');
      if (relPath === '' || relPath.includes('\0')) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }
      handleThemeAsset(req, res, relPath);
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'inbox' && parts.length === 2) {
      const day = decodePart(parts[1]!) ?? '';
      if (!DAY_PATTERN.test(day)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const html = renderInboxPage({
        day,
        cards: deps.db.listDayCards(day),
        days: deps.db.listDays(),
        theme: themeFor(req, url),
        themes: manifest.themes,
        filter: url.searchParams.get('filter') === 'feedback' ? ('feedback' as InboxFilter) : 'all',
        runs: deps.db.listDayRuns(day),
      });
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

    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'inbox' && parts[3] === 'generate' && parts.length === 4) {
      const force = url.searchParams.get('force');
      const sync = url.searchParams.get('sync');
      await handleGenerate(
        req,
        res,
        decodePart(parts[2]!) ?? '',
        force === '1' || force === 'true',
        sync === '1' || sync === 'true',
      );
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'runs' && parts.length === 3) {
      const raw = decodePart(parts[2]!) ?? '';
      if (!/^[0-9]{1,15}$/.test(raw)) {
        sendJson(res, 400, { error: 'invalid_run_id', detail: 'run id must be a number' });
        return;
      }
      const run = deps.db.getRun(Number(raw));
      if (run === undefined) {
        sendJson(res, 404, { error: 'unknown_run' });
        return;
      }
      sendJson(res, 200, { run: runResponse(run) });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && parts[0] === 'v1' && parts[1] === 'inbox' && parts.length === 3) {
      const day = decodePart(parts[2]!) ?? '';
      if (!DAY_PATTERN.test(day)) {
        sendJson(res, 400, { error: 'invalid_day', detail: 'day must be YYYY-MM-DD' });
        return;
      }
      const cards = deps.db.listDayCards(day);
      sendJson(res, 200, { day, cards });
      return;
    }

    if (method === 'POST' && parts[0] === 'v1' && parts[1] === 'cards' && parts[3] === 'feedback' && parts.length === 4) {
      const cardId = decodePart(parts[2]!) ?? '';
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        if (error instanceof HttpError) {
          sendJson(res, error.status, { error: error.message });
          return;
        }
        throw error;
      }
      const feedback = (body as { feedback?: unknown } | null)?.feedback;
      if (typeof feedback !== 'string' || !FEEDBACK_VALUES.has(feedback)) {
        sendJson(res, 400, { error: 'invalid_feedback', detail: 'feedback must be useful|not_useful|dont_show_again' });
        return;
      }
      const card = deps.db.setCardFeedback(cardId, feedback as CardFeedback);
      if (card === undefined) {
        sendJson(res, 404, { error: 'unknown_card' });
        return;
      }
      deps.db.insertFeedback({
        reviewId: `run-${card.runId}`,
        cardId: card.id,
        day: card.day,
        value: feedback as CardFeedback,
        category: card.template,
        at: clock().toISOString(),
      });
      deps.log.info('card.feedback', { cardId, day: card.day, template: card.template, feedback });
      refreshMemoryPreferences();
      sendJson(res, 200, { card });
      return;
    }

    if (method === 'DELETE' && parts[0] === 'v1' && parts[1] === 'cards' && parts[3] === 'feedback' && parts.length === 4) {
      // Lifting a dont_show_again: the card's rating and its appended rows are removed together.
      const cardId = decodePart(parts[2]!) ?? '';
      const card = deps.db.clearCardFeedback(cardId);
      if (card === undefined) {
        sendJson(res, 404, { error: 'unknown_card' });
        return;
      }
      deps.log.info('card.feedback_cleared', { cardId, day: card.day, template: card.template });
      refreshMemoryPreferences();
      sendJson(res, 200, { card });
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
    close: async (): Promise<void> => {
      await new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
      // Let queued generations finish before the caller closes the database.
      await Promise.allSettled([...pendingRuns]);
    },
  };
}
