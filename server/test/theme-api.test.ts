import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');
const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(RECORDED_AT);

let dataDir: string;
let db: XpinDb;
let server: HttpServer;

const segment: SegmentRecord = {
  id: 'inbox-talk-1111aaaa',
  day: DAY,
  startedAt: RECORDED_AT.toISOString(),
  durationMs: 1000,
  format: 'wav',
  sampleRate: 16_000,
  trigger: 'inbox',
  deviceId: 'local',
  sourceName: 'talk.wav',
  state: 'transcribed',
  path: `audio/${DAY}/inbox-talk-1111aaaa.wav`,
};

const utterance: Utterance = {
  id: 'inbox-talk-1111aaaa-u0000',
  day: DAY,
  start: RECORDED_AT.toISOString(),
  end: new Date(RECORDED_AT.getTime() + 1000).toISOString(),
  text: '一句话',
  segmentId: segment.id,
  offsetMs: 0,
  asrProvider: 'whisper.cpp',
};

async function boot(designDir: string | null = DESIGN_DIR): Promise<void> {
  // The route set carries the v0.1.3 token guard; this file tests theme selection, not auth, so it
  // runs the local CI escape hatch the other route tests use.
  const pairing = createPairing({ configPath: join(dataDir, 'config.json'), now: () => NOW });
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: async ({ dest }) => {
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, makeWav({ seconds: 1 }));
      return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 32_000, durationMs: 1000 };
    },
    now: () => NOW,
    ...(designDir === null ? {} : { designDir }),
  });
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-theme-api-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  db.insertSegment(segment);
  mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
  writeFileSync(join(dataDir, segment.path), makeWav({ seconds: 1 }));
  db.saveUtterances(segment.id, [utterance]);
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('theme manifest API (v0.1.7)', () => {
  it('lists every pack with its colours and cover for the phone to read', async () => {
    await boot();
    const response = await fetch(`${server.url}/v1/themes`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');

    const body = (await response.json()) as {
      schemaVersion: number;
      default: string;
      themes: Array<{ id: string; name: string; cover: string; accent: string }>;
    };
    expect(body.schemaVersion).toBe(1);
    expect(body.default).toBe('hoshizora');
    expect(body.themes.map((theme) => theme.id)).toEqual(['hoshizora', 'shinkai', 'yukiyo']);
    expect(body.themes[1]).toMatchObject({ id: 'shinkai', name: '深海车站', cover: 'shinkai/cover.webp', accent: 'oklch(0.58 0.10 195)' });
  });

  it('remembers the theme the browser picked in the xpin_theme cookie', async () => {
    await boot();
    const response = await fetch(`${server.url}/v1/theme`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'shinkai' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBe('xpin_theme=shinkai; Path=/; Max-Age=31536000; SameSite=Lax');
    expect(await response.json()).toMatchObject({ theme: { id: 'shinkai', name: '深海车站', accent: 'oklch(0.58 0.10 195)' } });
  });

  it('falls back to the manifest default when the pack asked for does not exist', async () => {
    await boot();
    const response = await fetch(`${server.url}/v1/theme`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'ghost' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('xpin_theme=hoshizora;');
    expect(await response.json()).toMatchObject({ theme: { id: 'hoshizora' } });
  });

  it('refuses a body that carries no theme id, and one that is not json', async () => {
    await boot();
    const withoutId = await fetch(`${server.url}/v1/theme`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ theme: 'shinkai' }),
    });
    expect(withoutId.status).toBe(400);
    expect(await withoutId.json()).toMatchObject({ error: 'invalid_theme' });
    expect(withoutId.headers.get('set-cookie')).toBeNull();

    const malformed = await fetch(`${server.url}/v1/theme`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{oh no',
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: 'invalid_body' });
  });

  it('switches the theme from a plain link and comes back to the page it was on', async () => {
    await boot();
    const response = await fetch(`${server.url}/theme/shinkai?next=${encodeURIComponent(`/inbox/${DAY}?filter=feedback`)}`, {
      redirect: 'manual',
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/inbox/${DAY}?filter=feedback`);
    expect(response.headers.get('set-cookie')).toBe('xpin_theme=shinkai; Path=/; Max-Age=31536000; SameSite=Lax');
  });

  it('sends an unknown pack id back to the default, and refuses to leave this host', async () => {
    await boot();
    const unknown = await fetch(`${server.url}/theme/ghost?next=/`, { redirect: 'manual' });
    expect(unknown.status).toBe(303);
    expect(unknown.headers.get('set-cookie')).toContain('xpin_theme=hoshizora;');
    expect(unknown.headers.get('location')).toBe('/');

    for (const next of ['//evil.example/x', 'https://evil.example/x', '/\\evil.example']) {
      const response = await fetch(`${server.url}/theme/shinkai?next=${encodeURIComponent(next)}`, { redirect: 'manual' });
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe('/');
    }
  });

  it('refuses a next path that carries a control character, which the browser strips into another host', async () => {
    await boot();
    // A tab inside `/<tab>/evil.example` is removed by the URL parser, so the browser reads the
    // Location as `//evil.example`: a protocol-relative jump off this host.
    const vectors = ['/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/\u0000/evil.example', '/\u007f/evil.example', '/ /evil.example'];
    for (const next of vectors) {
      const response = await fetch(`${server.url}/theme/shinkai?next=${encodeURIComponent(next)}`, { redirect: 'manual' });
      expect(response.status, JSON.stringify(next)).toBe(303);
      expect(response.headers.get('location'), JSON.stringify(next)).toBe('/');
    }

    const raw = await fetch(`${server.url}/theme/shinkai?next=/%09/evil.example`, { redirect: 'manual' });
    expect(raw.headers.get('location')).toBe('/');

    // The switcher's own link still works.
    const ok = await fetch(`${server.url}/theme/shinkai?next=${encodeURIComponent(`/inbox/${DAY}?filter=feedback`)}`, { redirect: 'manual' });
    expect(ok.headers.get('location')).toBe(`/inbox/${DAY}?filter=feedback`);
  });
});

describe('pages read the theme by cookie, then query, then the manifest default', () => {
  const coverOf = (html: string): string => /<img class="cover" src="\/themes\/([^"]+)"/.exec(html)?.[1] ?? 'none';

  async function page(path: string, init: RequestInit = {}): Promise<string> {
    const response = await fetch(`${server.url}${path}`, init);
    expect(response.status).toBe(200);
    return response.text();
  }

  it('uses the manifest default when the request asks for nothing', async () => {
    await boot();
    expect(coverOf(await page(`/inbox/${DAY}`))).toBe('hoshizora/cover.webp');
    expect(coverOf(await page('/'))).toBe('hoshizora/cover.webp');
  });

  it('uses the query string when there is no cookie', async () => {
    await boot();
    const html = await page(`/inbox/${DAY}?theme=yukiyo`);
    expect(coverOf(html)).toBe('yukiyo/cover.webp');
    expect(html).toContain('--accent:oklch(0.55 0.09 255)');
  });

  it('lets the cookie beat the query string on both pages', async () => {
    await boot();
    const inbox = await page(`/inbox/${DAY}?theme=shinkai`, { headers: { cookie: 'xpin_theme=yukiyo' } });
    expect(coverOf(inbox)).toBe('yukiyo/cover.webp');
    expect(inbox).toContain('--paper:oklch(0.98 0.006 260)');

    const timeline = await page('/?theme=shinkai', { headers: { cookie: 'xpin_theme=yukiyo' } });
    expect(coverOf(timeline)).toBe('yukiyo/cover.webp');
    expect(timeline).toContain('--paper:oklch(0.98 0.006 260)');
  });

  it('honours a known query even when the cookie points at a pack that no longer exists', async () => {
    await boot();
    const html = await page(`/inbox/${DAY}?theme=shinkai`, { headers: { cookie: 'xpin_theme=ghost' } });
    expect(coverOf(html)).toBe('shinkai/cover.webp');
  });

  it('ignores a cookie that is not a theme and falls back to the default', async () => {
    await boot();
    expect(coverOf(await page(`/inbox/${DAY}`, { headers: { cookie: 'xpin_theme=ghost; other=1' } }))).toBe('hoshizora/cover.webp');
  });
});

