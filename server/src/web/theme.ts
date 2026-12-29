/**
 * Theme packs live under design/themes/<id>/ (theme.json + cover.webp) and are indexed by
 * design/themes/themes.json. The pages read that manifest so the design stays the single source of
 * colour and cover art.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Theme = {
  id: string;
  name: string;
  /** Cover path relative to design/themes, e.g. `hoshizora/cover.webp`. */
  cover: string;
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

export type ThemeManifest = { default: string; themes: Theme[] };

/** `server/src/web` -> repository root -> design. */
export const DEFAULT_DESIGN_DIR = join(import.meta.dirname, '..', '..', '..', 'design');

/** Built-in copy of the default pack, used when the manifest cannot be read (never an unthemed page). */
export const BUILTIN_THEME: Theme = {
  id: 'hoshizora',
  name: '星夜列车',
  cover: 'hoshizora/cover.webp',
  paper: 'oklch(0.975 0.012 85)',
  paper2: 'oklch(0.945 0.016 85)',
  ink: 'oklch(0.22 0.03 270)',
  muted: 'oklch(0.52 0.03 270)',
  line: 'oklch(0.87 0.02 85)',
  accent: 'oklch(0.58 0.16 25)',
  accent2: 'oklch(0.60 0.08 200)',
  accent3: 'oklch(0.74 0.08 60)',
  onCover: 'oklch(0.98 0.01 85)',
  glow: 'oklch(0.65 0.14 320 / 0.45)',
};

const COLOUR_KEYS = ['paper', 'paper2', 'ink', 'muted', 'line', 'accent', 'accent2', 'accent3', 'onCover', 'glow'] as const;

function toTheme(entry: unknown): Theme | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined;
  const item = entry as Record<string, unknown>;
  const id = typeof item.id === 'string' ? item.id : '';
  const name = typeof item.name === 'string' ? item.name : '';
  // The cover becomes a URL under /themes/, so an id or cover that could escape that path is refused.
  const cover = typeof item.cover === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(item.cover) && !item.cover.includes('..') ? item.cover : '';
  if (!/^[a-z0-9-]+$/.test(id) || name === '' || cover === '') return undefined;

  const colours: Partial<Record<(typeof COLOUR_KEYS)[number], string>> = {};
  for (const key of COLOUR_KEYS) {
    const value = item[key];
    if (typeof value !== 'string' || !/^[a-z0-9()%./ ,-]+$/i.test(value)) return undefined;
    colours[key] = value;
  }
  return {
    id,
    name,
    cover,
    paper: colours.paper!,
    paper2: colours.paper2!,
    ink: colours.ink!,
    muted: colours.muted!,
    line: colours.line!,
    accent: colours.accent!,
    accent2: colours.accent2!,
    accent3: colours.accent3!,
    onCover: colours.onCover!,
    glow: colours.glow!,
  };
}

/** Reads the theme index; an unreadable or empty manifest falls back to the built-in default pack. */
export function loadThemes(designDir: string = DEFAULT_DESIGN_DIR): ThemeManifest {
  try {
    const raw = JSON.parse(readFileSync(join(designDir, 'themes', 'themes.json'), 'utf8')) as unknown;
    const manifest = raw as { default?: unknown; themes?: unknown };
    const themes = (Array.isArray(manifest.themes) ? manifest.themes : []).map(toTheme).filter((theme): theme is Theme => theme !== undefined);
    if (themes.length > 0) {
      const wanted = typeof manifest.default === 'string' ? manifest.default : '';
      return { default: themes.some((theme) => theme.id === wanted) ? wanted : themes[0]!.id, themes };
    }
  } catch {
    // fall through to the built-in pack
  }
  return { default: BUILTIN_THEME.id, themes: [BUILTIN_THEME] };
}

/** The theme asked for by id, or the manifest default when it is missing or unknown. */
export function pickTheme(manifest: ThemeManifest, requested: string | undefined): Theme {
  const wanted = requested ?? manifest.default;
  return (
    manifest.themes.find((theme) => theme.id === wanted) ??
    manifest.themes.find((theme) => theme.id === manifest.default) ??
    manifest.themes[0] ??
    BUILTIN_THEME
  );
}
