import type { DayAdminSummary } from '../db.ts';

export type AdminPageInput = {
  /** One row per day, newest first. */
  days: (DayAdminSummary & { bytes: number | undefined })[];
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function humanBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '读不出';
  if (bytes < 1024) return `${bytes} B`;
  const mb = bytes / 1024 / 1024;
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${mb.toFixed(1)} MB`;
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
h1 { margin: 0; font-family: var(--serif); font-size: 1.5rem; font-weight: 600; letter-spacing: 0.08em; }
.banner-sub { margin: 4px 0 0; color: var(--muted); font-family: var(--mono); font-size: 0.74rem; }
main { max-width: 900px; margin: 0 auto; padding: 24px 24px 96px; }
.sheet {
  padding: 8px 20px 20px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
  overflow-x: auto;
}
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 10px 12px; text-align: right; border-bottom: 1px solid var(--line); }
th { color: var(--muted); font-size: 0.75rem; font-weight: 500; letter-spacing: 0.04em; }
th:first-child, td:first-child { text-align: left; }
tr:last-child td { border-bottom: 0; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
a.day { font-family: var(--mono); font-size: 0.8125rem; }
.links { display: flex; gap: 12px; font-size: 0.75rem; }
.empty {
  margin: 32px 0;
  padding: 24px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
}
.empty h2 { margin: 0 0 8px; font-family: var(--serif); font-size: 1.1rem; font-weight: 600; }
.muted { color: var(--muted); font-size: 0.8125rem; }
`;

/** One row per day: what arrived, what came out, how many cards, how much disk it takes (docs/04 §8.5). */
export function renderAdminPage(input: AdminPageInput): string {
  const rows = input.days
    .map(
      (day) => `<tr data-day="${escapeHtml(day.day)}" data-received="${day.segmentCount}" data-transcribed="${day.transcribed}" data-failed="${day.failed}" data-cards="${escapeHtml(String(day.cardCount))}" data-bytes="${day.bytes ?? ''}">
<td><a class="day" href="/?day=${encodeURIComponent(day.day)}">${escapeHtml(day.day)}</a></td>
<td>${day.segmentCount}</td>
<td>${day.transcribed}</td>
<td>${day.failed}</td>
<td>${escapeHtml(String(day.cardCount))}</td>
<td>${escapeHtml(humanBytes(day.bytes))}</td>
<td><span class="links"><a href="/admin/asr?day=${encodeURIComponent(day.day)}">转写质量</a></span></td>
</tr>`,
    )
    .join('\n');

  const body =
    input.days.length === 0
      ? `<section class="empty"><h2>还没有收到音频</h2><p>把音频放进 <code>data/inbox/</code>，或者用手机上传；这里会按天列出收到、已转写、失败的数和占用。</p></section>`
      : `<section class="sheet"><table>
<thead><tr><th>日期</th><th>收到</th><th>已转写</th><th>失败</th><th>卡片</th><th>占用</th><th></th></tr></thead>
<tbody>
${rows}
</tbody>
</table></section>
<p class="muted">收到 = 这一天索引里的分段总数；已转写 / 失败 = 分段当前状态；卡片来自当天复盘，还没有复盘时是 0。</p>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>管理 · xpin</title>
<style>${STYLES}</style>
</head>
<body>
<header class="banner"><div class="banner-inner"><h1>管理</h1><p class="banner-sub">按天：收到 / 已转写 / 失败 / 卡片 / 占用</p></div></header>
<main>
${body}
</main>
</body>
</html>
`;
}
