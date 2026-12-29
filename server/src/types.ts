/** Domain shapes shared across modules. Mirrors docs/04 §3 "数据形状". */

export type SegmentState = 'received' | 'transcribing' | 'transcribed' | 'failed';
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

export type DayTimeline = {
  day: string;
  segments: SegmentRecord[];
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

export type RunStatus = 'running' | 'ok' | 'failed';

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
  error: string | null;
};
