import { afterEach, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUILTIN_THEME,
  THEME_COOKIE,
  loadThemes,
  pickTheme,
  readCookie,
  readThemeManifest,
  selectTheme,
  themeCookie,
} from '../src/web/theme.ts';

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

type Manifest = { schemaVersion: number; default: string; themes: Array<Record<string, unknown>> };

/** A copy of the shipped design directory that a test can break on purpose. */
function copyOfDesign(patch?: (manifest: Manifest, dir: string) => void): string {
  const dir = mkdtempSync(join(tmpdir(), 'xpin-design-'));
  tempDirs.push(dir);
  cpSync(join(DESIGN_DIR, 'themes'), join(dir, 'themes'), { recursive: true });
  if (patch !== undefined) {
    const file = join(dir, 'themes', 'themes.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
    patch(manifest, dir);
    writeFileSync(file, JSON.stringify(manifest, null, 2));
  }
  return dir;
}

function patchPack(dir: string, id: string, patch: (pack: Record<string, unknown>) => void): void {
  const file = join(dir, 'themes', id, 'theme.json');
  const pack = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  patch(pack);
  writeFileSync(file, JSON.stringify(pack, null, 2));
}

describe('theme manifest reading (design/themes/themes.json + <id>/theme.json)', () => {
  it('reads the shipped index and every pack behind it', () => {
    const manifest = readThemeManifest(DESIGN_DIR);
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.default).toBe('hoshizora');
    expect(manifest.themes.map((theme) => theme.id)).toEqual(['hoshizora', 'shinkai', 'yukiyo']);
    expect(manifest.themes.map((theme) => theme.name)).toEqual(['星夜列车', '深海车站', '雪夜车站']);
    expect(manifest.themes[1]).toMatchObject({ id: 'shinkai', cover: 'shinkai/cover.webp', accent: 'oklch(0.58 0.10 195)' });
    expect(manifest.themes[2]).toMatchObject({ id: 'yukiyo', onCover: 'oklch(0.98 0.005 260)', glow: 'oklch(0.70 0.08 230 / 0.4)' });
  });

  it('refuses a pack whose theme.json lost a field, naming the pack and the field', () => {
    const dir = copyOfDesign(undefined);
    patchPack(dir, 'shinkai', (pack) => {
      delete pack.accent3;
    });
    expect(() => readThemeManifest(dir)).toThrowError(/shinkai\/theme\.json.*missing field "accent3"/);
  });

  it('refuses an index entry that lost a colour field', () => {
    const dir = copyOfDesign((manifest) => {
      delete manifest.themes[2]!.glow;
    });
    expect(() => readThemeManifest(dir)).toThrowError(/themes\.json.*yukiyo.*missing field "glow"/);
  });

  it('refuses a pack with no theme.json at all', () => {
    const dir = copyOfDesign((manifest, root) => {
      rmSync(join(root, 'themes', 'yukiyo', 'theme.json'));
      expect(manifest.themes).toHaveLength(3);
    });
    expect(() => readThemeManifest(dir)).toThrowError(/yukiyo\/theme\.json.*cannot read/);
  });

  it('refuses a pack that disagrees with its index entry', () => {
    const dir = copyOfDesign(undefined);
    patchPack(dir, 'shinkai', (pack) => {
      pack.accent = 'oklch(0.99 0.20 120)';
    });
    expect(() => readThemeManifest(dir)).toThrowError(/shinkai\/theme\.json.*"accent".*differs from themes\.json/);
  });

  it('refuses a pack whose cover is not the file the index points at', () => {
    const dir = copyOfDesign(undefined);
    patchPack(dir, 'hoshizora', (pack) => {
      pack.cover = 'other.webp';
    });
    expect(() => readThemeManifest(dir)).toThrowError(/hoshizora\/theme\.json.*"cover".*differs from themes\.json/);
  });

  it('refuses a colour that is not OKLCH, so a value cannot smuggle css in', () => {
    const dir = copyOfDesign((manifest) => {
      manifest.themes[0]!.paper = 'red;background:url(https://example.test/x)';
    });
    expect(() => readThemeManifest(dir)).toThrowError(/themes\.json.*hoshizora.*"paper" must be an oklch colour/);
  });

  it('refuses an index whose default is not one of the packs', () => {
    const dir = copyOfDesign((manifest) => {
      manifest.default = 'ghost';
    });
    expect(() => readThemeManifest(dir)).toThrowError(/default "ghost" is not in themes/);
  });

  it('refuses two packs claiming the same id', () => {
    const dir = copyOfDesign((manifest) => {
      manifest.themes[1]!.id = 'hoshizora';
    });
    expect(() => readThemeManifest(dir)).toThrowError(/duplicate theme id "hoshizora"/);
  });

  it('refuses an index with no themes at all', () => {
    const dir = copyOfDesign((manifest) => {
      manifest.themes = [];
    });
    expect(() => readThemeManifest(dir)).toThrowError(/themes\.json.*no themes/);
  });

  it('keeps the pages themed with the built-in pack when the manifest is broken', () => {
    const dir = copyOfDesign((manifest) => {
      manifest.themes = [];
    });
    const manifest = loadThemes(dir);
    expect(manifest.default).toBe('hoshizora');
    expect(manifest.themes).toEqual([BUILTIN_THEME]);
  });

  it('hands the reason a broken manifest fell back, so it reaches the log instead of vanishing', () => {
    const dir = copyOfDesign(undefined);
    patchPack(dir, 'yukiyo', (pack) => {
      delete pack.paper;
    });
    const reasons: string[] = [];
    const manifest = loadThemes(dir, (reason) => reasons.push(reason));
    expect(manifest.themes).toEqual([BUILTIN_THEME]);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatch(/yukiyo\/theme\.json.*missing field "paper"/);
  });
});

