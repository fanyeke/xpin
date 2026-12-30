/** Labels of the native card shell (design/index.html `.card header`, `.card footer`). */

import type {Card, Evidence} from './types';

const TEMPLATE_LABELS: Record<string, string> = {
  day: '今天的一天',
  event: '发生了什么',
  pattern: '值得注意的模式',
  question: '给你的问题',
  suggestion: '建议',
  quote: '今天的一句话',
};

const DEFAULT_EVIDENCE_MS = 15_000;

export function templateLabel(template: string): string {
  return TEMPLATE_LABELS[template] ?? '卡片';
}

/** Marker dot colour: 事件绯红、模式青、问题与建议杏 (design/DESIGN.md「收件箱与卡片」). */
export function templateAccent(template: string): 'accent' | 'accent2' | 'accent3' {
  if (template === 'pattern') return 'accent2';
  if (template === 'question' || template === 'suggestion') return 'accent3';
  return 'accent';
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function hhmm(iso: string): string | null {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  const date = new Date(parsed);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function dayParts(day: string): {month: number; date: number} | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  return {month: Number(match[2]), date: Number(match[3])};
}

/** Top-right time of the card: the evidence window for an event, otherwise the starting time. */
export function cardWhen(card: Card): string {
  const parts = dayParts(card.day);
  const dayLabel = parts === null ? card.day : `${parts.month} 月 ${parts.date} 日`;
  if (card.template === 'day') return dayLabel;
  if (card.template === 'pattern') {
    return parts === null ? dayLabel : `${pad2(parts.month)}-${pad2(parts.date)} 前后`;
  }

  const first = card.evidence[0];
  if (first === undefined) return dayLabel;
  const start = hhmm(first.start);
  if (start === null) return dayLabel;
  if (card.template === 'event') {
    const end = hhmm(first.end);
    if (end !== null && end !== start) return `${start} 至 ${end}`;
  }
  return start;
}

/** Playback length of an evidence window; explicit `durationMs` wins, then `end - start`. */
export function evidenceDurationMs(evidence: Evidence): number {
  if (
    typeof evidence.durationMs === 'number' &&
    Number.isFinite(evidence.durationMs) &&
    evidence.durationMs > 0
  ) {
    return Math.floor(evidence.durationMs);
  }
  const start = Date.parse(evidence.start);
  const end = Date.parse(evidence.end);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) return end - start;
  return DEFAULT_EVIDENCE_MS;
}

function mmss(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${pad2(totalSeconds % 60)}`;
}

/** Segment ids are long (`<deviceId>-<bootSeq>-<seq>`); the footer only shows the head of one. */
const SEGMENT_ID_HEAD = 8;

function shortSegmentId(segmentId: string): string {
  return segmentId.length > SEGMENT_ID_HEAD
    ? `${segmentId.slice(0, SEGMENT_ID_HEAD)}…`
    : segmentId;
}

/** Footer evidence label: `片段 a3f2 · 0:48`; long ids keep their first eight characters. */
export function evidenceLabel(card: Card): string {
  const first = card.evidence[0];
  if (first === undefined) return '没有出处';
  return `片段 ${shortSegmentId(first.segmentId)} · ${mmss(evidenceDurationMs(first))}`;
}

/** Compact feedback wording shared by the deck buttons and the feed rows. */
export function feedbackLabel(value: string | null): string {
  switch (value) {
    case 'useful':
      return '有用';
    case 'not_useful':
      return '没用';
    case 'dont_show_again':
      return '不再推';
    default:
      return '';
  }
}
