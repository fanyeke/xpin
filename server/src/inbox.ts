import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ingestFile, type IngestDeps } from './ingest.ts';
import type { SegmentRecord } from './types.ts';

export type InboxWatcherDeps = IngestDeps & {
  pollIntervalMs: number;
  now?: () => Date;
  settleMs?: number;
};

export type InboxWatcher = {
  scanOnce(): Promise<SegmentRecord[]>;
  start(): void;
  stop(): void;
};

const DEFAULT_SETTLE_MS = 1000;

/** Polls data/inbox (docs/04 §6.1 ingest queue). A file is picked up once it stopped changing. */
export function createInboxWatcher(deps: InboxWatcherDeps): InboxWatcher {
  const inboxDir = join(deps.dataDir, 'inbox');
  mkdirSync(inboxDir, { recursive: true });
  const settleMs = deps.settleMs ?? DEFAULT_SETTLE_MS;
  const now = deps.now ?? ((): Date => new Date());

  async function scanOnce(): Promise<SegmentRecord[]> {
    const entries = readdirSync(inboxDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const settledBefore = now().getTime() - settleMs;
    const ingested: SegmentRecord[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const path = join(inboxDir, entry.name);
      let modifiedMs: number;
      try {
        modifiedMs = statSync(path).mtimeMs;
      } catch {
        continue; // vanished mid-scan
      }
      if (modifiedMs > settledBefore) continue; // a copy is still in flight

      try {
        const record = await ingestFile(deps, path);
        if (record !== undefined) ingested.push(record);
      } catch (error) {
        deps.log.error('inbox.failed', {
          file: entry.name,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return ingested;
  }

  let timer: NodeJS.Timeout | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  return {
    scanOnce,

    start() {
      if (timer !== undefined) return;
      const tick = (): void => {
        queue = queue.then(scanOnce).catch((error: unknown) => {
          deps.log.error('inbox.scan_failed', { reason: error instanceof Error ? error.message : String(error) });
        });
      };
      tick();
      timer = setInterval(tick, deps.pollIntervalMs);
    },

    stop() {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    },
  };
}
