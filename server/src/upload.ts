import type { IncomingHttpHeaders } from 'node:http';
import type { SegmentRecord, SegmentTrigger } from './types.ts';

/**
 * Metadata of one upload. Read from request headers only: the body is audio bytes (docs/04 §4.2, §5.1).
 * Values the service cannot keep as facts (the phone's own sample rate and duration) are recorded in the log.
 */
export type UploadMeta = {
  startedAt: Date;
  format: 'wav';
  deviceId: string;
  trigger: SegmentTrigger;
  /** Sample rate the phone recorded at; the stored file is always 16 kHz. */
  sampleRate: number;
  /** Duration the phone measured. The index keeps the stored file's own duration instead. */
  durationMs?: number;
  prevGapMs?: number;
  interruptionBefore?: SegmentRecord['interruptionBefore'];
  contentType: string;
  /** How the request presented its credentials. The token itself is never kept anywhere. */
  auth: 'bearer' | 'other' | 'none';
};

export type UploadErrorCode = 'invalid_header' | 'unsupported_media_type';

/** A header the phone must fix before retrying; carries the status and a pointer to the offending header. */
export class UploadError extends Error {
  status: 400 | 415;
  code: UploadErrorCode;
  header: string;
  detail: string;

  constructor(status: 400 | 415, code: UploadErrorCode, header: string, detail: string) {
    super(`${header}: ${detail}`);
    this.status = status;
    this.code = code;
    this.header = header;
    this.detail = detail;
  }
}

const CONTENT_TYPES = ['audio/wav', 'audio/x-wav', 'audio/wave', 'application/octet-stream'];
const TRIGGERS: readonly SegmentTrigger[] = ['continuous', 'vad'];
const INTERRUPTIONS: readonly NonNullable<SegmentRecord['interruptionBefore']>[] = ['none', 'call', 'focus-loss', 'pause'];
/**
 * ISO 8601 with an explicit zone. Date.parse alone is looser than the contract: it takes
 * "2026-12-29T10:00:00" as UTC and rolls Feb 30 over to March 2, filing a segment under a day that
 * never happened.
 */
const ISO_WITH_ZONE = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** First value of a header, trimmed; absent and blank are the same thing (required means non-empty). */
function single(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  if (first === undefined) return undefined;
  const trimmed = first.trim();
  return trimmed === '' ? undefined : trimmed;
}

function parseStartedAt(raw: string): Date | undefined {
  const match = ISO_WITH_ZONE.exec(raw);
  if (match === null) return undefined;
  const [, year, month, day] = match;
  const daysInMonth = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (Number(day) > daysInMonth) return undefined;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? undefined : new Date(ms);
}

function nonNegativeInteger(raw: string): number | undefined {
  return /^[0-9]+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
}

function oneOf<T extends string>(raw: string, allowed: readonly T[]): T | undefined {
  return allowed.find((value) => value === raw);
}

/** Validates every upload header or throws an UploadError naming the first one that is wrong. */
export function parseUploadHeaders(headers: IncomingHttpHeaders): UploadMeta {
  const contentType = (single(headers, 'content-type') ?? 'application/octet-stream').split(';')[0]!.trim().toLowerCase();
  if (!CONTENT_TYPES.includes(contentType)) {
    throw new UploadError(415, 'unsupported_media_type', 'Content-Type', `accepted: ${CONTENT_TYPES.join(', ')}`);
  }

  const format = required(headers, 'x-xpin-format', 'X-Xpin-Format').toLowerCase();
  if (format !== 'wav') {
    throw new UploadError(415, 'unsupported_media_type', 'X-Xpin-Format', 'accepted: wav');
  }

  const deviceId = required(headers, 'x-xpin-device-id', 'X-Xpin-Device-Id');
  const startedAtRaw = required(headers, 'x-xpin-started-at', 'X-Xpin-Started-At');
  const startedAt = parseStartedAt(startedAtRaw);
  if (startedAt === undefined) invalid('X-Xpin-Started-At', 'must be an ISO 8601 timestamp with a timezone');

  const sampleRateRaw = single(headers, 'x-xpin-sample-rate');
  const sampleRate = sampleRateRaw === undefined ? 16_000 : nonNegativeInteger(sampleRateRaw);
  if (sampleRate === undefined || sampleRate === 0) invalid('X-Xpin-Sample-Rate', 'must be a positive integer');

  const durationRaw = single(headers, 'x-xpin-duration-ms');
  const durationMs = durationRaw === undefined ? undefined : nonNegativeInteger(durationRaw);
  if (durationRaw !== undefined && durationMs === undefined) invalid('X-Xpin-Duration-Ms', 'must be a non-negative integer');

  const triggerRaw = single(headers, 'x-xpin-trigger') ?? 'continuous';
  const trigger = oneOf(triggerRaw, TRIGGERS);
  if (trigger === undefined) invalid('X-Xpin-Trigger', `must be one of ${TRIGGERS.join(', ')}`);

  const interruptionRaw = single(headers, 'x-xpin-interruption-before');
  const interruptionBefore = interruptionRaw === undefined ? undefined : oneOf(interruptionRaw, INTERRUPTIONS);
  if (interruptionRaw !== undefined && interruptionBefore === undefined) {
    invalid('X-Xpin-Interruption-Before', `must be one of ${INTERRUPTIONS.join(', ')}`);
  }

  const prevGapRaw = single(headers, 'x-xpin-prev-gap-ms');
  const prevGapMs = prevGapRaw === undefined ? undefined : nonNegativeInteger(prevGapRaw);
  if (prevGapRaw !== undefined && prevGapMs === undefined) invalid('X-Xpin-Prev-Gap-Ms', 'must be a non-negative integer');

  const authorization = single(headers, 'authorization');
  const auth = authorization === undefined ? 'none' : authorization.toLowerCase().startsWith('bearer ') ? 'bearer' : 'other';

  return {
    startedAt,
    format,
    deviceId,
    trigger,
    sampleRate,
    contentType,
    auth,
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(interruptionBefore === undefined ? {} : { interruptionBefore }),
    ...(prevGapMs === undefined ? {} : { prevGapMs }),
  };
}

/** Throws the 400 for a header the phone must fix; as a statement it also narrows the checked value. */
function invalid(header: string, detail: string): never {
  throw new UploadError(400, 'invalid_header', header, detail);
}

function required(headers: IncomingHttpHeaders, name: string, canonical: string): string {
  const value = single(headers, name);
  if (value === undefined) invalid(canonical, 'required');
  return value;
}
