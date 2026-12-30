import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { XpinDb } from './db.ts';
import { deleteDay, type DayDeleteDeps } from './day-delete.ts';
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

export type DayDeletePlan = {
  day: string;
  bytes: number | undefined;
  segments: number;
  utterances: number;
  cards: number | 'unknown';
};

export type RetentionResult = {
  /** Local day the run was for. */
  today: string;
  purgedAudio: AudioPurgePlan[];
  deletedDays: string[];
  /** Days left alone because a segment of theirs is still being transcribed. */
  deferred: string[];
  bytesFreed: number;
  errors: string[];
};

export type RetentionPlan = {
  today: string;
  audioDays: number;
  transcriptDays: number;
  /** Days that lose only their original audio; their transcripts stay. */
  audioPurge: AudioPurgePlan[];
  /** Days that lose everything left of them. */
  dayDelete: DayDeletePlan[];
  /** Days kept forever because they are starred (docs/04 §8.4). */
  starred: string[];
  /** Days whose audio purge waits: a segment of theirs is still being transcribed. */
  deferred: string[];
  /** Paths the run could not read or remove; empty means the plan is complete. */
  errors: string[];
};

export type RetentionService = {
  /** The windows and the run time this service was built with, for the admin page (docs/04 §8.4). */
  policy: { audioDays: number; transcriptDays: number; runAt: string };
  /** What a run right now would do, without touching anything. */
  preview(): RetentionPlan;
  run(): RetentionResult;
  /**
   * Runs the daily clean when the clock says it is due and today's run has not happened yet.
   * Returns undefined when there is nothing to do now.
   */
  tick(): RetentionResult | undefined;
  /** Polls the clock so a clean happens on time even when the machine slept through it. */
  start(): void;
  stop(): void;
};

const RUN_AT_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DEFAULT_CHECK_MS = 60_000;

