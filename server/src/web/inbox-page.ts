/**
 * The inbox page (docs/04 §8.2): cover banner, three column masonry, and one fixed shell per card.
 * The shell — template label, time, listen button, feedback — is ours; only the body html comes from
 * the Agent, and it already passed the allowlist sanitizer before it was stored.
 */

import type { DaySummary } from '../db.ts';
import type { CardFeedback, CardRecord, RunRecord } from '../types.ts';
import type { Theme } from './theme.ts';

export type InboxFilter = 'all' | 'feedback';

export type InboxPageInput = {
  day: string;
  cards: CardRecord[];
  days: DaySummary[];
  theme: Theme;
  filter: InboxFilter;
  /** The runs of this day; the page shows their token and time subtotal at the bottom. */
  runs?: RunRecord[];
};

const TEMPLATE_LABELS: Record<string, string> = {
  day: '今天的一天',
  event: '发生了什么',
  pattern: '值得注意的模式',
  question: '给你的问题',
  suggestion: '建议',
  quote: '今天的一句话',
};

const FEEDBACK_LABELS: Array<{ value: CardFeedback; label: string }> = [
  { value: 'useful', label: '有用' },
  { value: 'not_useful', label: '没用' },
  { value: 'dont_show_again', label: '不再推' },
];

const PLAY_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2l7 4-7 4z" fill="currentColor"/></svg>';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clock(iso: string): string {
  const date = new Date(iso);
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':');
}

