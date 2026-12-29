export type PairPageInput = {
  code: string;
  /** Where this server is listening, so the phone knows what to type in. */
  url: string;
  /** True when bound to 127.0.0.1: the phone cannot reach it until XPIN_HOST changes. */
  loopbackOnly: boolean;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
main { max-width: 720px; margin: 0 auto; padding: 32px 24px 96px; }
.card {
  padding: 24px;
  border-radius: var(--radius-sheet);
  background: var(--paper-raised);
  box-shadow: 0 8px 24px oklch(0.3 0.05 262 / 0.1);
}
.code {
  display: block;
  margin: 12px 0 4px;
  font-family: var(--mono);
  font-size: 3rem;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.24em;
  color: var(--accent);
}
.hint { color: var(--muted); font-size: 0.8125rem; margin: 0 0 20px; }
.address {
  padding: 10px 18px;
  border-radius: var(--radius-card);
  background: var(--paper-sunken);
  font-family: var(--mono);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.warn {
  margin-top: 16px;
  padding: 10px 18px;
  border-radius: var(--radius-card);
  background: var(--paper-sunken);
  color: var(--muted);
  font-size: 0.8125rem;
}
.warn code { font-family: var(--mono); }
`;

/** Pairing page (docs/04 §5.2, §5.6): the code the phone types in, and where to point it. */
export function renderPairPage(input: PairPageInput): string {
  const warning = input.loopbackOnly
    ? `<p class="warn">现在只监听本机。手机要连进来，用 <code>XPIN_HOST=0.0.0.0 npm start</code>，地址换成这台电脑在局域网里的 IP。</p>`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<title>配对 · xpin</title>
<style>${STYLES}</style>
</head>
<body>
<header class="banner"><div class="banner-inner"><h1>配对</h1><p class="banner-sub">把下面的码输进手机</p></div></header>
<main>
<section class="card">
<p class="hint">配对码 5 分钟内有效，只能用一次。用过之后这一页会自动换一个新的。</p>
<code class="code" data-code="${escapeHtml(input.code)}">${escapeHtml(input.code)}</code>
<p class="hint">服务器地址</p>
<div class="address" data-url="${escapeHtml(input.url)}">${escapeHtml(input.url)}</div>
${warning}
</section>
</main>
</body>
</html>
`;
}
