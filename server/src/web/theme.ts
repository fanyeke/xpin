/**
 * Theme packs live under design/themes/<id>/ (theme.json + cover.webp) and are indexed by
 * design/themes/themes.json. The pages and the phone read that manifest so the design stays the
 * single source of colour and cover art.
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

export type ThemeManifest = { schemaVersion: number; default: string; themes: Theme[] };

/** `server/src/web` -> repository root -> design. */
export const DEFAULT_DESIGN_DIR = join(import.meta.dirname, '..', '..', '..', 'design');

/** Cookie (and query parameter) that carries the theme a browser picked. */
export const THEME_COOKIE = 'xpin_theme';
const THEME_QUERY = 'theme';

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

/** The one-theme manifest the server falls back to; a broken pack never leaves a page unthemed. */
export const FALLBACK_MANIFEST: ThemeManifest = { schemaVersion: 1, default: BUILTIN_THEME.id, themes: [BUILTIN_THEME] };

const COLOUR_KEYS = ['paper', 'paper2', 'ink', 'muted', 'line', 'accent', 'accent2', 'accent3', 'onCover', 'glow'] as const;

/** A manifest, a pack or a colour that cannot be trusted; the message names the file and the field. */
export class ThemeManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThemeManifestError';
  }
}

/** `XPIN_DESIGN_DIR` points the server at another design directory; absent means the repository one. */
export function designDirFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.XPIN_DESIGN_DIR;
  return value === undefined || value === '' ? undefined : value;
}

function readJson(file: string, source: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    throw new ThemeManifestError(`${source}: cannot read (${error instanceof Error ? error.message : String(error)})`);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new ThemeManifestError(`${source}: not valid json (${error instanceof Error ? error.message : String(error)})`);
  }
}

function field(item: Record<string, unknown>, key: string, source: string): unknown {
  const value = item[key];
  if (value === undefined || value === null) throw new ThemeManifestError(`${source}: missing field "${key}"`);
  return value;
}

