#!/usr/bin/env node
/**
 * Generates phone/src/ui/tokens.ts from the theme packs in design/themes/.
 *
 * The design tokens are OKLCH; React Native only understands hex and rgba(), so every token is
 * converted here with the same OKLab math as phone/src/inbox/oklch.ts (the WebView side converts
 * the same manifests at runtime, so both surfaces land on identical colours).
 *
 * Usage: node phone/scripts/gen-theme.mjs [--check]
 *   --check  exits 1 when tokens.ts would change, without writing it (drift gate).
 */

import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const THEMES_DIR = join(ROOT, 'design', 'themes');
const OUT = join(ROOT, 'phone', 'src', 'ui', 'tokens.ts');

/* ------------------------------------------------------------------ OKLCH -> sRGB (mirrors src/inbox/oklch.ts) */

const OKLCH_PATTERN =
  /^\s*oklch\(\s*(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s*(?:\/\s*(-?\d*\.?\d+%?)\s*)?\)\s*$/i;

function parseAlpha(raw) {
  if (raw === undefined) return 1;
  const percent = raw.endsWith('%');
  const value = Number(percent ? raw.slice(0, -1) : raw);
  const alpha = percent ? value / 100 : value;
  if (!Number.isFinite(alpha)) return 1;
  return Math.max(0, Math.min(1, alpha));
}

export function parseOklch(value) {
  const match = OKLCH_PATTERN.exec(value);
  if (match === null) return null;
  const lightness = Number(match[1]);
  const chroma = Number(match[2]);
  const hueDegrees = Number(match[3]);
  if (!Number.isFinite(lightness) || !Number.isFinite(chroma) || !Number.isFinite(hueDegrees)) {
    return null;
  }
  const alpha = parseAlpha(match[4]);

  const hue = (hueDegrees * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);

  const lRoot = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = lightness - 0.0894841775 * a - 1.291485548 * b;

  const l = lRoot ** 3;
  const m = mRoot ** 3;
  const s = sRoot ** 3;

  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];

  const channels = linear.map(channel => {
    const gamma = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(gamma * 255)));
  });

  return {r: channels[0], g: channels[1], b: channels[2], a: alpha};
}

const hex2 = value => value.toString(16).padStart(2, '0');

