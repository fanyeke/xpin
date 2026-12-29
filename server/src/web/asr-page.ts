import { pairKey, type ComparisonPair, type Tally } from '../asr/quality.ts';
import type { Judgement } from '../types.ts';

export type AsrPageInput = {
  day: string | undefined;
  days: string[];
  pairs: ComparisonPair[];
  tally: Tally;
  leftProvider: string;
  rightProvider: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clock(offsetMs: number): string {
  const total = Math.round(offsetMs / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const BUTTONS: { judgement: Judgement; label: string }[] = [
  { judgement: 'left', label: '左对' },
  { judgement: 'right', label: '右对' },
  { judgement: 'both-wrong', label: '都错' },
];

const STYLES = `
:root {
  --paper: oklch(0.975 0.012 85);
  --paper-raised: oklch(0.99 0.004 85);
  --paper-sunken: oklch(0.945 0.016 85);
  --ink: oklch(0.22 0.03 270);
  --muted: oklch(0.52 0.03 270);
  --line: oklch(0.87 0.02 85);
  --accent: oklch(0.58 0.16 25);
  --glow: oklch(0.65 0.14 320 / 0.45);
  --serif: 'Noto Serif SC','Songti SC',serif;
  --sans: 'PingFang SC','Noto Sans SC',system-ui,sans-serif;
  --mono: 'JetBrains Mono','SF Mono',ui-monospace,monospace;
  --radius-card: 20px;
  --radius-sheet: 28px;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 0.9375rem;
  line-height: 1.75;
}
.banner {
  height: 190px;
  padding: 0 24px;
  display: flex;
  align-items: flex-end;
  background: radial-gradient(120% 160% at 20% 0%, var(--glow), transparent 70%), var(--paper-sunken);
  border-bottom: 1px solid var(--line);
}
.banner-inner { padding-bottom: 20px; }
h1 { margin: 0; font-family: var(--serif); font-size: 1.5rem; font-weight: 600; letter-spacing: 0.08em; }
.banner-sub { margin: 4px 0 0; color: var(--muted); font-family: var(--mono); font-size: 0.74rem; }
main { max-width: 980px; margin: 0 auto; padding: 24px 24px 96px; }
.days { display: flex; gap: 8px; flex-wrap: wrap; padding: 16px 0 8px; }
.day { padding: 4px 14px; border-radius: 999px; background: var(--paper-sunken); color: var(--muted); font-family: var(--mono); font-size: 0.74rem; text-decoration: none; }
.day[aria-current='page'] { background: var(--accent); color: var(--paper); }
.tally {
  display: flex;
  gap: 24px;
  flex-wrap: wrap;
  margin: 16px 0 8px;
  padding: 16px 20px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
  font-variant-numeric: tabular-nums;
}
.tally b { font-family: var(--serif); font-size: 1.35rem; font-weight: 600; }
.tally span { color: var(--muted); font-size: 0.8125rem; }
.pair {
  margin: 12px 0;
  padding: 16px 20px;
  border-radius: var(--radius-card);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
}
.pair-head { color: var(--muted); font-family: var(--mono); font-size: 0.74rem; margin-bottom: 8px; }
.sides { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
@media (max-width: 640px) { .sides { grid-template-columns: 1fr; } }
.side { padding: 10px 14px; border-radius: 14px; background: var(--paper-sunken); }
.side-label { color: var(--muted); font-family: var(--mono); font-size: 0.7rem; }
.side-text { min-height: 1.75rem; }
.buttons { display: flex; gap: 8px; margin-top: 12px; }
button {
  flex: 1;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
  color: var(--ink);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
button:hover { border-color: var(--accent); color: var(--accent); }
button.is-chosen { background: var(--accent); border-color: var(--accent); color: var(--paper); }
.empty {
  margin: 32px 0;
  padding: 24px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
}
.empty h2 { margin: 0 0 8px; font-family: var(--serif); font-size: 1.1rem; font-weight: 600; }
`;

function renderDays(days: string[], current: string | undefined): string {
  if (days.length === 0) return '';
  const links = days
    .map((day) => {
      const currentAttr = day === current ? ' aria-current="page"' : '';
      return `<a class="day" href="/admin/asr?day=${encodeURIComponent(day)}"${currentAttr}>${escapeHtml(day)}</a>`;
    })
    .join('');
  return `<nav class="days" aria-label="按天切换">${links}</nav>`;
}

function renderPair(day: string, pair: ComparisonPair, leftProvider: string, rightProvider: string): string {
  const buttons = BUTTONS.map(({ judgement, label }) => {
    const chosen = pair.judgement === judgement ? ' is-chosen' : '';
    const pressed = pair.judgement === judgement ? 'true' : 'false';
    return `<button type="submit" class="${chosen.trim()}" data-judgement="${judgement}" aria-pressed="${pressed}">${label}</button>`;
  }).join('');

  return `<article class="pair" data-pair="${escapeHtml(pairKey(pair.segmentId, pair.offsetMs))}" data-offset="${pair.offsetMs}">
<p class="pair-head">${escapeHtml(day)} · ${clock(pair.offsetMs)} · ${escapeHtml(pair.segmentId)}</p>
<div class="sides">
<div class="side" data-side="left"><span class="side-label">${escapeHtml(leftProvider)}</span><div class="side-text">${escapeHtml(pair.leftText)}</div></div>
<div class="side" data-side="right"><span class="side-label">${escapeHtml(rightProvider)}</span><div class="side-text">${pair.rightText === '' ? '（没有对应句子）' : escapeHtml(pair.rightText)}</div></div>
</div>
<form method="post" action="/admin/asr/judge">
<input type="hidden" name="day" value="${escapeHtml(day)}">
<input type="hidden" name="segmentId" value="${escapeHtml(pair.segmentId)}">
<input type="hidden" name="offsetMs" value="${pair.offsetMs}">
<div class="buttons">${buttons}</div>
</form>
</article>`;
}

/** The transcription quality dashboard (docs/04 §6.7): 20 sentences, both providers, three buttons. */
export function renderAsrPage(input: AsrPageInput): string {
  const { day, pairs, tally } = input;
  const subtitle = day === undefined ? '' : `${day} · 抽 ${pairs.length} 句对照`;

  let body: string;
  if (day === undefined || pairs.length === 0) {
    body = `<section class="empty"><h2>还没有可对照的句子</h2><p>先让这一天有转写结果；想让两家并排，用 <code>curl -X POST ${day === undefined ? '<服务器地址>' : '/admin/asr/compare?day=' + encodeURIComponent(day)}</code> 跑一次对照。</p></section>`;
  } else {
    body = `<section class="tally" data-left-correct="${tally.left}" data-right-correct="${tally.right}" data-both-wrong="${tally.bothWrong}" data-judged="${tally.total}">
<div><b data-count="left">${tally.left}</b> <span>${escapeHtml(input.leftProvider)} 对</span></div>
<div><b data-count="right">${tally.right}</b> <span>${escapeHtml(input.rightProvider)} 对</span></div>
<div><b data-count="both-wrong">${tally.bothWrong}</b> <span>都错</span></div>
<div><b>${tally.total}</b> <span>已判</span></div>
</section>
${pairs.map((pair) => renderPair(day, pair, input.leftProvider, input.rightProvider)).join('\n')}`;
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>转写质量${day === undefined ? '' : ` · ${escapeHtml(day)}`}</title>
<style>${STYLES}</style>
</head>
<body>
<header class="banner"><div class="banner-inner"><h1>转写质量</h1>${subtitle === '' ? '' : `<p class="banner-sub">${escapeHtml(subtitle)}</p>`}</div></header>
<main>
${renderDays(input.days, day)}
${body}
</main>
</body>
</html>
`;
}
