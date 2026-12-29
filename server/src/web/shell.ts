/**
 * The shell every web page is rendered through (design/DESIGN.md): the theme's paper, ink and
 * accent go in as css variables, the cover fills the banner, and the top bar carries the pages of
 * this build plus one dot per theme pack. Pages hand in their own body, styles and script; the
 * shell decides the frame and the motion, so three pages cannot drift apart.
 */

import type { Theme } from './theme.ts';

export type PageNavId = 'timeline' | 'inbox' | 'admin' | 'pair';

export type NavItem = { id: PageNavId; href: string; label: string };

export type PageShellInput = {
  /** Banner title; also the document title unless documentTitle is given. */
  title: string;
  documentTitle?: string;
  /** Line under the banner title (the timeline's day summary, for instance). */
  subtitle?: string;
  theme: Theme;
  /** Every pack in the manifest; the switcher shows one dot per pack. */
  themes: Theme[];
  activeNav: PageNavId;
  /** `/inbox/<day>` of the day on screen; the inbox entry is only drawn when the day is known. */
  inboxHref?: string;
  /** Replaces the built-in top bar, for a page set that adds or drops entries. */
  nav?: NavItem[];
  /** Path and query to come back to after switching theme; the root when absent. */
  selfPath?: string;
  /** Page css, emitted after the shell rules and before the motion rules. */
  styles?: string;
  body: string;
  /** Page script, emitted after `<main>`. */
  script?: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The theme fields as the css variables design/index.html declares them. */
export function themeVariables(theme: Theme): string {
  return `:root{--paper:${theme.paper};--paper2:${theme.paper2};--ink:${theme.ink};--muted:${theme.muted};--line:${theme.line};--accent:${theme.accent};--accent2:${theme.accent2};--accent3:${theme.accent3};--onCover:${theme.onCover};--on-cover:${theme.onCover};--glow:${theme.glow}}`;
}

/** Tokens the pages share: type stacks, the four layers, radii, scrims and shadows. */
const SHELL_STYLES = `
:root{
  --card:oklch(0.99 0.004 85);--paper-raised:oklch(0.99 0.004 85);--paper-sunken:oklch(0.945 0.016 85);
  --star:oklch(1 0 0);--scrim:oklch(0.1 0.02 270/.5);--scrim-text:oklch(0.1 0.02 270/.6);
  --nav-line:oklch(1 0 0/.4);--shadow-card:0 8px 24px oklch(0.3 0.05 262/.1);
  --serif:'Noto Serif SC','Songti SC','Source Serif 4',serif;--sans:'PingFang SC','Noto Sans SC',system-ui,sans-serif;--mono:'JetBrains Mono','SF Mono',ui-monospace,monospace;
  --radius-card:20px;--radius-sheet:28px;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:0.9375rem;line-height:1.6;-webkit-font-smoothing:antialiased}
.band{position:relative;height:190px;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end}
.band img.cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 0;display:block;background:var(--paper2)}
.band .stars{position:absolute;inset:0;pointer-events:none;background-image:radial-gradient(1.5px 1.5px at 12% 20%,var(--star),transparent),radial-gradient(1px 1px at 30% 60%,var(--star),transparent),radial-gradient(2px 2px at 55% 25%,var(--star),transparent),radial-gradient(1px 1px at 72% 70%,var(--star),transparent),radial-gradient(1.5px 1.5px at 88% 30%,var(--star),transparent),radial-gradient(1px 1px at 42% 85%,var(--star),transparent),radial-gradient(1.2px 1.2px at 65% 48%,var(--star),transparent)}
.band::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,var(--scrim),transparent 30%,transparent 55%,var(--paper) 92%)}
.band::before{content:"";position:absolute;left:0;right:0;bottom:0;height:56px;pointer-events:none;background:radial-gradient(60% 100% at 50% 100%,var(--glow),transparent 70%)}
.band-bar{position:absolute;z-index:2;left:24px;right:24px;top:18px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.band-title{position:relative;z-index:2;padding:0 24px 18px}
.band-title h1{margin:0;font:600 1.5rem var(--serif);letter-spacing:0.08em}
.band-sub{margin:4px 0 0;color:var(--muted);font:500 0.74rem var(--mono);font-variant-numeric:tabular-nums}
.topnav{display:flex;gap:6px}
.pill{display:inline-block;padding:4px 12px;border-radius:999px;font:500 0.72rem var(--mono);color:var(--ink);text-decoration:none;background:color-mix(in oklch,var(--paper) 60%,transparent);backdrop-filter:blur(12px);border:1px solid var(--nav-line)}
.pill[aria-current='page']{background:var(--accent);border-color:var(--accent);color:var(--paper)}
.themes{display:flex;gap:6px;align-items:center}
.theme{display:flex;align-items:center;gap:6px;padding:4px 12px 4px 6px;border-radius:999px;font:500 0.72rem var(--mono);color:var(--ink);text-decoration:none;background:color-mix(in oklch,var(--paper) 60%,transparent);backdrop-filter:blur(12px);border:1px solid var(--nav-line)}
.theme i{width:12px;height:12px;border-radius:99px;flex:none;display:block}
.theme[aria-current='true']{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent);background:var(--paper)}
@media (max-width:760px){
  .band{height:170px}
  .band-bar{left:18px;right:18px;top:14px;flex-wrap:wrap}
  .band-title{padding:0 18px 14px}
  .band-title h1{font-size:1.25rem}
}
`;

/** How many cards the stagger covers before later ones join at the tail of the sequence. */
const STAGGER_STEPS = 12;

/**
 * Motion from design/DESIGN.md: cards enter on the spring, 80 ms apart; pages fade in over 240 ms;
 * a button presses down to 0.97 in 180 ms; the stars on the cover twinkle. The reduced motion block
 * is the last word, and it switches the whole set off rather than shortening it.
 */
function motionStyles(): string {
  const stagger = Array.from(
    { length: STAGGER_STEPS },
    (_unused, step) =>
      `.card:nth-of-type(${step + 1}),.line:nth-of-type(${step + 1}){animation-delay:${step * 80}ms}`,
  ).join('');
  return `
:root{--ease:cubic-bezier(.22,1,.36,1);--spring:cubic-bezier(.34,1.3,.64,1)}
@keyframes fade-in{0%{opacity:0}100%{opacity:1}}
@keyframes pop{0%{opacity:0;transform:scale(.92)}100%{opacity:1;transform:none}}
@keyframes tw{0%,100%{opacity:.45}50%{opacity:.95}}
body{animation:fade-in .24s var(--ease) both}
.stars{animation:tw 3.4s ease-in-out infinite}
.card,.line{animation:pop .6s var(--spring) both}
${stagger}
button,.pill,.theme,[data-feedback]{transition:transform .18s var(--ease)}
button:active,.pill:active,.theme:active,[data-feedback]:active{transform:scale(.97)}
@media (prefers-reduced-motion:reduce){
  body,.card,.line,.stars{animation:none}
  button,.pill,.theme,[data-feedback]{transition:none}
  button:active,.pill:active,.theme:active,[data-feedback]:active{transform:none}
}
`;
}

/** Every entry in the manifest, in manifest order; the pack on screen is marked, not hidden. */
function renderThemes(themes: Theme[], current: Theme, selfPath: string): string {
  const next = encodeURIComponent(selfPath === '' ? '/' : selfPath);
  const items = themes
    .map((theme) => {
      const currentAttr = theme.id === current.id ? ' aria-current="true"' : '';
      return `<a class="theme" href="/theme/${encodeURIComponent(theme.id)}?next=${next}"${currentAttr}><i style="background:${theme.accent}"></i><span>${escapeHtml(theme.name)}</span></a>`;
    })
    .join('');
  return `<div class="themes" role="group" aria-label="主题">${items}</div>`;
}

/** The pages this build serves. A page set that grows passes its own list. */
function navItems(input: PageShellInput): NavItem[] {
  if (input.nav !== undefined) return input.nav;
  const items: NavItem[] = [{ id: 'timeline', href: '/', label: '时间轴' }];
  if (input.inboxHref !== undefined) items.push({ id: 'inbox', href: input.inboxHref, label: '收件箱' });
  return items;
}

function renderNav(input: PageShellInput): string {
  const items = navItems(input)
    .map((item) => {
      const currentAttr = item.id === input.activeNav ? ' aria-current="page"' : '';
      return `<a class="pill" href="${escapeHtml(item.href)}"${currentAttr}>${escapeHtml(item.label)}</a>`;
    })
    .join('');
  return `<nav class="topnav" aria-label="页面">${items}</nav>`;
}

/** Whole document: theme variables, shell rules, page rules, motion rules, in that order. */
export function renderPage(input: PageShellInput): string {
  const title = escapeHtml(input.title);
  const documentTitle = escapeHtml(input.documentTitle ?? input.title);
  const subtitle =
    input.subtitle === undefined || input.subtitle === '' ? '' : `<p class="band-sub">${escapeHtml(input.subtitle)}</p>`;
  const styles = `${themeVariables(input.theme)}${SHELL_STYLES}${input.styles ?? ''}${motionStyles()}`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${documentTitle}</title>
<style>${styles}</style>
</head>
<body>
<header class="band">
<img class="cover" src="/themes/${escapeHtml(input.theme.cover)}" alt="">
<div class="stars" aria-hidden="true"></div>
<div class="band-bar">${renderNav(input)}${renderThemes(input.themes, input.theme, input.selfPath ?? '/')}</div>
<div class="band-title"><h1>${title}</h1>${subtitle}</div>
</header>
<main>
${input.body}
</main>
<script>${input.script ?? ''}</script>
</body>
</html>
`;
}
