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
 * Turns one source file into data/audio/<day>/<id>.wav and indexes it as "received".
 * Returns undefined when the segment id is already indexed, so ingest stays idempotent (docs/04 §5.3, §5.4);
 * with `replace` the existing row and its transcript give way to the new upload instead.
 */
export async function storeSegment(deps: IngestDeps, input: StoreSegmentInput): Promise<SegmentRecord | undefined> {
  const replace = input.replace ?? false;
  const existing = deps.db.getSegment(input.segmentId);
  // Already indexed (same content hash landed before): idempotent no-op, not worth a log line.
  if (existing !== undefined && !replace) return undefined;

  const { day, relPath } = segmentFile(input.startedAt, input.segmentId);
  const info = await deps.transcode({
    src: input.srcFile,
    dest: join(deps.dataDir, relPath),
  });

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

  // A silence or interruption the phone reported is a fact about this segment; store it so the
  // timeline can explain the hole instead of guessing (docs/04 §5.4, §6.4).
  const gap = reportedGap(record);
  if (gap !== undefined) deps.db.saveGap(record.day, gap);

  if (replace) {
    deps.db.replaceSegment(record);
    // A re-upload filed under another day must not leave the previous audio behind.
    if (existing !== undefined && existing.path !== relPath) {
      rmSync(join(deps.dataDir, existing.path), { force: true });
    }
  } else if (!deps.db.insertSegment(record)) {
    return undefined;
  }
  deps.log.info('ingest.stored', {
    segmentId: record.id,
    day,
    durationMs: info.durationMs,
    source: input.sourceName,
    trigger: input.trigger,
    ...(replace && existing !== undefined ? { replaced: true } : {}),
  });
  return record;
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
  return storeSegment(deps, {
    segmentId: `inbox-${slugify(basename(file, ext))}-${digest.slice(0, 8)}`,
    srcFile: file,
    startedAt: stat.mtime,
    format,
    sourceName: basename(file),
    trigger: 'inbox',
    deviceId: 'local',
  });
}