/** Reads the fields a `theme.json` entry carries, refusing anything the page could not safely emit. */
function readEntry(item: Record<string, unknown>, source: string): Omit<Theme, 'cover'> & { cover: string } {
  const id = field(item, 'id', source);
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) {
    throw new ThemeManifestError(`${source}: field "id" must match [a-z0-9-]+`);
  }
  const name = field(item, 'name', source);
  if (typeof name !== 'string' || name.trim() === '') throw new ThemeManifestError(`${source}: field "name" must not be empty`);
  const cover = field(item, 'cover', source);
  // The cover becomes a URL under /themes/, so an id or cover that could escape that path is refused.
  if (typeof cover !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(cover) || cover.includes('..')) {
    throw new ThemeManifestError(`${source}: field "cover" must be a relative path under design/themes`);
  }

  const colours: Record<string, string> = {};
  for (const key of COLOUR_KEYS) {
    const value = field(item, key, source);
    // DESIGN.md: colours are OKLCH. The shape also keeps a value from closing the css rule it lands in.
    if (typeof value !== 'string' || !/^oklch\([0-9a-z.% /+-]+\)$/.test(value)) {
      throw new ThemeManifestError(`${source}: field "${key}" must be an oklch colour`);
    }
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

/**
 * Reads the index and every pack behind it. A pack is the same document as its index entry, so the
 * two are compared field by field: if they drift, the web pages and the phone would show different
 * colours for the same theme, and that is an error rather than a silent winner.
 */
export function readThemeManifest(designDir: string = DEFAULT_DESIGN_DIR): ThemeManifest {
  const source = 'themes.json';
  const raw = readJson(join(designDir, 'themes', source), source);
  if (typeof raw !== 'object' || raw === null) throw new ThemeManifestError(`${source}: must be an object`);
  const index = raw as Record<string, unknown>;

  const schemaVersion = field(index, 'schemaVersion', source);
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new ThemeManifestError(`${source}: field "schemaVersion" must be a positive integer`);
  }
  const entries = field(index, 'themes', source);
  if (!Array.isArray(entries) || entries.length === 0) throw new ThemeManifestError(`${source}: no themes in the manifest`);

  const themes: Theme[] = [];
  const seen = new Set<string>();
  for (const [position, entry] of entries.entries()) {
    if (typeof entry !== 'object' || entry === null) throw new ThemeManifestError(`${source}: a theme entry must be an object`);
    // Name the entry by its id as soon as it has one, so a bad field points at the pack to fix.
    const named = (entry as Record<string, unknown>).id;
    const label = typeof named === 'string' && named !== '' ? `${source} theme "${named}"` : `${source} theme #${position + 1}`;
    const theme = readEntry(entry as Record<string, unknown>, label);
    if (seen.has(theme.id)) throw new ThemeManifestError(`${source}: duplicate theme id "${theme.id}"`);
    seen.add(theme.id);

    const packSource = `${theme.id}/theme.json`;
    const pack = readEntry(readJson(join(designDir, 'themes', theme.id, 'theme.json'), packSource) as Record<string, unknown>, packSource);
    // The pack names its cover relative to its own folder; the index names it relative to design/themes.
    const packCover = `${theme.id}/${pack.cover}`;
    for (const key of ['id', 'name'] as const) {
      if (pack[key] !== theme[key]) {
        throw new ThemeManifestError(`${packSource}: "${key}" differs from themes.json (${pack[key]} vs ${theme[key]})`);
      }
    }
    if (packCover !== theme.cover) {
      throw new ThemeManifestError(`${packSource}: "cover" differs from themes.json (${packCover} vs ${theme.cover})`);
    }
    for (const key of COLOUR_KEYS) {
      if (pack[key] !== theme[key]) {
        throw new ThemeManifestError(`${packSource}: "${key}" differs from themes.json (${pack[key]} vs ${theme[key]})`);
      }
    }
    themes.push(theme);
  }

  const wanted = field(index, 'default', source);
  if (typeof wanted !== 'string' || !themes.some((theme) => theme.id === wanted)) {
    throw new ThemeManifestError(`${source}: default "${String(wanted)}" is not in themes`);
  }
  return { schemaVersion, default: wanted, themes };
}

/**
 * Reads the manifest, falling back to the built-in default pack when it cannot be trusted. The
 * reason is handed to `onProblem` instead of being swallowed, so a broken pack reaches the log.
 */
export function loadThemes(
  designDir: string = DEFAULT_DESIGN_DIR,
  onProblem?: (reason: string) => void,
): ThemeManifest {
  try {
    return readThemeManifest(designDir);
  } catch (error) {
    onProblem?.(error instanceof Error ? error.message : String(error));
    return FALLBACK_MANIFEST;
  }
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

export type ThemeRequest = { cookie?: string | undefined; query?: string | undefined };

/**
 * Cookie first, then `?theme=`, then the manifest default. Only an id the manifest knows counts, so
 * a stale cookie cannot hide an explicit `?theme=` from a link.
 */
export function selectTheme(manifest: ThemeManifest, request: ThemeRequest): Theme {
  const known = (id: string | undefined): id is string =>
    id !== undefined && manifest.themes.some((theme) => theme.id === id);
  return pickTheme(manifest, [request.cookie, request.query].find(known));
}

/** The theme id a page asked for, from `xpin_theme` in a cookie header. */
export function themeFromCookieHeader(header: string | undefined): string | undefined {
  return readCookie(header, THEME_COOKIE);
}

/** The theme id a page asked for, from `?theme=`. */
export function themeFromQuery(url: URL): string | undefined {
  return url.searchParams.get(THEME_QUERY) ?? undefined;
}

/** `Set-Cookie` value for a theme the browser should keep using. */
export function themeCookie(id: string): string {
  return `${THEME_COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/** One named cookie out of a `Cookie` request header; absent or empty is undefined, never a default. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    const value = trimmed.slice(name.length + 1).trim();
    return value === '' ? undefined : value;
  }
  return undefined;
}
