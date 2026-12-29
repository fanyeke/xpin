import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { WavInfo } from './audio.ts';
import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';
import { localDay } from './log.ts';
import type { SegmentFormat, SegmentRecord } from './types.ts';

export type Transcode = (input: { src: string; dest: string }) => Promise<WavInfo>;

export type IngestDeps = {
  dataDir: string;
  db: XpinDb;
  transcode: Transcode;
  log: Logger;
  now?: () => Date;
  settleMs?: number;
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
 * A file dropped into data/inbox becomes one segment: transcoded to 16 kHz mono under
 * data/audio/<day>/ and indexed as "received" for the transcription queue (docs/04 §5.3, §5.4).
 * The segment id is content addressed, so re-dropping the same file is a no-op.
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
  const id = `inbox-${slugify(basename(file, ext))}-${digest.slice(0, 8)}`;
  if (deps.db.getSegment(id) !== undefined) {
    deps.log.info('inbox.duplicate', { segmentId: id });
    return undefined;
  }

  // A dropped file carries no recording time, so its own timestamp is the closest fact we have.
  const startedAt = stat.mtime;
  const day = localDay(startedAt);
  const relPath = `audio/${day}/${id}.wav`;

  const info = await deps.transcode({ src: file, dest: join(deps.dataDir, 'audio', day, `${id}.wav`) });

  const record: SegmentRecord = {
    id,
    day,
    startedAt: startedAt.toISOString(),
    durationMs: info.durationMs,
    format,
    sampleRate: info.sampleRate,
    trigger: 'inbox',
    deviceId: 'local',
    sourceName: basename(file),
    state: 'received',
    path: relPath,
  };

  if (!deps.db.insertSegment(record)) return undefined;
  deps.log.info('ingest.stored', { segmentId: id, day, durationMs: info.durationMs, source: basename(file) });
  return record;
}