describe('choosing the theme on a request (cookie > query > manifest default)', () => {
  const manifest = readThemeManifest(DESIGN_DIR);

  it('lets the cookie beat the query string', () => {
    expect(selectTheme(manifest, { cookie: 'shinkai', query: 'yukiyo' }).id).toBe('shinkai');
  });

  it('uses the query string when there is no cookie', () => {
    expect(selectTheme(manifest, { query: 'yukiyo' }).id).toBe('yukiyo');
  });

  it('falls back to the manifest default when neither is given', () => {
    expect(selectTheme(manifest, {}).id).toBe('hoshizora');
  });

  it('ignores an unknown cookie and still honours a known query', () => {
    expect(selectTheme(manifest, { cookie: 'ghost', query: 'yukiyo' }).id).toBe('yukiyo');
  });

  it('falls back to the manifest default when the requested pack does not exist', () => {
    expect(selectTheme(manifest, { cookie: 'ghost', query: 'ghost' }).id).toBe('hoshizora');
  });

  it('keeps pickTheme answering the default for an unknown id', () => {
    expect(pickTheme(manifest, 'ghost').id).toBe('hoshizora');
    expect(pickTheme(manifest, undefined).id).toBe('hoshizora');
  });
});

describe('the xpin_theme cookie', () => {
  it('names the cookie and keeps it on this host for a year', () => {
    expect(THEME_COOKIE).toBe('xpin_theme');
    expect(themeCookie('shinkai')).toBe('xpin_theme=shinkai; Path=/; Max-Age=31536000; SameSite=Lax');
  });

  it('reads one cookie out of a header that carries several', () => {
    expect(readCookie('a=1; xpin_theme=shinkai; b=2', THEME_COOKIE)).toBe('shinkai');
    expect(readCookie('xpin_theme=yukiyo', THEME_COOKIE)).toBe('yukiyo');
  });

  it('answers undefined when the cookie is absent or empty', () => {
    expect(readCookie('a=1', THEME_COOKIE)).toBeUndefined();
    expect(readCookie('xpin_theme=', THEME_COOKIE)).toBeUndefined();
    expect(readCookie(undefined, THEME_COOKIE)).toBeUndefined();
  });
});
