import type { DaySummary } from '../db.ts';
import { groupByHour } from '../timeline/day-timeline.ts';
import type { DayTimeline, Gap, Utterance } from '../types.ts';

export type TimelinePageInput = {
  days: DaySummary[];
  timeline: DayTimeline | undefined;
  inboxPath: string;
};

const GAP_REASONS: Record<string, string> = {
  not_recorded: '没录到',
  asr_failed: '没转出来',
  call: '来电打断',
  pause: '已暂停',
  'focus-loss': '录音焦点丢失',
  'app-killed': 'App 被系统杀掉',
};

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
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

function renderLine(utterance: Utterance, purged: ReadonlySet<string>): string {
  const endMs = utterance.offsetMs + (Date.parse(utterance.end) - Date.parse(utterance.start));
  // Retention deleted this segment's original audio (docs/04 §9.3): the line stays readable, the
  // click says why there is nothing to play instead of failing silently on a 410.
  const gone = purged.has(utterance.segmentId);
  const attr = gone ? ' data-purged="1"' : '';
  const text = gone ? '<span class="purged-note">原音已清理</span>' : '';
  return `<button class="line${gone ? ' is-purged' : ''}" type="button" data-segment="${escapeHtml(utterance.segmentId)}" data-offset="${utterance.offsetMs}" data-end="${endMs}"${attr}><span class="time">${clock(utterance.start)}</span><span class="text">${escapeHtml(utterance.text)}</span>${text}</button>`;
}

