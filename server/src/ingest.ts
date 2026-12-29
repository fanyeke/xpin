import { createHash } from 'node:crypto';
import { createReadStream, rmSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { WavInfo } from './audio.ts';
import { reportedGap } from './gaps.ts';
import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';
import { localDay } from './log.ts';
import type { SegmentFormat, SegmentRecord, SegmentTrigger } from './types.ts';

export type Transcode = (input: { src: string; dest: string }) => Promise<WavInfo>;

export type IngestDeps = {
  dataDir: string;
  db: XpinDb;
  transcode: Transcode;
  log: Logger;
};

/** Containers ffmpeg can decode for us. Phone uploads use opus-webm / m4a; drops are usually wav. */
const SUPPORTED_FORMATS = new Map<string, SegmentFormat>([
  ['.wav', 'wav'],
  ['.m4a', 'm4a'],
  ['.mp3', 'mp3'],
  ['.flac', 'flac'],
  ['.opus', 'other'],
  ['.webm', 'other'],
  ['.ogg', 'other'],
  ['.aac', 'other'],
]);

export type StoreSegmentInput = {
  segmentId: string;
  srcFile: string;
  startedAt: Date;
  format: SegmentFormat;
  sourceName: string;
  trigger: SegmentTrigger;
  deviceId: string;
  interruptionBefore?: SegmentRecord['interruptionBefore'];
  prevGapMs?: number;
  /** PUT semantics (docs/04 §4.2): an existing row with this id is replaced instead of refused. */
  replace?: boolean;
};

/** Where a segment lives: audio/<day>/<id>.wav with the day in the computer's zone (docs/04 §5.3). */
export function segmentFile(startedAt: Date, segmentId: string): { day: string; relPath: string } {
  const day = localDay(startedAt);
  return { day, relPath: `audio/${day}/${segmentId}.wav` };
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  return slug === '' ? 'audio' : slug;
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * What happened to one ingest: stored (new row), already indexed (idempotent no-op), or dropped
 * because the segment's day was deleted before the segment was recorded (docs/dev/retention.md).
 */
export type StoreResult =
  | { status: 'stored'; record: SegmentRecord; replaced: boolean }
  | { status: 'already_indexed' }
  | { status: 'day_deleted'; day: string; deletedAt: number };

/**
 * Turns one source file into data/audio/<day>/<id>.wav and indexes it as "received".
 * When the segment id is already indexed the ingest is idempotent (docs/04 §5.3, §5.4); with
 * `replace` the existing row and its transcript give way to the new upload instead.
 * `replaced` says whether a row with this id existed when this ingest committed: two concurrent
 * uploads of one id commit one after the other, so exactly one of them is the first (H4).
 */
export async function storeSegment(deps: IngestDeps, input: StoreSegmentInput): Promise<StoreResult> {
  const replace = input.replace ?? false;
  const existing = deps.db.getSegment(input.segmentId);
  // Already indexed (same content hash landed before): idempotent no-op, not worth a log line.
  if (existing !== undefined && !replace) return { status: 'already_indexed' };

  const { day, relPath } = segmentFile(input.startedAt, input.segmentId);
  const dest = join(deps.dataDir, relPath);
  const info = await deps.transcode({ src: input.srcFile, dest });

  // The transcoder ran for a while, so the day it belongs to may have been deleted meanwhile.
  // Re-read the tombstone synchronously: a segment recorded before the delete is not new data,
  // and the day's audio directory has to stay gone (docs/dev/retention.md).
  const deletedAt = deps.db.getDeletedDay(day);
  if (deletedAt !== undefined && input.startedAt.getTime() <= deletedAt) {
    rmSync(dest, { force: true });
    deps.log.info('ingest.dropped_deleted_day', {
      segmentId: input.segmentId,
      day,
      source: input.sourceName,
      startedAt: input.startedAt.toISOString(),
      deletedAt,
    });
    return { status: 'day_deleted', day, deletedAt };
  }

  const record: SegmentRecord = {
    id: input.segmentId,
    day,
    startedAt: input.startedAt.toISOString(),
    durationMs: info.durationMs,
    format: input.format,
    sampleRate: info.sampleRate,
    trigger: input.trigger,
    deviceId: input.deviceId,
    sourceName: input.sourceName,
    state: 'received',
    path: relPath,
    ...(input.interruptionBefore === undefined ? {} : { interruptionBefore: input.interruptionBefore }),
    ...(input.prevGapMs === undefined ? {} : { prevGapMs: input.prevGapMs }),
  };

  // The row as the commit point sees it: another upload for the same id may have landed while the
  // transcoder was running, so the entry-time lookup is only good for the early-out above.
  const current = deps.db.getSegment(input.segmentId);
  if (replace) {
    deps.db.replaceSegment(record);
    // A re-upload filed under another day must not leave the previous audio behind.
    if (current !== undefined && current.path !== relPath) {
      rmSync(join(deps.dataDir, current.path), { force: true });
    }
  } else if (!deps.db.insertSegment(record)) {
    return { status: 'already_indexed' };
  }
  // A silence or interruption the phone reported is a fact about this segment; store it after the
  // row so a replace that clears the segment's old gaps cannot take the new one with it. The gap
  // carries the segment id, so a later re-upload of this id drops it together with the old audio.
  const gap = reportedGap(record);
  if (gap !== undefined) deps.db.saveGap(record.day, gap, record.id);
  // A segment recorded after the delete is new data: the day is live again.
  if (deletedAt !== undefined) deps.db.clearDeletedDay(day);

  deps.log.info('ingest.stored', {
    segmentId: record.id,
    day,
    durationMs: info.durationMs,
    source: input.sourceName,
    trigger: input.trigger,
    ...(current !== undefined ? { replaced: true } : {}),
  });
  return { status: 'stored', record, replaced: current !== undefined };
}

/**
 * A file dropped into data/inbox becomes one segment, keyed by a content hash so re-dropping the
 * same file is a no-op (docs/04 §5.3).
 */
export async function ingestFile(deps: IngestDeps, file: string): Promise<SegmentRecord | undefined> {
  const ext = extname(file).toLowerCase();
  const format = SUPPORTED_FORMATS.get(ext);
  if (format === undefined) {
    deps.log.info('inbox.unsupported', { file: basename(file), ext });
    return undefined;
  }

  const stat = statSync(file);
  if (!stat.isFile()) return undefined;

  const digest = await sha256File(file);
  // A dropped file carries no recording time, so its own timestamp is the closest fact we have.
  const result = await storeSegment(deps, {
    segmentId: `inbox-${slugify(basename(file, ext))}-${digest.slice(0, 8)}`,
    srcFile: file,
    startedAt: stat.mtime,
    format,
    sourceName: basename(file),
    trigger: 'inbox',
    deviceId: 'local',
  });
  return result.status === 'stored' ? result.record : undefined;
}
