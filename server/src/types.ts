/** Domain shapes shared across modules. Mirrors docs/04 §3 "数据形状". */

/**
 * One transcribed line, anchored on the wall clock. `offsetMs` is the playback offset inside the
 * segment and `asrProvider` names the backend that produced the text (docs/04 §6.2, §6.5).
 */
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
