/**
 * Builds the document the WebView renders for one card: the sanitized card body (the allowlist in
 * ./sanitize.ts is the last gate before it) inside a wrapper that declares the theme variables and
 * the six built-in template styles (design/index.html `.card` rules).
 *
 * The card body never carries a script; the wrapper does not either. Height reporting is injected
 * through the WebView's `injectedJavaScript` prop instead, so an unescaped paste cannot run code.
 */

import {sanitizeCardHtml} from './sanitize';
import {themeCssVars, type ThemeManifest} from './themeVars';
import type {Card} from './types';

/** Defaults from design/index.html `:root`; theme packs override what they can express. */
const BASE_VARS: Record<string, string> = {
  '--paper': '#faf6ee',
  '--paper2': '#f2ece1',
  '--card': '#fdfcf9',
  '--ink': '#151a29',
  '--muted': '#62687b',
  '--line': '#dad4c6',
  '--accent': '#c74b47',
  '--accent2': '#3b8f93',
  '--accent3': '#d19f77',
  '--onCover': '#fbf8f1',
  '--glow': 'rgba(59, 143, 147, 0.45)',
  '--serif': '"Noto Serif SC", "Songti SC", serif',
  '--sans': '"PingFang SC", "Noto Sans SC", system-ui, sans-serif',
  '--mono': '"JetBrains Mono", "SF Mono", ui-monospace, monospace',
};

/** Template styles lifted from design/index.html `.card` rules. */
const CARD_CSS = `
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--card);color:var(--ink);font-family:var(--sans);-webkit-text-size-adjust:100%;-webkit-font-smoothing:antialiased}
.card{display:flex;flex-direction:column;gap:10px}
.card h4{margin:0;font:600 1.1rem/1.4 var(--serif)}
.card p{margin:0;font-size:.9rem;line-height:1.7}
.card blockquote{margin:0;padding:12px 14px;border-radius:14px;background:var(--paper2);font-family:var(--serif);font-size:1rem;line-height:1.7}
.card blockquote.big{font-size:1.35rem;padding:18px 16px;text-align:center}
.card .ctx{color:var(--muted);font-size:.82rem}
.card small{color:var(--muted);font-size:.72rem;font-family:var(--mono)}
.card time{font-variant-numeric:tabular-nums}
.card .tl{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.card .tl li{display:grid;grid-template-columns:44px 1fr;gap:10px;font-size:.88rem}
.card .tl time{font:500 .74rem var(--mono);color:var(--muted);padding-top:3px}
.card .tl li b{font-weight:600}
.card .bars{display:flex;align-items:flex-end;gap:6px;height:70px;margin:6px 0 2px}
.card .bars>span{flex:1;display:block;border-radius:6px 6px 2px 2px;background:var(--paper2)}
.card .bars>span.hot{background:var(--accent2)}
.card .bars+small{color:var(--muted);font-size:.72rem;font-family:var(--mono)}
.card .chips{display:flex;gap:8px;flex-wrap:wrap}
.card .chips span{padding:8px 14px;border-radius:999px;border:1px solid var(--line);font-size:.85rem;font-weight:600;color:var(--ink)}
.card .q{font-family:var(--serif);font-size:1.3rem;line-height:1.5;font-weight:600}
.card .mini{height:34px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);font:600 .8rem var(--sans);color:var(--ink);align-self:flex-start}
`;

function declarations(vars: Record<string, string>, names: readonly string[]): string {
  return names
    .filter(name => vars[name] !== undefined)
    .map(name => `${name}:${vars[name]}`)
    .join(';');
}

const VARIABLE_ORDER = Object.keys(BASE_VARS);

/** Full HTML document for one card: theme variables, wrapper CSS, sanitized body. */
export function cardDocumentHtml(card: Card, theme: ThemeManifest | null): string {
  const body = sanitizeCardHtml({html: card.html, title: card.title, classes: card.classes}).html;
  const themeVars = theme === null ? {} : themeCssVars(theme);
  const vars = {...BASE_VARS, ...themeVars};
  const template = card.template === '' ? 'card' : card.template;

  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">' +
    `<style>:root{${declarations(vars, VARIABLE_ORDER)}}${CARD_CSS}</style>` +
    `</head><body><article class="card ${escapeClass(template)}">${body}</article></body></html>`
  );
}

/** Template names come from the computer, so they only ever become a class when they look like one. */
function escapeClass(value: string): string {
  return /^[a-z][a-z0-9-]{0,30}$/.test(value) ? value : 'card';
}
