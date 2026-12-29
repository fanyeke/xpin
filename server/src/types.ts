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
