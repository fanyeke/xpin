import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { XpinDb } from './db.ts';
import type { Logger } from './log.ts';
import { localDay } from './log.ts';
import { dayAudioBytes, listAudioDayDirs } from './storage.ts';

export type RetentionDeps = {
  dataDir: string;
  db: XpinDb;
  log: Logger;
  /** XPIN_RETENTION_DAYS: days whose original audio retention deletes (docs/04 §9.3). */
  audioDays: number;
  /** XPIN_TRANSCRIPT_RETENTION_DAYS: days kept whole — transcripts, cards and feedback included. */
  transcriptDays: number;
  /** XPIN_RETENTION_AT, local HH:MM: when the daily clean runs. */
  runAt: string;
  now?: () => Date;
  /** Test seam: without it a file that refuses to go cannot be exercised on a writable disk. */
  remove?: (path: string) => void;
  /** How often the scheduler looks at the clock. */
  checkIntervalMs?: number;
};

export type AudioPurgePlan = {
  day: string;
  /** Bytes of original audio on disk before the purge; undefined when the directory could not be read. */
  bytes: number | undefined;
  segments: number;
};

export type RetentionResult = {
  /** Local day the run was for. */
  today: string;
  purgedAudio: AudioPurgePlan[];
  bytesFreed: number;
  errors: string[];
};

export type RetentionService = {
  run(): RetentionResult;
};

/** The oldest day still inside the window: days before this one are older than `days` days. */
export function cutoffDay(at: Date, days: number): string {
  return localDay(new Date(at.getFullYear(), at.getMonth(), at.getDate() - days));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createRetention(deps: RetentionDeps): RetentionService {
  const now = deps.now ?? ((): Date => new Date());
  const remove = deps.remove ?? ((path: string): void => rmSync(path, { recursive: true, force: true }));
  const audioRoot = join(deps.dataDir, 'audio');

  /**
   * Days whose original audio goes: older than the audio window, not starred, and not already
   * purged. Disk-only directories count too, otherwise a crashed ingest keeps its files forever.
   */
  function audioPlans(at: Date): { plans: AudioPurgePlan[]; errors: string[] } {
    const cutoff = cutoffDay(at, deps.audioDays);
    const starred = new Set(deps.db.listStarredDays());
    const byDay = new Map(deps.db.listAdminDays().map((summary) => [summary.day, summary]));
    const errors: string[] = [];

    const onDisk = listAudioDayDirs(deps.dataDir);
    if (onDisk === undefined) errors.push(`${audioRoot}: cannot be read`);
    const days = [...new Set([...byDay.keys(), ...(onDisk ?? [])])].sort();

    const plans: AudioPurgePlan[] = [];
    for (const day of days) {
      // Days are YYYY-MM-DD in the computer's zone, so string order is date order.
      if (day >= cutoff || starred.has(day)) continue;
      const summary = byDay.get(day);
      const hasFiles = existsSync(join(audioRoot, day));
      const unpurged = summary === undefined ? 0 : summary.segmentCount - summary.purged;
      if (!hasFiles && unpurged === 0) continue;
      plans.push({ day, bytes: dayAudioBytes(deps.dataDir, day), segments: summary?.segmentCount ?? 0 });
    }
    return { plans, errors };
  }

  /** Rows first, files after — the same order as deleteDay, so the index never points at nothing. */
  function purgeAudio(plan: AudioPurgePlan, errors: string[]): AudioPurgePlan {
    const marked = deps.db.markDayAudioPurged(plan.day);
    const dir = join(audioRoot, plan.day);
    if (existsSync(dir)) {
      try {
        remove(dir);
      } catch (error) {
        const reason = message(error);
        errors.push(`${dir}: ${reason}`);
        deps.log.warn('day.file_failed', { day: plan.day, path: dir, reason });
      }
    }
    deps.log.info('day.audio_purged', { day: plan.day, bytes: plan.bytes, segments: plan.segments, marked });
    return plan;
  }

  function run(): RetentionResult {
    const at = now();
    const today = localDay(at);
    const { plans, errors } = audioPlans(at);
    // The days about to lose data are written down before anything is touched (docs/04 §9.3).
    deps.log.info('retention.started', {
      today,
      audioDays: deps.audioDays,
      transcriptDays: deps.transcriptDays,
      audioPurge: plans.map((plan) => plan.day),
    });

    const purgedAudio = plans.map((plan) => purgeAudio(plan, errors));
    const bytesFreed = purgedAudio.reduce((sum, plan) => sum + (plan.bytes ?? 0), 0);

    deps.log.info('retention.finished', {
      today,
      purgedDays: purgedAudio.map((plan) => plan.day),
      bytesFreed,
      errors,
    });
    return { today, purgedAudio, bytesFreed, errors };
  }

  return { run };
}
