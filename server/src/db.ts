import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  CardEvidence,
  CardFeedback,
  CardRecord,
  FeedbackRecord,
  RunCall,
  RunRecord,
  RunStage,
  RunStatus,
  SegmentFormat,
  SegmentRecord,
  SegmentState,
  SegmentTrigger,
  Utterance,
} from './types.ts';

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
  listDays(): DaySummary[];
  /** Replaces every card of the day, so a regenerate never leaves stale cards behind. */
  replaceDayCards(day: string, cards: CardRecord[]): void;
  listDayCards(day: string): CardRecord[];
  getCard(id: string): CardRecord | undefined;
  /** Returns the updated card, or undefined when the id is unknown. */
  setCardFeedback(id: string, feedback: CardFeedback): CardRecord | undefined;
  /** Drops the card's feedback and every appended row for it; undefined when the card is unknown. */
  clearCardFeedback(id: string): CardRecord | undefined;
  /** Appends one feedback row (docs/04 §8.3); the latest row per card is what aggregation counts. */
  insertFeedback(record: FeedbackRecord): void;
  /** Every appended feedback row, ordered by day then time. */
  listFeedback(): FeedbackRecord[];
  /** Inserts a run and returns its row id; stage defaults to null (unknown) and calls to none. */
  insertRun(run: { day: string; started: string; status: RunStatus; stage?: RunStage | null }): number;
  /** Queued -> running when the worker picks the run up. */
  markRunRunning(id: number): void;
  setRunStage(id: number, stage: RunStage): void;
  finishRun(
    id: number,
    run: {
      finished: string;
      tokens: number | null;
      cost: number | null;
      status: RunStatus;
      error: string | null;
      stage?: RunStage | null;
      calls?: RunCall[];
    },
  ): void;
  getRun(id: number): RunRecord | undefined;
  latestRun(day: string): RunRecord | undefined;
  listDayRuns(day: string): RunRecord[];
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

-- Inbox cards (v0.1.4): html after the allowlist, evidence as JSON, one feedback value per card.
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  template TEXT NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  evidence TEXT NOT NULL,
  event_ids TEXT NOT NULL,
  feedback TEXT,
  created_at TEXT NOT NULL,
  run_id INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_day ON cards(day, id);

-- One row per Agent run (docs/04 §7.9): tokens and cost stay NULL when they are unknown.
-- INTEGER PRIMARY KEY reuses the rowid, so no sqlite_sequence side table appears.
-- stage is the progress phase the async endpoint reports; calls is the JSON of per-call usage.
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  started TEXT NOT NULL,
  finished TEXT,
  tokens INTEGER,
  cost REAL,
  status TEXT NOT NULL,
  error TEXT,
  stage TEXT,
  calls TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_day ON runs(day, id);
