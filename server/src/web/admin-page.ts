import type { DayAdminSummary, HealthEventRecord } from '../db.ts';
import type { RetentionPlan } from '../retention.ts';

export type AdminPageInput = {
  /** One row per day, newest first. */
  days: (DayAdminSummary & { bytes: number | undefined })[];
  /** The latest health events the phone reported, newest first (docs/dev/health.md). */
  healthEvents?: HealthEventRecord[];
  /**
   * Retention policy and what a clean would do right now (docs/04 §8.4, §9.3). Absent in servers
   * built without a retention service: the page then shows the days alone.
   */
  retention?: {
    audioDays: number;
    transcriptDays: number;
    runAt: string;
    preview: RetentionPlan;
  };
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
main { max-width: 1040px; margin: 0 auto; padding: 24px 24px 96px; }
.sheet {
  padding: 8px 20px 20px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
  overflow-x: auto;
}
.sheet h2 { margin: 16px 0 4px; font-family: var(--serif); font-size: 1.05rem; font-weight: 600; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 10px 12px; text-align: right; border-bottom: 1px solid var(--line); }
th { color: var(--muted); font-size: 0.75rem; font-weight: 500; letter-spacing: 0.04em; white-space: nowrap; }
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
form.inline { display: inline; }
button, a.btn {
  display: inline-block;
  padding: 4px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 0.8125rem;
  line-height: 1.6;
  cursor: pointer;
}
button:hover, a.btn:hover { border-color: var(--accent); color: var(--accent); text-decoration: none; }
button.danger { color: var(--accent); }
input[type=text] {
  width: 9.5rem;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--mono);
  font-size: 0.75rem;
}
.starred { color: var(--accent); }
.actions { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
`;

/** The retention policy in one line, plus what a clean right now would touch (docs/04 §8.4, §9.3). */
function renderRetention(input: NonNullable<AdminPageInput['retention']>): string {
  const { preview } = input;
  const purge = preview.audioPurge.length;
  const purgeList = preview.audioPurge.map((plan) => plan.day).join('、');
  const del = preview.dayDelete.length;
  const delList = preview.dayDelete.map((plan) => plan.day).join('、');
  const starred = preview.starred.length;
  const deferred = preview.deferred.length;
  const deferredList = preview.deferred.join('、');

  return `<section class="sheet retention" data-retention="1">
<h2>保留策略</h2>
<p>原音保留 <strong>${input.audioDays}</strong> 天，转写与卡片保留 <strong>${input.transcriptDays}</strong> 天，每天 <strong>${escapeHtml(input.runAt)}</strong> 自动清理。标星的天永久保留，不参与自动清理。</p>
<p class="muted" data-preview-purge="${purge}" data-preview-delete="${del}" data-preview-starred="${starred}" data-preview-deferred="${deferred}">此刻预览：会清掉 ${purge} 天的原音${purge === 0 ? '' : `（${escapeHtml(purgeList)}）`}，整天删除 ${del} 天${del === 0 ? '' : `（${escapeHtml(delList)}）`}，标星保留 ${starred} 天。${
    deferred === 0
      ? ''
      : `另有 ${deferred} 天的分段还在转写，这一趟先留着它们的原音（${escapeHtml(deferredList)}）。`
  }${
    preview.errors.length === 0 ? '' : `有 ${preview.errors.length} 处读不出，这次预览可能不完整。`
  }</p>
<div class="actions">
<form id="retention-run" method="post" action="/admin/retention/run"><button type="submit">立即清理</button></form>
<a class="btn" href="/admin/retention/preview">预览清理</a>
</div>
</section>`;
}

const SCRIPT = `
(function () {
  var form = document.getElementById('retention-run');
  if (!form) return;
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var button = form.querySelector('button');
    if (button) button.disabled = true;
    // The endpoint answers JSON; the page reloads so the table shows what the clean did.
    fetch('/admin/retention/run', { method: 'POST' }).then(function () { location.reload(); }, function () { location.reload(); });
  });
})();
`;

/** A phone timestamp in the computer's local time: the admin page is read where the audio lives. */
function localTime(ts: number): string {
  const date = new Date(ts);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** The health events table: when, which device, what kind, whether it was ok and what failed. */
function renderHealthEvents(events: HealthEventRecord[]): string {
  if (events.length === 0) {
    return `<section class="sheet health" data-health="1">
