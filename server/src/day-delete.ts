import { existsSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';
import { dayAudioBytes } from './storage.ts';

export type DayDeleteDeps = {
  dataDir: string;
  db: XpinDb;
  log: Logger;
  now?: () => Date;
  /** Test seam: without it a file that refuses to go cannot be exercised on a writable disk. */
  remove?: (path: string) => void;
};

/** Where the delete came from; only the log cares, and it makes an accidental delete traceable. */
export type DayDeleteSource = 'api' | 'admin' | 'retention';

export type DayDeleteOptions = {
  force?: boolean;
  source?: DayDeleteSource;
};

/** What the delete found on disk and left nothing of; anything it could not remove lands in fileErrors. */
export type DayDeleteFiles = {
  audioDir: boolean;
  inboxFiles: string[];
  timelineFile: boolean;
};

export type DayDeleteOutcome =
  | { status: 'not_found'; day: string }
  | { status: 'starred'; day: string }
  | {
      status: 'deleted';
      day: string;
      rows: Record<string, number>;
      /** Bytes of original audio removed, undefined when the directory could not be read. */
      bytes: number | undefined;
      files: DayDeleteFiles;
      fileErrors: string[];
      forced: boolean;
    };

/** A source name from the index is a file name, never a path: anything else is refused, not repaired. */
function isPlainFileName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && basename(name) === name;
}

/**
 * Inbox files that belong to this day. A name another day's segment also claims stays put: the day
 * being deleted is not the only owner the file has.
 */
function inboxFilesOfDay(db: XpinDb, day: string): string[] {
  const owners = db.listInboxSources();
  const mine = new Set(owners.filter((owner) => owner.day === day).map((owner) => owner.sourceName));
  for (const owner of owners) {
    if (owner.day !== day) mine.delete(owner.sourceName);
  }
  return [...mine].filter(isPlainFileName).sort();
}

/**
 * Deletes one day: first every row it owns, then its files (docs/04 §5.5, §9.3). The rows go in one
 * transaction; files are removed afterwards, and a file that refuses to go is logged rather than
 * rolled back, because the index is the authority on what the day still holds and a rollback would
 * resurrect rows for audio that may already be gone.
 */
export function deleteDay(deps: DayDeleteDeps, day: string, options: DayDeleteOptions = {}): DayDeleteOutcome {
  // A starred day is the one thing the owner asked to keep; deleting it takes an explicit force.
  if (deps.db.isDayStarred(day) && options.force !== true) return { status: 'starred', day };

  const remove = deps.remove ?? ((path: string): void => rmSync(path, { recursive: true, force: true }));
  const audioDir = join(deps.dataDir, 'audio', day);
  const timelinePath = join(deps.dataDir, 'timeline', `${day}.json`);

  // Facts read before the rows go: the source file names live on the segments rows themselves.
  const inboxFiles = inboxFilesOfDay(deps.db, day);
  const bytes = dayAudioBytes(deps.dataDir, day);
  const audioDirExisted = existsSync(audioDir);
  const timelineExisted = existsSync(timelinePath);

  const rows = deps.db.deleteDay(day);
  const deleted = Object.values(rows).reduce((sum, count) => sum + count, 0);
  if (deleted === 0 && !audioDirExisted && inboxFiles.length === 0 && !timelineExisted) {
    return { status: 'not_found', day };
  }

  // The tombstone tells the phone (via /v1/status) to stop re-uploading a day its owner deleted,
  // and tells an ingest that finishes afterwards that this day is gone (docs/dev/retention.md).
  const deletedAt = (deps.now ?? ((): Date => new Date()))().getTime();
  deps.db.markDayDeleted(day, deletedAt);

  const fileErrors: string[] = [];
  const attempt = (path: string): void => {
    try {
      remove(path);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      fileErrors.push(`${path}: ${reason}`);
      deps.log.warn('day.file_failed', { day, path, reason });
    }
  };

  if (audioDirExisted) attempt(audioDir);
  for (const name of inboxFiles) attempt(join(deps.dataDir, 'inbox', name));
  if (timelineExisted) attempt(timelinePath);

  const files: DayDeleteFiles = {
    audioDir: audioDirExisted && !existsSync(audioDir),
    inboxFiles: inboxFiles.filter((name) => !existsSync(join(deps.dataDir, 'inbox', name))),
    timelineFile: timelineExisted && !existsSync(timelinePath),
  };
  const forced = options.force === true;

  deps.log.info('day.deleted', {
    day,
    source: options.source ?? 'api',
    forced,
    rows,
    bytes,
    files,
    fileErrors,
    deletedAt,
  });

  return { status: 'deleted', day, rows, bytes, files, fileErrors, forced };
}