/** `HH:MM` local time to minutes after midnight; a value that is not a clock time is a config bug. */
export function parseRunAt(value: string): number {
  const match = RUN_AT_PATTERN.exec(value.trim());
  if (match === null) throw new Error(`retention run time must be HH:MM, got ${JSON.stringify(value)}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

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
   * A day with a segment still being transcribed is deferred to the next run: deleting its audio
   * under the provider would lose the transcript and turn a deliberate 410 into a missing file.
   */
  function audioPlans(at: Date): { plans: AudioPurgePlan[]; deferred: string[]; errors: string[] } {
    const cutoff = cutoffDay(at, deps.audioDays);
    const starred = new Set(deps.db.listStarredDays());
    const byDay = new Map(deps.db.listAdminDays().map((summary) => [summary.day, summary]));
    const errors: string[] = [];

    const onDisk = listAudioDayDirs(deps.dataDir);
    if (onDisk === undefined) errors.push(`${audioRoot}: cannot be read`);
    const days = [...new Set([...byDay.keys(), ...(onDisk ?? [])])].sort();

    const plans: AudioPurgePlan[] = [];
    const deferred: string[] = [];
    for (const day of days) {
      // Days are YYYY-MM-DD in the computer's zone, so string order is date order.
      if (day >= cutoff || starred.has(day)) continue;
      const summary = byDay.get(day);
      const hasFiles = existsSync(join(audioRoot, day));
      const unpurged = summary === undefined ? 0 : summary.segmentCount - summary.purged;
      if (!hasFiles && unpurged === 0) continue;
      if (deps.db.listDaySegments(day).some((segment) => segment.state === 'transcribing')) {
        deferred.push(day);
        continue;
      }
      plans.push({ day, bytes: dayAudioBytes(deps.dataDir, day), segments: summary?.segmentCount ?? 0 });
    }
    return { plans, deferred, errors };
  }

  /**
   * Days that go entirely: past the transcript window, because a transcript and its cards are worth
   * more than the audio that produced them. Starred days are never among them.
   */
  function deletePlans(at: Date): DayDeletePlan[] {
    const cutoff = cutoffDay(at, deps.transcriptDays);
    const starred = new Set(deps.db.listStarredDays());
    return deps
      .db.listAdminDays()
      .filter((summary) => summary.day < cutoff && !starred.has(summary.day))
      .map((summary) => ({
        day: summary.day,
        bytes: dayAudioBytes(deps.dataDir, summary.day),
        segments: summary.segmentCount,
        utterances: deps.db.listDayUtterances(summary.day).length,
        cards: summary.cardCount,
      }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  /** The whole plan for one run: what loses only its audio, and what loses everything. */
  function plan(at: Date): RetentionPlan {
    const dayDelete = deletePlans(at);
    const deleting = new Set(dayDelete.map((item) => item.day));
    const { plans, deferred, errors } = audioPlans(at);
    return {
      today: localDay(at),
      audioDays: deps.audioDays,
      transcriptDays: deps.transcriptDays,
      audioPurge: plans.filter((item) => !deleting.has(item.day)),
      dayDelete,
      starred: deps.db.listStarredDays(),
      deferred,
      errors,
    };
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
    const ahead = plan(at);
    // The days about to lose data are written down before anything is touched (docs/04 §9.3).
    deps.log.info('retention.started', {
      today: ahead.today,
      audioDays: ahead.audioDays,
      transcriptDays: ahead.transcriptDays,
      audioPurge: ahead.audioPurge.map((item) => item.day),
      dayDelete: ahead.dayDelete.map((item) => item.day),
      starred: ahead.starred,
      deferred: ahead.deferred,
    });

    // Whole days first: a day that goes entirely must not also be listed as an audio purge.
    const deletedDays: string[] = [];
    let bytesFreed = 0;
    for (const item of ahead.dayDelete) {
      const outcome = deleteDay(deleteDeps, item.day, { source: 'retention' });
      if (outcome.status !== 'deleted') continue;
      deletedDays.push(item.day);
      bytesFreed += outcome.bytes ?? 0;
      if (outcome.fileErrors.length > 0) ahead.errors.push(...outcome.fileErrors);
    }

    const purgedAudio = ahead.audioPurge.map((item) => purgeAudio(item, ahead.errors));
    bytesFreed += purgedAudio.reduce((sum, item) => sum + (item.bytes ?? 0), 0);

    deps.log.info('retention.finished', {
      today: ahead.today,
      deletedDays,
      purgedDays: purgedAudio.map((item) => item.day),
      deferred: ahead.deferred,
      bytesFreed,
      errors: ahead.errors,
    });
    return {
      today: ahead.today,
      purgedAudio,
      deletedDays,
      deferred: ahead.deferred,
      bytesFreed,
      errors: ahead.errors,
    };
  }

  const deleteDeps: DayDeleteDeps = {
    dataDir: deps.dataDir,
    db: deps.db,
    log: deps.log,
    now,
    remove,
  };

  const runAtMinutes = parseRunAt(deps.runAt);
  const checkMs = deps.checkIntervalMs ?? DEFAULT_CHECK_MS;
  let lastRunDay: string | undefined;
  let timer: NodeJS.Timeout | undefined;

  function tick(): RetentionResult | undefined {
    const at = now();
    const today = localDay(at);
    if (lastRunDay === today) return undefined;
    if (at.getHours() * 60 + at.getMinutes() < runAtMinutes) return undefined;
    // Marked before the run: a clean that throws must not be retried every minute all day long.
    lastRunDay = today;
    deps.log.info('retention.scheduled', { today, runAt: deps.runAt });
    return run();
  }

  return {
    policy: { audioDays: deps.audioDays, transcriptDays: deps.transcriptDays, runAt: deps.runAt },

    preview: (): RetentionPlan => plan(now()),
    run,
    tick,

    start() {
      if (timer !== undefined) return;
      const check = (): void => {
        try {
          tick();
        } catch (error) {
          deps.log.error('retention.failed', { reason: message(error) });
        }
      };
      // A machine that slept through the run time gets its clean on the first check after waking.
      check();
      timer = setInterval(check, checkMs);
      timer.unref?.();
    },

    stop() {
      if (timer === undefined) return;
      clearInterval(timer);
      timer = undefined;
    },
  };
}