export function rgbaToCss(color) {
  if (color.a >= 1) return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  const alpha = Math.round(color.a * 100) / 100;
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

export function oklchToCss(value) {
  const parsed = parseOklch(value);
  if (parsed === null) throw new Error(`不认识的 OKLCH 值：${value}`);
  return rgbaToCss(parsed);
}

/** Mixes two opaque hex colours; `weight` is the share of the second colour. */
export function mixHex(from, to, weight) {
  const parse = hex => {
    const match = /^#([0-9a-f]{6})$/i.exec(hex);
    if (match === null) return null;
    const int = parseInt(match[1], 16);
    return [Math.floor(int / 65_536), Math.floor(int / 256) % 256, int % 256];
  };
  const a = parse(from);
  const b = parse(to);
  if (a === null || b === null) throw new Error(`混不出颜色：${from} / ${to}`);
  const clamped = Math.max(0, Math.min(1, weight));
  const channels = [0, 1, 2].map(index =>
    Math.round(a[index] * (1 - clamped) + b[index] * clamped),
  );
  return `#${hex2(channels[0])}${hex2(channels[1])}${hex2(channels[2])}`;
}

/* ------------------------------------------------------------------ design tokens */

/** Share of white mixed into the paper to get the card surface (design `--card`). */
const CARD_WHITEN = 0.55;

/** Tokens that do not change with the theme pack (design/index.html `:root`). */
const SHARED = {
  star: 'oklch(1 0 0)',
  island: 'oklch(0.08 0.01 270)',
  scrim: 'oklch(0.1 0.02 270 / 0.5)',
  scrimText: 'oklch(0.1 0.02 270 / 0.6)',
  dim: 'oklch(0.1 0.02 270 / 0.35)',
  coverText: 'oklch(0.95 0.01 85 / 0.88)',
  glassLine: 'oklch(1 0 0 / 0.45)',
  glassHi: 'oklch(1 0 0 / 0.6)',
  successInk: 'oklch(0.46 0.11 150)',
  warning: 'oklch(0.75 0.15 80)',
};

/** Shadow recipes from design/index.html, converted to React Native shadow props. */
const SHADOWS = {
  card: {oklch: 'oklch(0.3 0.05 262 / 0.1)', offsetY: 8, radius: 24, elevation: 3},
  deck: {oklch: 'oklch(0.2 0.03 270 / 0.14)', offsetY: 20, radius: 40, elevation: 6},
  sheet: {oklch: 'oklch(0 0 0 / 0.14)', offsetY: -12, radius: 32, elevation: 8},
  glass: {oklch: 'oklch(0.2 0.03 270 / 0.08)', offsetY: 6, radius: 20, elevation: 2},
};

function shadowObject(recipe) {
  const color = parseOklch(recipe.oklch);
  if (color === null) throw new Error(`不认识的阴影颜色：${recipe.oklch}`);
  return {
    shadowColor: rgbaToCss({...color, a: 1}),
    shadowOffset: {width: 0, height: recipe.offsetY},
    shadowOpacity: color.a,
    shadowRadius: recipe.radius,
    elevation: recipe.elevation,
  };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function themeTokens(manifest) {
  const token = key => {
    const raw = manifest[key];
    if (typeof raw !== 'string') throw new Error(`主题 ${manifest.id} 缺少 ${key}`);
    return oklchToCss(raw);
  };
  const paper = token('paper');
  return {
    id: manifest.id,
    name: manifest.name,
    paper,
    paper2: token('paper2'),
    card: mixHex(paper, '#ffffff', CARD_WHITEN),
    ink: token('ink'),
    muted: token('muted'),
    line: token('line'),
    accent: token('accent'),
    accent2: token('accent2'),
    accent3: token('accent3'),
    onCover: token('onCover'),
    glow: token('glow'),
  };
}

function build() {
  const index = readJson(join(THEMES_DIR, 'themes.json'));
  const themes = index.themes.map(entry => themeTokens(readJson(join(THEMES_DIR, entry.id, 'theme.json'))));
  return {defaultId: index.default, themes};
}

function render({defaultId, themes}) {
  const lines = [];
  lines.push('/**');
  lines.push(' * 设计 token（由 phone/scripts/gen-theme.mjs 从 design/themes/ 生成，不要手改）。');
  lines.push(' *');
  lines.push(' * 改主题颜色请改 design/themes/<id>/theme.json 再跑 `node phone/scripts/gen-theme.mjs`。');
  lines.push(' * 颜色全部从 OKLCH 换算成 RN 能读的 #rrggbb / rgba()，与 WebView 侧的 themeVars 同源。');
  lines.push(' */');
  lines.push('');
  lines.push('export type ThemeTokens = {');
  lines.push('  id: string;');
  lines.push('  name: string;');
  lines.push('  /** 纸面：整屏的底，也是正文区的底。 */');
  lines.push('  paper: string;');
  lines.push('  /** 纸面下沉一档：分段控件底、证据条、输入框。 */');
  lines.push('  paper2: string;');
  lines.push('  /** 卡片纸：比纸面再亮一点（纸色混 55% 白）。 */');
  lines.push('  card: string;');
  lines.push('  ink: string;');
  lines.push('  muted: string;');
  lines.push('  line: string;');
  lines.push('  /** 唯一的主强调色，只给一个主操作。 */');
  lines.push('  accent: string;');
  lines.push('  accent2: string;');
  lines.push('  accent3: string;');
  lines.push('  /** 压在封面上的近白字。 */');
  lines.push('  onCover: string;');
  lines.push('  /** 纸面顶部的氛围光，取自封面主色。 */');
  lines.push('  glow: string;');
  lines.push('};');
  lines.push('');
  lines.push(`export const DEFAULT_THEME_ID = '${defaultId}';`);
  lines.push('');
  lines.push('export const THEMES: Record<string, ThemeTokens> = {');
  for (const theme of themes) {
    lines.push(`  ${theme.id}: {`);
    for (const [key, value] of Object.entries(theme)) {
      lines.push(`    ${key}: ${JSON.stringify(value)},`);
    }
    lines.push('  },');
  }
  lines.push('};');
  lines.push('');
  lines.push('/** Theme independent tokens straight from design/index.html `:root`. */');
  lines.push('export const shared = {');
  for (const [key, raw] of Object.entries(SHARED)) {
    lines.push(`  ${key}: ${JSON.stringify(oklchToCss(raw))},`);
  }
  lines.push('  /** 玻璃控件的底：纸色 55% 不透明。 */');
  lines.push('  glassFillAlpha: 0.55,');
  lines.push('  /** 画上的遮罩：封面顶部压暗，保证 onCover 字的对比。 */');
  lines.push('  scrimAlpha: 0.28,');
  lines.push('} as const;');
  lines.push('');
  lines.push('/** React Native 阴影配方（design/index.html 的 --shadow-*）。 */');
  lines.push('export const shadows = {');
  for (const [name, recipe] of Object.entries(SHADOWS)) {
    const shadow = shadowObject(recipe);
    lines.push(`  ${name}: {`);
    lines.push(`    shadowColor: ${JSON.stringify(shadow.shadowColor)},`);
    lines.push(`    shadowOffset: {width: 0, height: ${shadow.shadowOffset.height}},`);
    lines.push(`    shadowOpacity: ${shadow.shadowOpacity},`);
    lines.push(`    shadowRadius: ${shadow.shadowRadius},`);
    lines.push(`    elevation: ${shadow.elevation},`);
    lines.push('  },');
  }
  lines.push('} as const;');
  lines.push('');
  lines.push('export const radii = {sheet: 28, card: 20, tag: 16, input: 12, pill: 999} as const;');
  lines.push('');
  lines.push('export const spacing = {xs: 4, sm: 8, md: 16, lg: 24} as const;');
  lines.push('');
  lines.push('/**');
  lines.push(' * 三档字族：衬线只给标题，正文走系统无衬线，数字与标签走等宽。');
  lines.push(' *');
  lines.push(' * NotoSerifSC 是 600 字重的静态字面，用 normal 字重渲染即可；');
  lines.push(' * 再加 fontWeight 会去找不存在的 NotoSerifSC_bold.ttf，Android 会掉回系统无衬线。');
  lines.push(' */');
  lines.push("export const fonts = {serif: 'NotoSerifSC', sans: 'sans-serif', mono: 'monospace'} as const;");
  lines.push('');
  lines.push('/** 一档主题；未知 id 退回默认主题，不会渲染出没有颜色的界面。 */');
  lines.push('export function themeTokens(id: string | null | undefined): ThemeTokens {');
  lines.push('  if (id != null && THEMES[id] !== undefined) return THEMES[id];');
  lines.push('  return THEMES[DEFAULT_THEME_ID] ?? Object.values(THEMES)[0]!;');
  lines.push('}');
  lines.push('');
  return lines.join('\n');
}

const source = render(build());
const check = process.argv.includes('--check');
let current = '';
try {
  current = readFileSync(OUT, 'utf8');
} catch {
  current = '';
}
if (check) {
  if (current !== source) {
    console.error('tokens.ts 与 design/themes/ 不一致，跑一次 node phone/scripts/gen-theme.mjs');
    process.exit(1);
  }
  console.log('tokens.ts 与 design/themes/ 一致');
} else {
  writeFileSync(OUT, source);
  console.log(`已生成 ${OUT}`);
}
