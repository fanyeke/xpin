import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { HealthEvent, HealthGap, HealthType } from './health.ts';
import type {
  AsrJudgement,
  CardEvidence,
  CardFeedback,
  CardRecord,
  FeedbackRecord,
  Gap,
  RunCall,
  RunRecord,
  RunStage,
  RunStatus,
  SegmentFormat,
  SegmentRecord,
  SegmentState,
  SegmentTrigger,
  StoredTranscriptLine,
  TranscriptLine,
  Utterance,
} from './types.ts';

export type DayAdminSummary = {
  day: string;
  segmentCount: number;
  transcribed: number;
  failed: number;
  /** Segments whose original audio retention already deleted (docs/04 §9.3). */
  purged: number;
  recordedMs: number;
  /** Cards the review Agent wrote for the day; 'unknown' when a stored review cannot be read. */
  cardCount: number | 'unknown';
  /** Feedback rows the phone left for the day's cards (docs/04 §3 Feedback). */
  feedbackCount: number;
  /** Starred days are kept forever and are never cleaned by retention. */
  starred: boolean;
};

export type ReviewInput = {
  day: string;
  generatedAt: string;
  model: string;
  tokens: number;
  /** Cards array (docs/04 §3 Review.cards); anything unreadable later counts as unknown, never 0. */
  cards: unknown;
};

export type DaySummary = {
  day: string;
  segmentCount: number;
  utteranceCount: number;
  recordedMs: number;
};

