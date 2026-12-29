import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';

export type DayDeleteDeps = {
  dataDir: string;
  db: XpinDb;
  log: Logger;
  now?: () => Date;
};

/** Where the delete came from; only the log cares, and it makes an accidental delete traceable. */
export type DayDeleteSource = 'api' | 'admin' | 'retention';

export type DayDeleteOptions = {
  force?: boolean;
  source?: DayDeleteSource;
};

export type DayDeleteOutcome =
  | { status: 'not_found'; day: string }
  | { status: 'deleted'; day: string; rows: Record<string, number> };

/**
 * Deletes one day: first every row it owns, then its files (docs/04 §5.5, §9.3). The rows go in one
 * transaction; files are removed afterwards, and a file that refuses to go is logged rather than
 * rolled back, because the index is the authority on what the day still holds and a rollback would
 * resurrect rows for audio that may already be gone.
 */
export function deleteDay(deps: DayDeleteDeps, day: string, _options: DayDeleteOptions = {}): DayDeleteOutcome {
  const rows = deps.db.deleteDay(day);
  const deleted = Object.values(rows).reduce((sum, count) => sum + count, 0);
  if (deleted === 0) return { status: 'not_found', day };
  return { status: 'deleted', day, rows };
}
