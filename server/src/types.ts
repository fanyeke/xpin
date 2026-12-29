/** Domain shapes shared across modules. Mirrors docs/04 §3 "数据形状". */

/**
 * `purged` = the row keeps its transcript but the original audio was deleted by retention
 * (docs/04 §9.3). Everything that plays audio must treat it as gone, not as missing.
 */
export type SegmentState = 'received' | 'transcribing' | 'transcribed' | 'failed' | 'purged';
export type SegmentFormat = 'wav' | 'opus-webm' | 'm4a' | 'mp3' | 'flac' | 'other';
export type SegmentTrigger = 'continuous' | 'vad' | 'inbox' | 'upload';

export type SegmentRecord = {
  id: string;
  /** Local calendar day of `startedAt`; a segment crossing midnight belongs to the day it started. */
  day: string;
  startedAt: string;
  durationMs: number;
  format: SegmentFormat;
  sampleRate: number;
  trigger: SegmentTrigger;
  deviceId: string;
  /** Original file name, kept for provenance only. */
  sourceName: string;
  /** Phone reported reason for the silence right before this segment (docs/04 §3 SegmentMeta). */
  interruptionBefore?: 'call' | 'focus-loss' | 'pause' | 'app-killed' | 'none';
  /** Phone reported distance from the previous segment, in milliseconds. */
  prevGapMs?: number;
  state: SegmentState;
  /** Path of the 16 kHz mono WAV relative to the data directory. */
  path: string;
  error?: string;
};

export type Utterance = {
  id: string;
  day: string;
  start: string;
  end: string;
  text: string;
  segmentId: string;
  /** Playback offset inside the segment, in milliseconds (docs/04 §6.5). */
  offsetMs: number;
  asrProvider: string;
};

/** The three answers the quality dashboard accepts for one pair (docs/04 §6.7). */
export type Judgement = 'left' | 'right' | 'both-wrong';

/** One line of a provider's transcript kept for the comparison dashboard (docs/04 §6.7). */
export type TranscriptLine = { offsetMs: number; endOffsetMs: number; text: string };
export type StoredTranscriptLine = TranscriptLine & { segmentId: string };

export type AsrJudgement = {
  day: string;
  segmentId: string;
  offsetMs: number;
  leftProvider: string;
  rightProvider: string;
  judgement: Judgement;
  judgedAt: string;
};

export type Gap = {
  start: string;
  end: string;
  reason: string;
};

/**
 * One segment as the timeline shows it. `audioPurged` is derived from the segment state and is only
 * present once retention deleted the original audio, so a listener is told why playback is gone.
 */
export type TimelineSegment = SegmentRecord & { audioPurged?: true };

export type DayTimeline = {
  day: string;
  segments: TimelineSegment[];
  utterances: Utterance[];
  gaps: Gap[];
  stats: { recordedMs: number; gapMs: number; utteranceCount: number; chars: number };
};

export type CardFeedback = 'useful' | 'not_useful' | 'dont_show_again';

/** Where a card can be heard (docs/04 §3 Evidence). `start`/`end` come from segment + offset. */
export type CardEvidence = {
  start: string;
  end: string;
  segmentId: string;
  offsetMs: number;
  quote?: string;
};

/** A stored card (docs/04 §3 Card); `html` has already passed the allowlist sanitizer. */
export type CardRecord = {
  id: string;
  day: string;
  template: string;
  title: string;
  html: string;
  eventIds: string[];
  evidence: CardEvidence[];
  feedback: CardFeedback | null;
  createdAt: string;
  runId: number;
};

/** One feedback append (docs/04 §3 Feedback): `category` is the card template for aggregation. */
export type FeedbackRecord = {
  reviewId: string;
  cardId: string;
  day: string;
  value: CardFeedback;
  category: string;
  at: string;
};

/** A run is queued by the async generate endpoint, then runs to done or failed. */
export type RunStatus = 'queued' | 'running' | 'done' | 'failed';

/** Progress stage reported while a run is in flight; `done` marks a finished run. */
export type RunStage = 'queued' | 'summary' | 'extract' | 'cards' | 'memory' | 'done';

export type RunUsage = { promptTokens: number; completionTokens: number; totalTokens: number };

/** One model call inside a run: what it cost in time and tokens (docs/04 §7.9). */
export type RunCall = {
  stage: string;
  model: string;
  attempts: number;
  durationMs: number;
  /** `null` when the provider reported no usage: unknown, never a fabricated zero. */
  usage: RunUsage | null;
};

/** One Agent run (docs/04 §7.9): what it cost and whether it finished. */
export type RunRecord = {
  id?: number;
  day: string;
  started: string;
  finished: string | null;
  /** Total tokens; `null` when the provider reported none (unknown, not zero). */
  tokens: number | null;
  /** Cost in the configured currency unit; `null` when no price is configured. */
  cost: number | null;
  status: RunStatus;
  /** Last stage reached; `null` for a run written before stages existed. */
  stage: RunStage | null;
  error: string | null;
  /** Every model call of this run, in call order. */
  calls: RunCall[];
};