describe('theme assets under /themes/', () => {
  it('serves the cover and the pack manifest with a cache header', async () => {
    await boot();
    const cover = await fetch(`${server.url}/themes/hoshizora/cover.webp`);
    expect(cover.status).toBe(200);
    expect(cover.headers.get('content-type')).toBe('image/webp');
    expect(cover.headers.get('cache-control')).toBe('public, max-age=3600');

    const pack = await fetch(`${server.url}/themes/shinkai/theme.json`);
    expect(pack.status).toBe(200);
    expect(pack.headers.get('content-type')).toContain('application/json');
    expect(pack.headers.get('cache-control')).toBe('public, max-age=60, must-revalidate');

    const index = await fetch(`${server.url}/themes/themes.json`);
    expect(index.status).toBe(200);
    expect(index.headers.get('cache-control')).toBe('public, max-age=60, must-revalidate');
  });

  it('keeps refusing a path that climbs out of the themes directory', async () => {
    await boot();
    for (const path of ['/themes/../AGENTS.md', '/themes/%2e%2e/AGENTS.md', '/themes/hoshizora/../../.env.local']) {
      const response = await fetch(`${server.url}${path}`);
      expect(response.status).not.toBe(200);
    }
  });
});

describe('the design directory can be pointed at with XPIN_DESIGN_DIR', () => {
  const saved = process.env.XPIN_DESIGN_DIR;

  afterEach(() => {
    if (saved === undefined) delete process.env.XPIN_DESIGN_DIR;
    else process.env.XPIN_DESIGN_DIR = saved;
  });

  it('reads the packs from the directory the environment names', async () => {
    const designDir = mkdtempSync(join(tmpdir(), 'xpin-design-env-'));
    try {
      mkdirSync(join(designDir, 'themes', 'hoshizora'), { recursive: true });
      writeFileSync(
        join(designDir, 'themes', 'themes.json'),
        JSON.stringify({
          schemaVersion: 1,
          default: 'hoshizora',
          themes: [
            {
              id: 'hoshizora',
              name: '本地主题',
              cover: 'hoshizora/cover.webp',
              paper: 'oklch(0.97 0.01 85)',
              paper2: 'oklch(0.94 0.01 85)',
              ink: 'oklch(0.2 0.03 270)',
              muted: 'oklch(0.5 0.03 270)',
              line: 'oklch(0.87 0.02 85)',
              accent: 'oklch(0.6 0.12 25)',
              accent2: 'oklch(0.6 0.08 200)',
              accent3: 'oklch(0.74 0.08 60)',
              onCover: 'oklch(0.98 0.01 85)',
              glow: 'oklch(0.65 0.14 320 / 0.45)',
            },
          ],
        }),
      );
      writeFileSync(
        join(designDir, 'themes', 'hoshizora', 'theme.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'hoshizora',
          name: '本地主题',
          cover: 'cover.webp',
          paper: 'oklch(0.97 0.01 85)',
          paper2: 'oklch(0.94 0.01 85)',
          ink: 'oklch(0.2 0.03 270)',
          muted: 'oklch(0.5 0.03 270)',
          line: 'oklch(0.87 0.02 85)',
          accent: 'oklch(0.6 0.12 25)',
          accent2: 'oklch(0.6 0.08 200)',
          accent3: 'oklch(0.74 0.08 60)',
          onCover: 'oklch(0.98 0.01 85)',
          glow: 'oklch(0.65 0.14 320 / 0.45)',
        }),
      );

      process.env.XPIN_DESIGN_DIR = designDir;
      await boot(null);

      const html = await (await fetch(`${server.url}/inbox/${DAY}`)).text();
      expect(html).toContain('<span>本地主题</span>');
      expect(html).toContain('--accent:oklch(0.6 0.12 25)');
    } finally {
      rmSync(designDir, { recursive: true, force: true });
    }
  });
});