function offsetLabel(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function dayTitle(day: string): string {
  const [, month, date] = day.split('-');
  return `${Number(month)} 月 ${Number(date)} 日的收件箱`;
}

function dotVar(template: string): string {
  if (template === 'pattern') return 'var(--accent2)';
  if (template === 'question' || template === 'suggestion') return 'var(--accent3)';
  return 'var(--accent)';
}

/** Evidence window in milliseconds, derived from start/end so the shell only needs the two stamps. */
function playWindow(card: CardRecord, index: number): { segmentId: string; offsetMs: number; endMs: number } | undefined {
  const evidence = card.evidence[index];
  if (evidence === undefined) return undefined;
  const duration = Math.max(1000, Date.parse(evidence.end) - Date.parse(evidence.start));
  return { segmentId: evidence.segmentId, offsetMs: evidence.offsetMs, endMs: evidence.offsetMs + duration };
}

function renderWhen(card: CardRecord): string {
  const first = card.evidence[0];
  const last = card.evidence[card.evidence.length - 1];
  if (first === undefined) return '';
  if (card.evidence.length === 1 || last === undefined) return clock(first.start);
  return `${clock(first.start)} 至 ${clock(last.end)}`;
}

function renderEvidenceLabel(card: CardRecord): string {
  const first = card.evidence[0];
  if (first === undefined) return '';
  const short = first.segmentId.slice(-4);
  const count = card.evidence.length > 1 ? `${card.evidence.length} 段证据 · ` : '';
  return `${count}片段 ${short} · ${offsetLabel(first.offsetMs)}`;
}

function renderFooter(card: CardRecord): string {
  const buttons = card.evidence
    .map((_evidence, index) => {
      const window = playWindow(card, index);
      if (window === undefined) return '';
      return `<button class="play" type="button" aria-label="听原音" data-segment="${escapeHtml(window.segmentId)}" data-offset="${window.offsetMs}" data-end="${window.endMs}">${PLAY_ICON}</button>`;
    })
    .join('');

  const feedback =
    card.feedback === null
      ? `<span class="fb">${FEEDBACK_LABELS.map(
          (item) => `<a href="#" data-card="${escapeHtml(card.id)}" data-feedback="${item.value}">${item.label}</a>`,
        ).join('')}</span>`
      : '<span class="fb"><span class="on">已记下</span></span>';

  return `<footer>${buttons}<span class="ev">${escapeHtml(renderEvidenceLabel(card))}</span>${feedback}</footer>`;
}

function renderCard(card: CardRecord): string {
  const label = TEMPLATE_LABELS[card.template] ?? card.template;
  return `<article class="card ${escapeHtml(card.template)}" data-card="${escapeHtml(card.id)}" aria-label="${escapeHtml(card.title)}">
<header><i style="background:${dotVar(card.template)}"></i><span>${escapeHtml(label)}</span><span class="when">${escapeHtml(renderWhen(card))}</span></header>
${card.html}
${renderFooter(card)}
</article>`;
}

/** docs/04 §7.9 cost subtotal: unknown tokens are reported as unknown, never as zero. */
function renderCost(runs: RunRecord[] | undefined): string {
  if (runs === undefined || runs.length === 0) return '';
  const unknown = runs.filter((run) => run.tokens === null).length;
  const tokens = runs.reduce((sum, run) => sum + (run.tokens ?? 0), 0);
  const tokenLabel =
    unknown === runs.length ? 'tokens 未知' : unknown > 0 ? `${tokens} tokens（另有 ${unknown} 次未报 token）` : `${tokens} tokens`;
  const durationMs = runs.reduce((sum, run) => {
    const end = run.finished === null ? Date.parse(run.started) : Date.parse(run.finished);
    return sum + Math.max(0, end - Date.parse(run.started));
  }, 0);
  const seconds = Math.round(durationMs / 1000);
  return `<footer class="cost">这一天生成过 ${runs.length} 次 · 合计 ${tokenLabel} · 用时 ${seconds} 秒</footer>`;
}

function renderDays(days: DaySummary[], current: string): string {
  if (days.length === 0) return '';
  const links = days
    .map((summary) => {
      const currentAttr = summary.day === current ? ' aria-current="page"' : '';
      return `<a class="day" href="/inbox/${encodeURIComponent(summary.day)}"${currentAttr}>${escapeHtml(summary.day)}</a>`;
    })
    .join('');
  return `<nav class="days" aria-label="按天切换">${links}<a class="day" href="/?day=${encodeURIComponent(current)}">看这天的转写</a></nav>`;
}

const STYLES = `
:root{
  --card:oklch(0.99 0.004 85);--nav-line:oklch(1 0 0/.4);
  --shadow-card:0 8px 24px oklch(0.3 0.05 262/.1);--scrim:oklch(0.1 0.02 270/.5);--scrim-text:oklch(0.1 0.02 270/.6);
  --serif:'Noto Serif SC','Songti SC','Source Serif 4',serif;--sans:'PingFang SC','Noto Sans SC',system-ui,sans-serif;--mono:'JetBrains Mono','SF Mono',ui-monospace,monospace;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:0.9375rem;line-height:1.6;-webkit-font-smoothing:antialiased}
.band{height:170px;position:relative;overflow:hidden}
.band img.cover{width:100%;height:100%;object-fit:cover;object-position:50% 0%;display:block;background:var(--paper2)}
.band::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,var(--scrim),transparent 30%,transparent 55%,var(--paper) 92%)}
.band h2{position:absolute;left:32px;top:22px;margin:0;font:600 1.6rem var(--serif);color:var(--onCover);text-shadow:0 2px 18px var(--scrim-text)}
.band .nav{position:absolute;right:32px;top:26px;display:flex;gap:6px}
.band .nav a,.band .nav span{padding:4px 10px;border-radius:999px;font:500 0.72rem var(--mono);color:var(--ink);background:color-mix(in oklch,var(--paper) 60%,transparent);backdrop-filter:blur(12px);border:1px solid var(--nav-line);text-decoration:none}
.band .nav .on{background:var(--accent);color:var(--paper);border-color:var(--accent)}
.days{display:flex;gap:8px;flex-wrap:wrap;padding:16px 32px 0}
.day{padding:4px 14px;border-radius:999px;background:var(--paper2);color:var(--muted);font-family:var(--mono);font-size:0.74rem;text-decoration:none}
.day[aria-current='page']{background:var(--accent);color:var(--paper)}
.grid-cards{columns:3;column-gap:16px;padding:14px 32px 24px}
.grid-cards .card{break-inside:avoid;margin:0 0 16px}
.cost{margin:0 32px 28px;padding:10px 16px;border-radius:999px;background:var(--paper2);color:var(--muted);font:500 0.72rem var(--mono);text-align:center;font-variant-numeric:tabular-nums}
.empty{margin:32px;padding:24px;border-radius:28px;background:var(--card);box-shadow:var(--shadow-card)}
.empty h3{margin:0 0 8px;font:600 1.1rem var(--serif)}
.empty p{margin:0 0 12px;color:var(--muted);font-size:0.85rem}
.card{background:var(--card);border-radius:20px;padding:16px 18px 14px;box-shadow:var(--shadow-card);display:flex;flex-direction:column;gap:10px;margin-top:10px}
.card header{display:flex;align-items:center;gap:8px;font:500 0.72rem var(--mono);color:var(--muted)}
.card header i{width:8px;height:8px;border-radius:99px;background:var(--accent)}
.card header .when{margin-left:auto;font-variant-numeric:tabular-nums}
.card h4{margin:0;font:600 1.1rem var(--serif);line-height:1.4}
.card p{margin:0;font-size:0.9rem;line-height:1.7}
.card blockquote{margin:0;padding:12px 14px;border-radius:14px;background:var(--paper2);font-family:var(--serif);font-size:1rem;line-height:1.7}
.card blockquote.big{font-size:1.35rem;padding:18px 16px;text-align:center}
.card .ctx{color:var(--muted);font-size:0.82rem}
.card footer{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:auto;padding-top:10px;border-top:1px solid var(--line)}
.play{width:28px;height:28px;border-radius:99px;background:var(--accent);color:var(--paper);display:grid;place-items:center;flex:none;border:0;cursor:pointer;padding:0}
.play svg{width:10px;height:10px}
.card footer .ev{font:500 0.72rem var(--mono);color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.card footer .fb{margin-left:auto;display:flex;gap:12px}
.card footer .fb a{font:600 0.8rem var(--sans);color:var(--accent);text-decoration:underline;text-underline-offset:4px;cursor:pointer}
.card footer .fb .on{font:600 0.8rem var(--sans);color:var(--muted);text-decoration:none}
.tl{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.tl li{display:grid;grid-template-columns:44px 1fr;gap:10px;font-size:0.88rem}
.tl time{font:500 0.74rem var(--mono);color:var(--muted);font-variant-numeric:tabular-nums;padding-top:3px}
.tl li b{font-weight:600}
.bars{display:flex;align-items:flex-end;gap:6px;height:70px;margin:6px 0 2px}
.bars span,.bars i{flex:1;border-radius:6px 6px 2px 2px;background:var(--paper2)}
.bars .hot{background:var(--accent2)}
.bars+small{color:var(--muted);font-size:0.72rem;font-family:var(--mono)}
.chips{display:flex;gap:8px;flex-wrap:wrap}
.chips span{padding:8px 14px;border-radius:999px;border:1px solid var(--line);font-size:0.85rem;font-weight:600;color:var(--ink)}
.q{font-family:var(--serif);font-size:1.3rem;line-height:1.5;font-weight:600}
.mini{height:34px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);font:600 0.8rem var(--sans);cursor:pointer;color:var(--ink);align-self:flex-start}
@media (max-width:760px){
  .band h2{left:18px;font-size:1.25rem}
  .band .nav{right:18px}
  .days{padding:12px 18px 0}
  .grid-cards{columns:1;padding:14px 18px 24px}
}
`;

const SCRIPT = `
(function () {
  var player = document.getElementById('player');
  var stopAt = Infinity;

  player.addEventListener('timeupdate', function () {
    if (player.currentTime >= stopAt) {
      player.pause();
      stopAt = Infinity;
    }
  });

  function play(button) {
    var url = '/v1/audio/' + encodeURIComponent(button.dataset.segment);
    var from = Number(button.dataset.offset) / 1000;
    stopAt = Number(button.dataset.end) / 1000;
    if (player.getAttribute('data-url') !== url) {
      player.setAttribute('data-url', url);
      player.src = url;
      player.addEventListener('loadedmetadata', function () {
        if (player.getAttribute('data-url') === url) player.currentTime = from;
      }, { once: true });
    }
    if (player.readyState >= 1) player.currentTime = from;
    var started = player.play();
    if (started && started.catch) started.catch(function () {});
  }

  function noted(card) {
    var fb = card.querySelector('.fb');
    if (fb) fb.innerHTML = '<span class="on">已记下</span>';
  }

  function sendFeedback(link) {
    var card = link.closest('.card');
    fetch('/v1/cards/' + encodeURIComponent(link.dataset.card) + '/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback: link.dataset.feedback })
    }).then(function (response) {
      if (response.ok) noted(card);
    }).catch(function () {});
  }

  var STAGE_TEXT = {
    queued: '排队中…',
    summary: '在写小时摘要…',
    extract: '在抽事件…',
    cards: '在写卡片…',
    memory: '在整理记忆…',
    done: '写好了，正在刷新…'
  };

  function poll(runId, button) {
    fetch('/v1/runs/' + encodeURIComponent(runId)).then(function (response) {
      if (!response.ok) throw new Error('http ' + response.status);
      return response.json();
    }).then(function (body) {
      var run = body && body.run;
      if (!run) throw new Error('no run');
      if (run.status === 'done') {
        button.textContent = STAGE_TEXT.done;
        location.reload();
        return;
      }
      if (run.status === 'failed') {
        button.disabled = false;
        button.textContent = '没写成，再试一次';
        return;
      }
      button.textContent = STAGE_TEXT[run.stage] || STAGE_TEXT.queued;
      setTimeout(function () { poll(runId, button); }, 1000);
    }).catch(function () {
      setTimeout(function () { poll(runId, button); }, 2000);
    });
  }

  function generate(button) {
    button.disabled = true;
    button.textContent = STAGE_TEXT.queued;
    fetch(button.dataset.generate, { method: 'POST' }).then(function (response) {
      if (response.status === 409) {
        return response.json().then(function (body) {
          if (body && body.error === 'already_generated') {
            location.reload();
            return;
          }
          throw new Error(body && body.error);
        });
      }
      if (!response.ok) throw new Error('http ' + response.status);
      return response.json().then(function (body) { poll(body.runId, button); });
    }).catch(function () {
      button.disabled = false;
      button.textContent = '再试一次';
    });
  }

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var playButton = target.closest('.play');
    if (playButton) { play(playButton); return; }
    var feedback = target.closest('[data-feedback]');
    if (feedback) { event.preventDefault(); sendFeedback(feedback); return; }
    var generateButton = target.closest('[data-generate]');
    if (generateButton) generate(generateButton);
  });
})();
`;

function themeStyle(theme: Theme): string {
  return `:root{--paper:${theme.paper};--paper2:${theme.paper2};--ink:${theme.ink};--muted:${theme.muted};--line:${theme.line};--accent:${theme.accent};--accent2:${theme.accent2};--accent3:${theme.accent3};--onCover:${theme.onCover};--glow:${theme.glow}}`;
}

/** Server rendered inbox page (docs/04 §8.2). */
export function renderInboxPage(input: InboxPageInput): string {
  const { day, theme, days } = input;
  const noted = input.cards.filter((card) => card.feedback !== null).length;
  const shown = input.filter === 'feedback' ? input.cards.filter((card) => card.feedback !== null) : input.cards;
  const query = (filter: InboxFilter): string => {
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (theme.id !== 'hoshizora') params.set('theme', theme.id);
    const suffix = params.toString();
    return suffix === '' ? '' : `?${suffix}`;
  };

  const body =
    shown.length === 0
      ? input.cards.length === 0
        ? `<section class="empty"><h3>这一天还没有卡片</h3><p>点一下，模型会读这天的转写，抽出事件，写成卡片。</p><button class="mini" type="button" data-generate="/v1/inbox/${encodeURIComponent(day)}/generate">生成这一天的卡片</button></section>`
        : '<section class="empty"><h3>还没有打过分</h3><p>换回「全部」看这一天的所有卡片。</p></section>'
      : shown.map(renderCard).join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(dayTitle(day))}</title>
<style>${themeStyle(theme)}${STYLES}</style>
</head>
<body>
<div class="band">
  <img class="cover" src="/themes/${escapeHtml(theme.cover)}" alt="">
  <h2>${escapeHtml(dayTitle(day))}</h2>
  <div class="nav"><span class="on">${input.cards.length} 张</span><a href="/inbox/${encodeURIComponent(day)}${query('all')}"${input.filter === 'all' ? ' class="on"' : ''}>全部</a><a href="/inbox/${encodeURIComponent(day)}${query('feedback')}"${input.filter === 'feedback' ? ' class="on"' : ''}>已反馈 ${noted}</a></div>
</div>
${renderDays(days, day)}
<div class="grid-cards">
${body}
</div>
${renderCost(input.runs)}
<audio id="player" preload="metadata"></audio>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