`;

/** Columns added after v0.1.4; an older database file gets them via ALTER TABLE on open. */
const ADDED_COLUMNS: Array<{ table: string; column: string; definition: string }> = [
  { table: 'runs', column: 'stage', definition: 'TEXT' },
  { table: 'runs', column: 'calls', definition: 'TEXT' },
];

function addMissingColumns(db: DatabaseSync): void {
  for (const { table, column, definition } of ADDED_COLUMNS) {
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((row) => String(row.name));
    if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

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

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toCard(row: Row): CardRecord {
  const record: CardRecord = {
    id: str(row, 'id'),
    day: str(row, 'day'),
    template: str(row, 'template'),
    title: str(row, 'title'),
    html: str(row, 'html'),
    eventIds: parseJson<string[]>(str(row, 'event_ids'), []),
    evidence: parseJson<CardEvidence[]>(str(row, 'evidence'), []),
    feedback: (optStr(row, 'feedback') as CardFeedback | undefined) ?? null,
    createdAt: str(row, 'created_at'),
    runId: num(row, 'run_id'),
  };
  return record;
}

function toRun(row: Row): RunRecord {
  const stage = optStr(row, 'stage') as RunStage | undefined;
  const run: RunRecord = {
    id: num(row, 'id'),
    day: str(row, 'day'),
    started: str(row, 'started'),
    finished: optStr(row, 'finished') ?? null,
    tokens: row.tokens === null || row.tokens === undefined ? null : num(row, 'tokens'),
    cost: row.cost === null || row.cost === undefined ? null : Number(row.cost),
    status: str(row, 'status') as RunStatus,
    stage: stage ?? null,
    error: optStr(row, 'error') ?? null,
    calls: parseJson<RunCall[]>(optStr(row, 'calls') ?? '', []),
  };
  return run;
}

function toFeedback(row: Row): FeedbackRecord {
  return {
    reviewId: str(row, 'review_id'),
    cardId: str(row, 'card_id'),
    day: str(row, 'day'),
    value: str(row, 'value') as CardFeedback,
    category: str(row, 'category'),
    at: str(row, 'at'),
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
  addMissingColumns(db);
  // v0.1.4 stored a successful run as `ok`; the async endpoint reports it as `done`.
  db.exec("UPDATE runs SET status = 'done' WHERE status = 'ok'");
  // A card rated before feedback rows existed still counts for aggregation: backfill one row per
  // rated card, keyed so a database that already has the row is left alone.
  db.exec(`
    INSERT INTO feedback (review_id, card_id, day, value, category, at)
    SELECT 'run-' || c.run_id, c.id, c.day, c.feedback, c.template, c.created_at
      FROM cards c
     WHERE c.feedback IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.card_id = c.id AND f.value = c.feedback)
  `);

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
  const daysStmt = db.prepare(
    `SELECT s.day AS day,
            COUNT(DISTINCT s.id) AS segment_count,
            SUM(s.duration_ms) AS recorded_ms,
            (SELECT COUNT(*) FROM utterances u WHERE u.day = s.day) AS utterance_count
       FROM segments s
      GROUP BY s.day
      ORDER BY s.day DESC`,
  );

  const deleteDayCardsStmt = db.prepare('DELETE FROM cards WHERE day = ?');
  const insertCardStmt = db.prepare(
    `INSERT INTO cards (id, day, template, title, html, evidence, event_ids, feedback, created_at, run_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const dayCardsStmt = db.prepare('SELECT * FROM cards WHERE day = ? ORDER BY id');
  const getCardStmt = db.prepare('SELECT * FROM cards WHERE id = ?');
  const cardFeedbackStmt = db.prepare('UPDATE cards SET feedback = ? WHERE id = ?');
  const clearCardFeedbackStmt = db.prepare('UPDATE cards SET feedback = NULL WHERE id = ?');
  const deleteCardFeedbackStmt = db.prepare('DELETE FROM feedback WHERE card_id = ?');
  const insertFeedbackStmt = db.prepare(
    'INSERT OR REPLACE INTO feedback (review_id, card_id, day, value, category, at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const listFeedbackStmt = db.prepare('SELECT * FROM feedback ORDER BY day, at, card_id');
  const insertRunStmt = db.prepare('INSERT INTO runs (day, started, status, stage) VALUES (?, ?, ?, ?)');
  const markRunRunningStmt = db.prepare("UPDATE runs SET status = 'running' WHERE id = ?");
  const runStageStmt = db.prepare('UPDATE runs SET stage = ? WHERE id = ?');
  const finishRunStmt = db.prepare(
    'UPDATE runs SET finished = ?, tokens = ?, cost = ?, status = ?, error = ?, stage = COALESCE(?, stage), calls = ? WHERE id = ?',
  );
  const getRunStmt = db.prepare('SELECT * FROM runs WHERE id = ?');
  const latestRunStmt = db.prepare('SELECT * FROM runs WHERE day = ? ORDER BY id DESC LIMIT 1');
  const dayRunsStmt = db.prepare('SELECT * FROM runs WHERE day = ? ORDER BY id');

  const readCard = (id: string): CardRecord | undefined => {
    const row = getCardStmt.get(id) as Row | undefined;
    return row === undefined ? undefined : toCard(row);
  };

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

    listDays() {
      return (daysStmt.all() as Row[]).map((row) => ({
        day: str(row, 'day'),
        segmentCount: num(row, 'segment_count'),
        utteranceCount: num(row, 'utterance_count'),
        recordedMs: num(row, 'recorded_ms'),
      }));
    },

    replaceDayCards(day, cards) {
      db.exec('BEGIN');
      try {
        deleteDayCardsStmt.run(day);
        for (const card of cards) {
          insertCardStmt.run(
            card.id,
            card.day,
            card.template,
            card.title,
            card.html,
            JSON.stringify(card.evidence),
            JSON.stringify(card.eventIds),
            card.feedback,
            card.createdAt,
            card.runId,
          );
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    listDayCards(day) {
      return (dayCardsStmt.all(day) as Row[]).map(toCard);
    },

    getCard(id) {
      return readCard(id);
    },

    setCardFeedback(id, feedback) {
      const result = cardFeedbackStmt.run(feedback, id);
      if (Number(result.changes) === 0) return undefined;
      return readCard(id);
    },

    clearCardFeedback(id) {
      db.exec('BEGIN');
      try {
        const result = clearCardFeedbackStmt.run(id);
        if (Number(result.changes) === 0) {
          db.exec('ROLLBACK');
          return undefined;
        }
        deleteCardFeedbackStmt.run(id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return readCard(id);
    },

    insertFeedback(record) {
      insertFeedbackStmt.run(record.reviewId, record.cardId, record.day, record.value, record.category, record.at);
    },

    listFeedback() {
      return (listFeedbackStmt.all() as Row[]).map(toFeedback);
    },

    insertRun(run) {
      const result = insertRunStmt.run(run.day, run.started, run.status, run.stage ?? null);
      return Number(result.lastInsertRowid);
    },

    markRunRunning(id) {
      markRunRunningStmt.run(id);
    },

    setRunStage(id, stage) {
      runStageStmt.run(stage, id);
    },

    finishRun(id, run) {
      finishRunStmt.run(
        run.finished,
        run.tokens,
        run.cost,
        run.status,
        run.error,
        run.stage ?? null,
        JSON.stringify(run.calls ?? []),
        id,
      );
    },

    getRun(id) {
      const row = getRunStmt.get(id) as Row | undefined;
      return row === undefined ? undefined : toRun(row);
    },

    latestRun(day) {
      const row = latestRunStmt.get(day) as Row | undefined;
      return row === undefined ? undefined : toRun(row);
    },

    listDayRuns(day) {
      return (dayRunsStmt.all(day) as Row[]).map(toRun);
    },

    close() {
      db.close();
    },
  };
}
