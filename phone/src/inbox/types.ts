/** Domain types of the inbox (docs/04 §3 Card / CardTemplate / Evidence). */

export type CardTemplate = 'day' | 'event' | 'pattern' | 'question' | 'suggestion' | 'quote';

export type FeedbackValue = 'useful' | 'not_useful' | 'dont_show_again';

export type Evidence = {
  /** Absolute time of the first playable millisecond (ISO 8601). */
  start: string;
  /** Absolute time where playback stops (ISO 8601). */
  end: string;
  segmentId: string;
  /** Offset inside the segment WAV where playback starts. */
  offsetMs: number;
  /** Present when the computer sends an explicit length; otherwise derived from start/end. */
  durationMs?: number;
  quote?: string;
};

export type Card = {
  id: string;
  day: string;
  template: CardTemplate | string;
  title: string;
  html: string;
  evidence: Evidence[];
  eventIds?: string[];
  /** Extra class names the Agent declares for a template of its own (docs/04 §7.4a). */
  classes?: string[];
  feedback: FeedbackValue | null;
  createdAt?: string;
  runId?: number;
};

/** Direction of a swipe: the deck maps it to a feedback value. */
export type SwipeDirection = 'left' | 'right' | 'dont';