function renderGap(gap: Gap): string {
  const label = GAP_REASONS[gap.reason] ?? gap.reason;
  return `<div class="gap"><span class="gap-time">${clock(gap.start)} – ${clock(gap.end)}</span><span class="gap-reason">${escapeHtml(label)}</span></div>`;
}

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
h1 {
  margin: 0;
  font-family: var(--serif);
  font-size: 1.5rem;
  font-weight: 600;
  letter-spacing: 0.08em;
}
.banner-sub { margin: 4px 0 0; color: var(--muted); font-family: var(--mono); font-size: 0.74rem; }
main { max-width: 860px; margin: 0 auto; padding: 0 24px 96px; }
.days { display: flex; gap: 8px; flex-wrap: wrap; padding: 24px 0 8px; }
.day {
  padding: 4px 14px;
  border-radius: 999px;
  background: var(--paper-sunken);
  color: var(--muted);
  font-family: var(--mono);
  font-size: 0.74rem;
  text-decoration: none;
}
.day[aria-current='page'] { background: var(--accent); color: var(--paper); }
.hour > h2 {
  margin: 32px 0 12px;
  font-family: var(--serif);
  font-size: 1.1rem;
  font-weight: 600;
  letter-spacing: 0.06em;
}
.line {
  display: flex;
  gap: 16px;
  width: 100%;
  margin: 8px 0;
  padding: 14px 18px;
  border: 0;
  border-radius: var(--radius-card);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 0.12s ease;
}
.line:hover { transform: translateY(-1px); }
.line.is-playing { box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.18); }
.line.is-purged { cursor: default; color: var(--muted); }
.purged-note { font-size: 0.7rem; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 0 8px; }
.line.is-playing .time { color: var(--accent); }
.time {
  flex: none;
  min-width: 68px;
  color: var(--muted);
  font-family: var(--mono);
  font-size: 0.74rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.75rem;
}
.text { flex: 1; }
.gap {
  display: flex;
  gap: 16px;
  align-items: baseline;
  margin: 8px 0;
  padding: 10px 18px;
  border-radius: var(--radius-card);
  background: var(--paper-sunken);
  color: var(--muted);
}
.gap-time { font-family: var(--mono); font-size: 0.74rem; font-variant-numeric: tabular-nums; }
.gap-reason { font-size: 0.8125rem; }
.empty {
  margin: 40px 0;
  padding: 24px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
}
.empty h2 { margin: 0 0 8px; font-family: var(--serif); font-size: 1.1rem; font-weight: 600; }
.empty code { font-family: var(--mono); font-size: 0.8125rem; overflow-wrap: anywhere; }
`;

const SCRIPT = `
(function () {
  var player = document.getElementById('player');
  var stopAt = Infinity;
  var active = null;

  player.addEventListener('timeupdate', function () {
    if (player.currentTime >= stopAt) {
      player.pause();
      stopAt = Infinity;
    }
  });

  document.addEventListener('click', function (event) {
    var line = event.target && event.target.closest ? event.target.closest('.line') : null;
    if (!line) return;
    // The original audio of this line was deleted by retention: nothing to play.
    if (line.dataset.purged === '1') return;
    var url = '/v1/audio/' + encodeURIComponent(line.dataset.segment);
    var from = Number(line.dataset.offset) / 1000;
    stopAt = Number(line.dataset.end) / 1000;
    if (active) active.classList.remove('is-playing');
    active = line;
    line.classList.add('is-playing');

    if (player.getAttribute('data-url') !== url) {
      player.setAttribute('data-url', url);
      player.src = url;
      // Seeking has to wait for the duration; the seek target is remembered per source.
      player.addEventListener('loadedmetadata', function () {
        // A faster click on another segment may have replaced the source in the meantime.
        if (player.getAttribute('data-url') === url) player.currentTime = from;
      }, { once: true });
    }
    if (player.readyState >= 1) player.currentTime = from;

    // play() runs inside the click, so browsers allow it as a user gesture; a promise rejected
    // by the autoplay policy is swallowed instead of throwing at the user.
    var started = player.play();
    if (started && started.catch) started.catch(function () {});
  });
})();
`;

function renderDays(days: DaySummary[], current: string | undefined): string {
  if (days.length === 0) return '';
  const links = days
    .map((summary) => {
      const currentAttr = summary.day === current ? ' aria-current="page"' : '';
      return `<a class="day" href="/?day=${encodeURIComponent(summary.day)}"${currentAttr}>${escapeHtml(summary.day)}</a>`;
    })
    .join('');
  return `<nav class="days" aria-label="按天切换">${links}</nav>`;
}

function renderSpine(timeline: DayTimeline): string {
  type Item = { at: number; html: string };
  const hours = new Map<number, Item[]>();
  const add = (hour: number, item: Item): void => {
    const bucket = hours.get(hour);
    if (bucket) bucket.push(item);
    else hours.set(hour, [item]);
  };

  const purged = new Set(timeline.segments.filter((segment) => segment.audioPurged === true).map((segment) => segment.id));
  for (const group of groupByHour(timeline.utterances)) {
    for (const utterance of group.utterances) {
      add(group.hour, { at: Date.parse(utterance.start), html: renderLine(utterance, purged) });
    }
  }
  for (const gap of timeline.gaps) {
    add(new Date(gap.start).getHours(), { at: Date.parse(gap.start), html: renderGap(gap) });
  }

  return [...hours.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, items]) => {
      const body = items
        .sort((a, b) => a.at - b.at)
        .map((item) => item.html)
        .join('');
      return `<section class="hour"><h2>${hour} 时</h2>${body}</section>`;
    })
    .join('');
}

function renderSummary(timeline: DayTimeline): string {
  const { stats } = timeline;
  return `${timeline.day} · 已录 ${formatDuration(stats.recordedMs)} · ${stats.utteranceCount} 句 · 缺口 ${formatDuration(stats.gapMs)}`;
}

/** Server rendered timeline page (docs/04 §8.1) using the xpin paper and ink tokens. */
export function renderTimelinePage(input: TimelinePageInput): string {
  const { timeline, days, inboxPath } = input;
  const title = timeline === undefined ? '时间轴' : `时间轴 · ${timeline.day}`;
  const subtitle = timeline === undefined ? '' : renderSummary(timeline);

  let body: string;
  if (timeline === undefined) {
    body =
      days.length === 0
        ? `<section class="empty"><h2>还没有收到音频</h2><p>把 wav、m4a、mp3 或 flac 文件放进 <code>${escapeHtml(inboxPath)}</code>，几秒后这里会出现带时间戳的文字。</p></section>`
        : `<section class="empty"><h2>这一天没有音频</h2><p>选上面其他日期，或者把音频放进 <code>${escapeHtml(inboxPath)}</code>。</p></section>`;
  } else {
    body = renderSpine(timeline);
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<header class="banner"><div class="banner-inner"><h1>时间轴</h1>${subtitle === '' ? '' : `<p class="banner-sub">${escapeHtml(subtitle)}</p>`}</div></header>
<main>
${renderDays(days, timeline?.day)}
${body}
</main>
<audio id="player" preload="metadata"></audio>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