/** One phone health event as the admin page reads it back (docs/dev/health.md). */
export type HealthEventRecord = {
  id: string;
  ts: number;
  /** Local calendar day of `ts`, so a day's delete takes its health events with it. */
  day: string;
  deviceId: string;
  type: HealthType;
  ok: boolean;
  /** 'unknown' when a stored checks payload cannot be read: never shown as "no failing check". */
  checks: Record<string, boolean> | 'unknown';
  gap?: HealthGap;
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
  /** Source file name of every inbox-dropped segment, per day: what a day's delete may remove (docs/04 §6.1). */
  listInboxSources(): { day: string; sourceName: string }[];
  /** Replaces every utterance of the segment, so a retranscription never leaves stale lines. */
  saveUtterances(segmentId: string, utterances: Utterance[]): void;
  listDayUtterances(day: string): Utterance[];
  /**
   * Records a gap the phone reported; the same start time replaces an earlier row (docs/04 §5.4).
   * `segmentId` names the segment that reported it, so a replaced segment takes its gap with it.
   */
  saveGap(day: string, gap: Gap, segmentId?: string): void;
  listDayGaps(day: string): Gap[];
  /** Appends one phone health event and returns its row id (docs/dev/health.md). */
  saveHealthEvent(event: HealthEvent & { day: string }): string;
  /** Health events, newest first; the admin page asks for the latest 50. */
  listHealthEvents(limit?: number): HealthEventRecord[];
  /** Writes the day's review row (the Agent fills it in v0.1.4; the admin page only reads it). */
  saveReview(review: ReviewInput): void;
  listAdminDays(): DayAdminSummary[];
  /** Replaces one provider's lines for a segment; the dashboard compares whole segments (docs/04 §6.7). */
  saveTranscriptLines(input: { segmentId: string; day: string; provider: string; lines: TranscriptLine[] }): void;
  listDayTranscriptLines(day: string, provider: string): StoredTranscriptLine[];
  /** One answer per pair: judging the same pair again replaces the earlier verdict. */
  saveJudgement(judgement: AsrJudgement): void;
  listDayJudgements(day: string): AsrJudgement[];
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
  /**
   * Deletes every row of one day and returns the count per table (docs/04 §5.5). Only tables that
   * actually exist are touched, so a table another version owns (cards, runs) never turns a delete
   * into a crash.
   */
  deleteDay(day: string): Record<string, number>;
  /** Starring a day keeps it forever: retention skips it, deleting it needs ?force=1 (docs/04 §8.4, §9.3). */
  setDayStarred(day: string, starred: boolean): void;
  /**
   * Tombstone of a deleted day: the phone reconciler reads it from /v1/status and stops re-uploading
   * the day (docs/dev/retention.md). A recording made after the delete clears it again.
   */
  markDayDeleted(day: string, deletedAt: number): void;
  getDeletedDay(day: string): number | undefined;
  clearDeletedDay(day: string): void;
  isDayStarred(day: string): boolean;
  listStarredDays(): string[];
  /** Marks every segment of the day purged, keeping its transcript; returns how many rows changed. */
  markDayAudioPurged(day: string): number;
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
  segment_id TEXT,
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

-- Provider transcripts kept side by side for the quality dashboard (docs/04 §6.7).
CREATE TABLE IF NOT EXISTS asr_transcripts (
  segment_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  day TEXT NOT NULL,
  offset_ms INTEGER NOT NULL,
  end_offset_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (segment_id, provider, offset_ms)
);
CREATE INDEX IF NOT EXISTS idx_asr_transcripts_day ON asr_transcripts(day, provider, offset_ms);

-- One verdict per sentence pair from the dashboard (docs/04 §6.7).
CREATE TABLE IF NOT EXISTS asr_judgements (
  day TEXT NOT NULL,
  segment_id TEXT NOT NULL,
  offset_ms INTEGER NOT NULL,
  left_provider TEXT NOT NULL,
  right_provider TEXT NOT NULL,
  judgement TEXT NOT NULL,
  judged_at TEXT NOT NULL,
  PRIMARY KEY (day, segment_id, offset_ms)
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

-- Starred days are kept forever (docs/04 §8.4, §9.3).
CREATE TABLE IF NOT EXISTS days (
  day TEXT PRIMARY KEY,
  starred INTEGER NOT NULL DEFAULT 0
);

-- Health events the phone reports: self-check, kill, boot and gap (docs/dev/health.md).
CREATE TABLE IF NOT EXISTS health_events (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  day TEXT NOT NULL,
  device_id TEXT NOT NULL,
  type TEXT NOT NULL,
  ok INTEGER NOT NULL,
  checks_json TEXT NOT NULL,
  gap_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_health_events_ts ON health_events(ts, id);

-- Deleted days stay marked so the phone stops re-uploading them (docs/dev/retention.md).
CREATE TABLE IF NOT EXISTS deleted_days (
  day TEXT PRIMARY KEY,
  deleted_at INTEGER NOT NULL
);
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

/**
 * Every table that carries a day column, in the order a day's data is dropped (docs/04 §5.5).
 * `cards`, `feedback` and `runs` belong to the card and review lines; deleteDay only touches the
 * ones sqlite reports as present, so a database without them deletes cleanly.
 */
const DAY_TABLES = [
  'segments',
  'utterances',
  'gaps',
  'asr_transcripts',
  'asr_judgements',
  'events',
  'reviews',
  'cards',
  'feedback',
  'runs',
  'days',
  'health_events',
] as const;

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

/** A stored checks payload that cannot be read stays unknown instead of looking like "all green". */
function parseStoredChecks(json: string): Record<string, boolean> | 'unknown' {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    return 'unknown';
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 'unknown';
  const checks: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'boolean') return 'unknown';
    checks[name] = value;
  }
  return checks;
}

function parseStoredGap(json: string | null): HealthGap | undefined {
  if (json === null) return undefined;
  try {
    const parsed = JSON.parse(json) as Partial<HealthGap> | null;
    if (parsed === null || typeof parsed !== 'object') return undefined;
    if (typeof parsed.startedAtMs !== 'number' || typeof parsed.endedAtMs !== 'number' || typeof parsed.reason !== 'string') {
      return undefined;
    }
    return { startedAtMs: parsed.startedAtMs, endedAtMs: parsed.endedAtMs, reason: parsed.reason };
  } catch {
    return undefined;
  }
}

function toHealthEvent(row: Row): HealthEventRecord {
  const record: HealthEventRecord = {
    id: str(row, 'id'),
    ts: num(row, 'ts'),
    day: str(row, 'day'),
    deviceId: str(row, 'device_id'),
    type: str(row, 'type') as HealthType,
    ok: num(row, 'ok') === 1,
    checks: parseStoredChecks(str(row, 'checks_json')),
  };
  const gap = parseStoredGap(row.gap_json === null || row.gap_json === undefined ? null : String(row.gap_json));
  if (gap !== undefined) record.gap = gap;
  return record;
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
  // A gaps table written before v0.1.8 knows nothing about segments: add the column and keep the
  // old rows, which then simply belong to no segment (docs/dev/asr.md).
  const gapColumns = (db.prepare('PRAGMA table_info(gaps)').all() as Row[]).map((row) => str(row, 'name'));
  if (!gapColumns.includes('segment_id')) db.exec('ALTER TABLE gaps ADD COLUMN segment_id TEXT');

  const insertSegmentStmt = db.prepare(`INSERT OR IGNORE INTO segments (${SEGMENT_COLUMNS}) VALUES (${SEGMENT_PLACEHOLDERS})`);
  const replaceSegmentStmt = db.prepare(`INSERT OR REPLACE INTO segments (${SEGMENT_COLUMNS}) VALUES (${SEGMENT_PLACEHOLDERS})`);
  const updateStateStmt = db.prepare('UPDATE segments SET state = ?, error = ? WHERE id = ?');
  const getSegmentStmt = db.prepare('SELECT * FROM segments WHERE id = ?');
  const byStateStmt = db.prepare('SELECT * FROM segments WHERE state = ? ORDER BY started_at, id');
  const daySegmentsStmt = db.prepare('SELECT * FROM segments WHERE day = ? ORDER BY started_at, id');
  const inboxSourcesStmt = db.prepare("SELECT day, source_name FROM segments WHERE trigger = 'inbox'");
  const insertUtteranceStmt = db.prepare(
    `INSERT INTO utterances (id, day, segment_id, start, "end", text, offset_ms, asr_provider)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteUtterancesStmt = db.prepare('DELETE FROM utterances WHERE segment_id = ?');
  const dayUtterancesStmt = db.prepare('SELECT * FROM utterances WHERE day = ? ORDER BY start, id');
  const saveGapStmt = db.prepare(
    'INSERT OR REPLACE INTO gaps (day, start, "end", reason, segment_id) VALUES (?, ?, ?, ?, ?)',
  );
  const deleteSegmentTranscriptsStmt = db.prepare('DELETE FROM asr_transcripts WHERE segment_id = ?');
  const deleteSegmentJudgementsStmt = db.prepare('DELETE FROM asr_judgements WHERE segment_id = ?');
  const deleteSegmentGapsStmt = db.prepare('DELETE FROM gaps WHERE segment_id = ?');
  const dayGapsStmt = db.prepare('SELECT * FROM gaps WHERE day = ? ORDER BY start, reason');
  const insertHealthEventStmt = db.prepare(
    'INSERT INTO health_events (id, ts, day, device_id, type, ok, checks_json, gap_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const healthEventsStmt = db.prepare('SELECT * FROM health_events ORDER BY ts DESC, rowid DESC LIMIT ?');
  const saveReviewStmt = db.prepare(
    'INSERT OR REPLACE INTO reviews (day, generated_at, model, tokens, cards) VALUES (?, ?, ?, ?, ?)',
  );
  const adminDaysStmt = db.prepare(
    `SELECT s.day AS day,
            COUNT(*) AS segment_count,
            SUM(CASE WHEN s.state = 'transcribed' THEN 1 ELSE 0 END) AS transcribed_count,
            SUM(CASE WHEN s.state = 'failed' THEN 1 ELSE 0 END) AS failed_count,
            SUM(CASE WHEN s.state = 'purged' THEN 1 ELSE 0 END) AS purged_count,
            SUM(s.duration_ms) AS recorded_ms,
            (SELECT COUNT(*) FROM feedback f WHERE f.day = s.day) AS feedback_count
       FROM segments s
      GROUP BY s.day
      ORDER BY s.day DESC`,
  );
  const reviewsStmt = db.prepare('SELECT day, cards FROM reviews');
  const deleteTranscriptLinesStmt = db.prepare('DELETE FROM asr_transcripts WHERE segment_id = ? AND provider = ?');
  const insertTranscriptLineStmt = db.prepare(
    'INSERT INTO asr_transcripts (segment_id, provider, day, offset_ms, end_offset_ms, text) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const dayTranscriptLinesStmt = db.prepare(
    'SELECT segment_id, offset_ms, end_offset_ms, text FROM asr_transcripts WHERE day = ? AND provider = ? ORDER BY segment_id, offset_ms',
  );
  const saveJudgementStmt = db.prepare(
    'INSERT OR REPLACE INTO asr_judgements (day, segment_id, offset_ms, left_provider, right_provider, judgement, judged_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const dayJudgementsStmt = db.prepare(
    'SELECT * FROM asr_judgements WHERE day = ? ORDER BY segment_id, offset_ms',
  );
  const daysStmt = db.prepare(
    `SELECT s.day AS day,
            COUNT(DISTINCT s.id) AS segment_count,
            SUM(s.duration_ms) AS recorded_ms,
            (SELECT COUNT(*) FROM utterances u WHERE u.day = s.day) AS utterance_count
       FROM segments s
      GROUP BY s.day
      ORDER BY s.day DESC`,
  );
  const tablesStmt = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'");
  const setStarStmt = db.prepare(
    'INSERT INTO days (day, starred) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET starred = excluded.starred',
  );
  const starStmt = db.prepare('SELECT starred FROM days WHERE day = ?');
  const starredDaysStmt = db.prepare('SELECT day FROM days WHERE starred = 1 ORDER BY day');
  const markDeletedStmt = db.prepare(
    'INSERT INTO deleted_days (day, deleted_at) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET deleted_at = excluded.deleted_at',
  );
  const deletedDayStmt = db.prepare('SELECT deleted_at FROM deleted_days WHERE day = ?');
  const clearDeletedStmt = db.prepare('DELETE FROM deleted_days WHERE day = ?');
  // A segment being transcribed keeps its row: marking it purged would make the provider's result
  // land on a row that points at audio the clean just deleted (docs/dev/retention.md).
  const markPurgedStmt = db.prepare(
    "UPDATE segments SET state = 'purged' WHERE day = ? AND state NOT IN ('purged', 'transcribing')",
  );
  // Optional: the cards table belongs to the card line, so a database without it (or one that
  // shapes it differently) must not stop the server from opening.
  let cardsByDayStmt: StatementSync | undefined;
  if ((tablesStmt.all() as Row[]).some((row) => str(row, 'name') === 'cards')) {
    try {
      cardsByDayStmt = db.prepare('SELECT day, COUNT(*) AS cards FROM cards GROUP BY day');
    } catch {
      cardsByDayStmt = undefined;
    }
  }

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
        // Everything derived from the old audio goes with it: its transcript, the provider lines
        // the comparison dashboard shows side by side, the judgements made on them, and the gap
        // the old upload reported (docs/dev/asr.md).
        deleteUtterancesStmt.run(record.id);
        deleteSegmentTranscriptsStmt.run(record.id);
        deleteSegmentJudgementsStmt.run(record.id);
        deleteSegmentGapsStmt.run(record.id);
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

    listInboxSources() {
      return (inboxSourcesStmt.all() as Row[]).map((row) => ({
        day: str(row, 'day'),
        sourceName: str(row, 'source_name'),
      }));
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

    saveGap(day, gap, segmentId) {
      saveGapStmt.run(day, gap.start, gap.end, gap.reason, segmentId ?? null);
    },

    listDayGaps(day) {
      return (dayGapsStmt.all(day) as Row[]).map((row) => ({
        start: str(row, 'start'),
        end: str(row, 'end'),
        reason: str(row, 'reason'),
      }));
    },

    saveHealthEvent(event) {
      const id = randomUUID();
      insertHealthEventStmt.run(
        id,
        event.ts,
        event.day,
        event.deviceId,
        event.type,
        event.ok ? 1 : 0,
        JSON.stringify(event.checks),
        event.gap === undefined ? null : JSON.stringify(event.gap),
      );
      return id;
    },

    listHealthEvents(limit = 50) {
      return (healthEventsStmt.all(limit) as Row[]).map(toHealthEvent);
    },

    saveReview(review) {
      saveReviewStmt.run(review.day, review.generatedAt, review.model, review.tokens, JSON.stringify(review.cards ?? null));
    },

    listAdminDays() {
      const cardCounts = new Map<string, number | 'unknown'>();
      // The card line (v0.1.6) may keep cards in their own table; when it does, its rows are the
      // truth for the count. Without that table the review's cards array is all there is.
      for (const row of cardsByDayStmt?.all() ?? []) {
        cardCounts.set(str(row, 'day'), num(row, 'cards'));
      }
      for (const row of reviewsStmt.all() as Row[]) {
        const day = str(row, 'day');
        if (cardCounts.has(day)) continue;
        let cards: unknown;
        try {
          cards = JSON.parse(String(row.cards)) as unknown;
        } catch {
          cardCounts.set(day, 'unknown');
          continue;
        }
        cardCounts.set(day, Array.isArray(cards) ? cards.length : 'unknown');
      }

      const starred = new Set((starredDaysStmt.all() as Row[]).map((row) => str(row, 'day')));
      return (adminDaysStmt.all() as Row[]).map((row) => ({
        day: str(row, 'day'),
        segmentCount: num(row, 'segment_count'),
        transcribed: num(row, 'transcribed_count'),
        failed: num(row, 'failed_count'),
        purged: num(row, 'purged_count'),
        recordedMs: num(row, 'recorded_ms'),
        cardCount: cardCounts.get(str(row, 'day')) ?? 0,
        feedbackCount: num(row, 'feedback_count'),
        starred: starred.has(str(row, 'day')),
      }));
    },

    saveTranscriptLines({ segmentId, day, provider, lines }) {
      db.exec('BEGIN');
      try {
        deleteTranscriptLinesStmt.run(segmentId, provider);
        for (const line of lines) {
          insertTranscriptLineStmt.run(segmentId, provider, day, line.offsetMs, line.endOffsetMs, line.text);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    listDayTranscriptLines(day, provider) {
      return (dayTranscriptLinesStmt.all(day, provider) as Row[]).map((row) => ({
        segmentId: str(row, 'segment_id'),
        offsetMs: num(row, 'offset_ms'),
        endOffsetMs: num(row, 'end_offset_ms'),
        text: str(row, 'text'),
      }));
    },

    saveJudgement(judgement) {
      saveJudgementStmt.run(
        judgement.day,
        judgement.segmentId,
        judgement.offsetMs,
        judgement.leftProvider,
        judgement.rightProvider,
        judgement.judgement,
        judgement.judgedAt,
      );
    },

    listDayJudgements(day) {
      return (dayJudgementsStmt.all(day) as Row[]).map((row) => ({
        day: str(row, 'day'),
        segmentId: str(row, 'segment_id'),
        offsetMs: num(row, 'offset_ms'),
        leftProvider: str(row, 'left_provider'),
        rightProvider: str(row, 'right_provider'),
        judgement: str(row, 'judgement') as AsrJudgement['judgement'],
        judgedAt: str(row, 'judged_at'),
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

    deleteDay(day) {
      const present = new Set((tablesStmt.all() as Row[]).map((row) => str(row, 'name')));
      const counts: Record<string, number> = {};
      db.exec('BEGIN');
      try {
        for (const table of DAY_TABLES) {
          if (!present.has(table)) continue;
          // The table names come from DAY_TABLES, never from the caller, so this stays parameterised.
          counts[table] = Number(db.prepare(`DELETE FROM ${table} WHERE day = ?`).run(day).changes);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return counts;
    },

    setDayStarred(day, starred) {
      setStarStmt.run(day, starred ? 1 : 0);
    },

    markDayDeleted(day, deletedAt) {
      markDeletedStmt.run(day, deletedAt);
    },

    getDeletedDay(day) {
      const row = deletedDayStmt.get(day) as Row | undefined;
      return row === undefined ? undefined : num(row, 'deleted_at');
    },

    clearDeletedDay(day) {
      clearDeletedStmt.run(day);
    },

    isDayStarred(day) {
      const row = starStmt.get(day) as Row | undefined;
      return row !== undefined && num(row, 'starred') === 1;
    },

    listStarredDays() {
      return (starredDaysStmt.all() as Row[]).map((row) => str(row, 'day'));
    },

    markDayAudioPurged(day) {
      return Number(markPurgedStmt.run(day).changes);
     },

    close() {
      db.close();
    },
  };
}
