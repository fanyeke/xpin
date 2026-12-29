/**
 * Theme pack manifest -> CSS variables for the card WebView (design/DESIGN.md「主题包」).
 * Theme colours are OKLCH; the phone converts them once so both the WebView and the RN shell use
 * the same hex values. A colour that cannot be parsed is left out of the map, so the wrapper's own
 * defaults still apply instead of an invented value.
 */

import {mixHex, oklchToCss} from './oklch';

export type ThemeManifest = {
  id: string;
  name: string;
  cover: string;
  motion?: string;
  paper: string;
  paper2: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  accent2: string;
  accent3: string;
  onCover: string;
  glow: string;
};

export type ThemeIndex = {
  schemaVersion: number;
  default: string;
  themes: ThemeManifest[];
};

/** CSS variables the card wrapper consumes; also what the theme switch test compares. */
export const THEME_VARIABLE_KEYS = [
  '--paper',
  '--paper2',
  '--card',
  '--ink',
  '--muted',
  '--line',
  '--accent',
  '--accent2',
  '--accent3',
  '--onCover',
  '--glow',
  '--serif',
  '--sans',
  '--mono',
] as const;

const FONT_STACKS: Record<string, string> = {
  '--serif': '"Noto Serif SC", "Songti SC", serif',
  '--sans': '"PingFang SC", "Noto Sans SC", system-ui, sans-serif',
  '--mono': '"JetBrains Mono", "SF Mono", ui-monospace, monospace',
};

/** Share of white mixed into the paper to get the card surface (design `--card`). */
const CARD_WHITEN = 0.55;

export function themeCssVars(theme: ThemeManifest): Record<string, string> {
  const vars: Record<string, string> = {...FONT_STACKS};

  const colors: Array<[string, string]> = [
    ['--paper', theme.paper],
    ['--paper2', theme.paper2],
    ['--ink', theme.ink],
    ['--muted', theme.muted],
    ['--line', theme.line],
    ['--accent', theme.accent],
    ['--accent2', theme.accent2],
    ['--accent3', theme.accent3],
    ['--onCover', theme.onCover],
    ['--glow', theme.glow],
  ];

  for (const [name, raw] of colors) {
    const css = typeof raw === 'string' ? oklchToCss(raw) : null;
    if (css !== null) vars[name] = css;
  }

  const card = vars['--paper'] === undefined ? null : mixHex(vars['--paper'], '#ffffff', CARD_WHITEN);
  if (card !== null) vars['--card'] = card;

  return vars;
}

/** RN-side palette derived from the same manifest; missing tokens fall back to the paper tone. */
export function themePalette(theme: ThemeManifest | null): {
  paper: string;
  paperRaised: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  accent2: string;
  accent3: string;
  onCover: string;
  glow: string;
} | null {
  if (theme === null) return null;
  const vars = themeCssVars(theme);
  const fallback = vars['--paper'] ?? '#faf6ee';
  return {
    paper: fallback,
    paperRaised: vars['--card'] ?? fallback,
    ink: vars['--ink'] ?? '#151a29',
    muted: vars['--muted'] ?? '#62687b',
    line: vars['--line'] ?? '#dad4c6',
    accent: vars['--accent'] ?? '#c74b47',
    accent2: vars['--accent2'] ?? '#3b8f93',
    accent3: vars['--accent3'] ?? '#d19f77',
    onCover: vars['--onCover'] ?? '#fbf8f1',
    glow: vars['--glow'] ?? 'rgba(0, 0, 0, 0)',
  };
}
