import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Gap, SegmentFormat, SegmentRecord, SegmentState, SegmentTrigger, Utterance } from './types.ts';

export type DaySummary = {
  day: string;
  segmentCount: number;
  utteranceCount: number;
  recordedMs: number;
};

export type XpinDb = {
  /** Returns false when the segment id is already indexed (idempotent ingest). */
  insertSegment(record: SegmentRecord): boolean;
  /** Overwrites the row of this id and drops its transcript, so a re-upload is transcribed afresh. */
  replaceSegment(record: SegmentRecord): void;
  updateSegmentState(id: string, state: SegmentState, error?: string): void;
  getSegment(id: string): SegmentRecord | undefined;
  listSegmentsByState(state: SegmentState): SegmentRecord[];
  listDaySegments(day: string): SegmentRecord[];
  /** Replaces every utterance of the segment, so a retranscription never leaves stale lines. */
  saveUtterances(segmentId: string, utterances: Utterance[]): void;
  listDayUtterances(day: string): Utterance[];
  /** Records a gap the phone reported; the same start time replaces an earlier row (docs/04 §5.4). */
  saveGap(day: string, gap: Gap): void;
  listDayGaps(day: string): Gap[];
  listDays(): DaySummary[];
  close(): void;
};

/**
 * Schema for docs/04 §5.4. v0.1.0 writes segments and utterances; gaps are derived from segments by
 * buildDayTimeline, and gaps/events/reviews/feedback hold the phone and Agent rows of later versions.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS segments (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  started_at TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  format TEXT NOT NULL,
  sample_rate INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  device_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  interruption_before TEXT,
  prev_gap_ms INTEGER,
  state TEXT NOT NULL,
  path TEXT NOT NULL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_segments_day ON segments(day, started_at);

CREATE TABLE IF NOT EXISTS utterances (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  segment_id TEXT NOT NULL,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  text TEXT NOT NULL,
  offset_ms INTEGER NOT NULL,
  asr_provider TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_utterances_day ON utterances(day, start);

-- Phone reported interruptions (docs/04 §5.4, §9.2). Empty in v0.1.0.
CREATE TABLE IF NOT EXISTS gaps (
  day TEXT NOT NULL,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (day, start)
);

-- Agent output (v0.1.4).
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  participants TEXT NOT NULL,
  summary TEXT NOT NULL,
  salience INTEGER NOT NULL,
  evidence_utterance_ids TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  day TEXT PRIMARY KEY,
  generated_at TEXT NOT NULL,
  model TEXT NOT NULL,
  tokens INTEGER NOT NULL,
  cards TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  review_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  day TEXT NOT NULL,
  value TEXT NOT NULL,
  category TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (review_id, card_id, at)
);
`;

type Row = Record<string, unknown>;

const str = (row: Row, column: string): string => String(row[column]);
const optStr = (row: Row, column: string): string | undefined =>
  row[column] === null || row[column] === undefined ? undefined : String(row[column]);
const num = (row: Row, column: string): number => Number(row[column]);

function toSegment(row: Row): SegmentRecord {
  const record: SegmentRecord = {
    id: str(row, 'id'),
    day: str(row, 'day'),
    startedAt: str(row, 'started_at'),
    durationMs: num(row, 'duration_ms'),
    format: str(row, 'format') as SegmentFormat,
    sampleRate: num(row, 'sample_rate'),
    trigger: str(row, 'trigger') as SegmentTrigger,
    deviceId: str(row, 'device_id'),
    sourceName: str(row, 'source_name'),
    state: str(row, 'state') as SegmentState,
    path: str(row, 'path'),
  };
  const interruptionBefore = optStr(row, 'interruption_before') as SegmentRecord['interruptionBefore'];
  if (interruptionBefore !== undefined) record.interruptionBefore = interruptionBefore;
  const prevGapMs = row.prev_gap_ms === null || row.prev_gap_ms === undefined ? undefined : Number(row.prev_gap_ms);
  if (prevGapMs !== undefined) record.prevGapMs = prevGapMs;
  const error = optStr(row, 'error');
  if (error !== undefined) record.error = error;
  return record;
}

function toUtterance(row: Row): Utterance {
  return {
    id: str(row, 'id'),
    day: str(row, 'day'),
    start: str(row, 'start'),
    end: str(row, 'end'),
    text: str(row, 'text'),
    segmentId: str(row, 'segment_id'),
    offsetMs: num(row, 'offset_ms'),
    asrProvider: str(row, 'asr_provider'),
  };
}

const SEGMENT_COLUMNS = `id, day, started_at, duration_ms, format, sample_rate, trigger, device_id, source_name,
       interruption_before, prev_gap_ms, state, path, error`;
const SEGMENT_PLACEHOLDERS = '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?';

function segmentValues(record: SegmentRecord): SQLInputValue[] {
  return [
    record.id,
    record.day,
    record.startedAt,
    record.durationMs,
    record.format,
    record.sampleRate,
    record.trigger,
    record.deviceId,
    record.sourceName,
    record.interruptionBefore ?? null,
    record.prevGapMs ?? null,
    record.state,
    record.path,
    record.error ?? null,
  ];
}

export function openDb(file: string): XpinDb {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);

  const insertSegmentStmt = db.prepare(`INSERT OR IGNORE INTO segments (${SEGMENT_COLUMNS}) VALUES (${SEGMENT_PLACEHOLDERS})`);
  const replaceSegmentStmt = db.prepare(`INSERT OR REPLACE INTO segments (${SEGMENT_COLUMNS}) VALUES (${SEGMENT_PLACEHOLDERS})`);
  const updateStateStmt = db.prepare('UPDATE segments SET state = ?, error = ? WHERE id = ?');
  const getSegmentStmt = db.prepare('SELECT * FROM segments WHERE id = ?');
  const byStateStmt = db.prepare('SELECT * FROM segments WHERE state = ? ORDER BY started_at, id');
  const daySegmentsStmt = db.prepare('SELECT * FROM segments WHERE day = ? ORDER BY started_at, id');
  const insertUtteranceStmt = db.prepare(
    `INSERT INTO utterances (id, day, segment_id, start, "end", text, offset_ms, asr_provider)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteUtterancesStmt = db.prepare('DELETE FROM utterances WHERE segment_id = ?');
  const dayUtterancesStmt = db.prepare('SELECT * FROM utterances WHERE day = ? ORDER BY start, id');
  const saveGapStmt = db.prepare(
    'INSERT OR REPLACE INTO gaps (day, start, "end", reason) VALUES (?, ?, ?, ?)',
  );
  const dayGapsStmt = db.prepare('SELECT * FROM gaps WHERE day = ? ORDER BY start, reason');
  const daysStmt = db.prepare(
    `SELECT s.day AS day,
            COUNT(DISTINCT s.id) AS segment_count,
            SUM(s.duration_ms) AS recorded_ms,
            (SELECT COUNT(*) FROM utterances u WHERE u.day = s.day) AS utterance_count
       FROM segments s
      GROUP BY s.day
      ORDER BY s.day DESC`,
  );

  return {
    insertSegment(record) {
      const result = insertSegmentStmt.run(...segmentValues(record));
      return Number(result.changes) > 0;
    },

    replaceSegment(record) {
      db.exec('BEGIN');
      try {
        deleteUtterancesStmt.run(record.id);
        replaceSegmentStmt.run(...segmentValues(record));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    updateSegmentState(id, state, error) {
      updateStateStmt.run(state, error ?? null, id);
    },

    getSegment(id) {
      const row = getSegmentStmt.get(id) as Row | undefined;
      return row === undefined ? undefined : toSegment(row);
    },

    listSegmentsByState(state) {
      return (byStateStmt.all(state) as Row[]).map(toSegment);
    },

    listDaySegments(day) {
      return (daySegmentsStmt.all(day) as Row[]).map(toSegment);
    },

    saveUtterances(segmentId, utterances) {
      db.exec('BEGIN');
      try {
        deleteUtterancesStmt.run(segmentId);
        for (const utterance of utterances) {
          insertUtteranceStmt.run(
            utterance.id,
            utterance.day,
            utterance.segmentId,
            utterance.start,
            utterance.end,
            utterance.text,
            utterance.offsetMs,
            utterance.asrProvider,
          );
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    listDayUtterances(day) {
      return (dayUtterancesStmt.all(day) as Row[]).map(toUtterance);
    },

    saveGap(day, gap) {
      saveGapStmt.run(day, gap.start, gap.end, gap.reason);
    },

    listDayGaps(day) {
      return (dayGapsStmt.all(day) as Row[]).map((row) => ({
        start: str(row, 'start'),
        end: str(row, 'end'),
        reason: str(row, 'reason'),
      }));
    },

    listDays() {
      return (daysStmt.all() as Row[]).map((row) => ({
        day: str(row, 'day'),
        segmentCount: num(row, 'segment_count'),
        utteranceCount: num(row, 'utterance_count'),
        recordedMs: num(row, 'recorded_ms'),
      }));
    },

    close() {
      db.close();
    },
  };
}
