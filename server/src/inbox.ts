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

  // name -> "<size>:<mtimeMs>" already handled in this process. Without it every poll would
  // re-hash the whole file, retry a broken one and write a log line every couple of seconds.
  const handled = new Map<string, string>();

  async function scanOnce(): Promise<SegmentRecord[]> {
    const entries = readdirSync(inboxDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const settledBefore = now().getTime() - settleMs;
    const ingested: SegmentRecord[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const path = join(inboxDir, entry.name);
      let signature: string;
      let modifiedMs: number;
      try {
        const stat = statSync(path);
        modifiedMs = stat.mtimeMs;
        signature = `${stat.size}:${stat.mtimeMs}`;
      } catch {
        continue; // vanished mid-scan
      }
      if (modifiedMs > settledBefore) continue; // a copy is still in flight
      if (handled.get(entry.name) === signature) continue; // unchanged since we last dealt with it

      try {
        const record = await ingestFile(deps, path);
        if (record !== undefined) ingested.push(record);
      } catch (error) {
        deps.log.error('inbox.failed', {
          file: entry.name,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      handled.set(entry.name, signature);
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