<h2>最近健康事件</h2>
<p class="muted">还没有收到健康事件。手机上报自查、被杀、开机和缺口后，这里按时间倒序列出最近 50 条。</p>
</section>`;
  }

  const rows = events
    .map((event) => {
      const checks = event.checks;
      const failing = checks === 'unknown' ? 'unknown' : Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
      const failingText = failing === 'unknown' ? '读不出' : failing.length === 0 ? '—' : failing.join('、');
      const failingAttr = failing === 'unknown' ? 'unknown' : failing.join(',');
      return `<tr data-health-ts="${event.ts}" data-health-type="${escapeHtml(event.type)}" data-health-ok="${event.ok}" data-health-failing="${escapeHtml(failingAttr)}">
<td>${localTime(event.ts)}</td>
<td>${escapeHtml(event.deviceId)}</td>
<td>${escapeHtml(event.type)}</td>
<td>${event.ok ? 'ok' : '失败'}</td>
<td>${escapeHtml(failingText)}</td>
</tr>`;
    })
    .join('\n');

  return `<section class="sheet health" data-health="1">
<h2>最近健康事件</h2>
<table>
<thead><tr><th>时间</th><th>设备</th><th>类型</th><th>ok</th><th>异常项</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p class="muted">最近 50 条手机上报（自查 selfcheck、被杀 killed、开机 booted、缺口 gap）。异常项 = checks 里为 false 的项。</p>
</section>`;
}

function renderDayRow(day: DayAdminSummary & { bytes: number | undefined }): string {
  const name = escapeHtml(day.day);
  const encoded = encodeURIComponent(day.day);
  const starLabel = day.starred ? '取消标星' : '标星';
  const starValue = day.starred ? '0' : '1';
  // A starred day is kept on purpose: the page makes the owner unstar it instead of offering a force delete.
  const deleteForm = day.starred
    ? `<span class="muted">已标星，先取消标星再删</span>`
    : `<form class="inline" method="post" action="/admin/days/${name}/delete">
<input type="text" name="confirmDay" placeholder="输入 ${name}" aria-label="输入日期确认删除" pattern="\\d{4}-\\d{2}-\\d{2}" required>
<button class="danger" type="submit">删除</button>
</form>`;

  return `<tr data-day="${name}" data-received="${day.segmentCount}" data-transcribed="${day.transcribed}" data-failed="${day.failed}" data-purged="${day.purged}" data-cards="${escapeHtml(String(day.cardCount))}" data-feedback="${day.feedbackCount}" data-starred="${day.starred}" data-bytes="${day.bytes ?? ''}">
<td><a class="day" href="/?day=${encoded}">${name}</a></td>
<td>${day.segmentCount}</td>
<td>${day.transcribed}</td>
<td>${day.failed}</td>
<td>${day.purged}</td>
<td>${escapeHtml(String(day.cardCount))}</td>
<td>${day.feedbackCount}</td>
<td>${escapeHtml(humanBytes(day.bytes))}</td>
<td>${day.starred ? '<span class="starred" title="标星永久保留">★</span>' : '☆'}<form class="inline" method="post" action="/admin/days/${name}/star"><input type="hidden" name="starred" value="${starValue}"><button type="submit">${starLabel}</button></form></td>
<td><div class="actions">${deleteForm}<span class="links"><a href="/admin/asr?day=${encoded}">转写质量</a></span></div></td>
</tr>`;
}

/** One row per day: what arrived, what came out, how many cards and feedback, disk, star and delete (docs/04 §8.4). */
export function renderAdminPage(input: AdminPageInput): string {
  const rows = input.days.map(renderDayRow).join('\n');

  const body =
    input.days.length === 0
      ? `<section class="empty"><h2>还没有收到音频</h2><p>把音频放进 <code>data/inbox/</code>，或者用手机上传；这里会按天列出收到、已转写、失败的数和占用。</p></section>`
      : `<section class="sheet"><table>
<thead><tr><th>日期</th><th>收到</th><th>已转写</th><th>失败</th><th>已清理</th><th>卡片</th><th>反馈</th><th>占用</th><th>标星</th><th></th></tr></thead>
<tbody>
${rows}
</tbody>
</table></section>
<p class="muted">收到 = 这一天索引里的分段总数；已转写 / 失败 / 已清理 = 分段当前状态（已清理 = 原音被保留策略删除，转写还在）；卡片来自当天复盘，还没有复盘时是 0；反馈来自手机对卡片表的反馈。删除某天需要先在输入框里敲一遍当天日期。</p>`;

  const retention = input.retention === undefined ? '' : renderRetention(input.retention);
  const health = renderHealthEvents(input.healthEvents ?? []);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>管理 · xpin</title>
<style>${STYLES}</style>
</head>
<body>
<header class="banner"><div class="banner-inner"><h1>管理</h1><p class="banner-sub">按天：收到 / 已转写 / 失败 / 已清理 / 卡片 / 反馈 / 占用</p></div></header>
<main>
${retention}
${body}
${health}
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
