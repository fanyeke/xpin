import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { pickTheme, readThemeManifest, type ThemeManifest } from '../src/web/theme.ts';
import { renderPage, type PageShellInput } from '../src/web/shell.ts';

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');
const manifest: ThemeManifest = readThemeManifest(DESIGN_DIR);
const shinkai = pickTheme(manifest, 'shinkai');

function page(over: Partial<PageShellInput> = {}): string {
  return renderPage({
    title: '12 月 29 日的收件箱',
    theme: shinkai,
    themes: manifest.themes,
    activeNav: 'inbox',
    inboxHref: '/inbox/2026-12-29',
    selfPath: '/inbox/2026-12-29?filter=feedback',
    styles: '.grid-cards{columns:3}',
    body: '<section class="grid-cards">正文</section>',
    script: '/* 页面脚本 */',
    ...over,
  });
}

describe('page shell (the one shell every web page is rendered through)', () => {
  it('maps the theme fields onto the css variables of design/index.html', () => {
    const html = page();
    for (const declaration of [
      '--paper:oklch(0.97 0.01 200)',
      '--paper2:oklch(0.93 0.015 200)',
      '--ink:oklch(0.20 0.03 230)',
      '--muted:oklch(0.50 0.03 230)',
      '--line:oklch(0.86 0.02 200)',
      '--accent:oklch(0.58 0.10 195)',
      '--accent2:oklch(0.62 0.08 160)',
      '--accent3:oklch(0.70 0.08 250)',
      '--onCover:oklch(0.97 0.01 200)',
      '--on-cover:oklch(0.97 0.01 200)',
      '--glow:oklch(0.60 0.12 190 / 0.45)',
    ]) {
      expect(html).toContain(declaration);
    }
  });

  it('draws the banner from the theme cover, framing the sky at the top of the artwork', () => {
    const html = page();
    expect(html).toContain('<img class="cover" src="/themes/shinkai/cover.webp" alt="">');
    expect(html).toMatch(/\.band img\.cover\{[^}]*object-position:50% 0/);
  });

  it('puts the banner title and its subtitle on the paper edge', () => {
    const html = page({ subtitle: '2026-12-29 · 已录 2 分 · 40 句' });
    expect(html).toContain('<h1>12 月 29 日的收件箱</h1>');
    expect(html).toContain('<p class="band-sub">2026-12-29 · 已录 2 分 · 40 句</p>');
    expect(html).toContain('<title>12 月 29 日的收件箱</title>');
  });

  it('lets the document title differ from the banner title', () => {
    expect(page({ title: '时间轴', documentTitle: '时间轴 · 2026-12-29' })).toContain('<title>时间轴 · 2026-12-29</title>');
  });

  it('offers one switcher entry per pack in the manifest, with its dot, its name and the current one marked', () => {
    const html = page();
    const switcher = html.slice(html.indexOf('<div class="themes"'), html.indexOf('</div>', html.indexOf('<div class="themes"')));
    expect(switcher.match(/class="theme"/g)).toHaveLength(3);

    // Every pack in the manifest is reachable, in manifest order.
    for (const theme of manifest.themes) {
      expect(switcher).toContain(`href="/theme/${theme.id}?next=%2Finbox%2F2026-12-29%3Ffilter%3Dfeedback"`);
      expect(switcher).toContain(`<span>${theme.name}</span>`);
      expect(switcher).toContain(`style="background:${theme.accent}"`);
    }

    // Exactly the theme on screen is highlighted.
    expect(switcher.match(/aria-current="true"/g)).toHaveLength(1);
    expect(switcher).toContain(`<a class="theme" href="/theme/shinkai?next=%2Finbox%2F2026-12-29%3Ffilter%3Dfeedback" aria-current="true">`);
  });

  it('links the pages this build serves and marks the one on screen', () => {
    const html = page({ activeNav: 'inbox' });
    expect(html).toContain('<a class="pill" href="/">时间轴</a>');
    expect(html).toContain('<a class="pill" href="/inbox/2026-12-29" aria-current="page">收件箱</a>');
    expect(html).not.toContain('aria-current="page">时间轴');

    const timeline = page({ activeNav: 'timeline', inboxHref: '/inbox/2026-12-29' });
    expect(timeline).toContain('<a class="pill" href="/" aria-current="page">时间轴</a>');
    expect(timeline).not.toContain('aria-current="page">收件箱');
  });

  it('drops the inbox entry when no day is on screen', () => {
    const html = page({ activeNav: 'timeline', inboxHref: undefined });
    expect(html).toContain('href="/" aria-current="page">时间轴');
    expect(html).not.toContain('>收件箱<');
  });

  it('takes a top bar override, so a page set this build does not serve can add its own entries', () => {
    const html = page({
      activeNav: 'admin',
      nav: [
        { id: 'timeline', href: '/', label: '时间轴' },
        { id: 'admin', href: '/admin', label: '管理' },
      ],
    });
    expect(html).toContain('href="/admin" aria-current="page">管理');
    expect(html).not.toContain('>收件箱<');
  });

  it('renders the page body inside main and appends the page script after it', () => {
    const html = page();
    const main = html.slice(html.indexOf('<main>'), html.indexOf('</main>'));
    expect(main).toContain('<section class="grid-cards">正文</section>');
    expect(html.indexOf('/* 页面脚本 */')).toBeGreaterThan(html.indexOf('</main>'));
  });

  it('escapes the title and subtitle it writes into the shell', () => {
    const html = page({ title: '<script>alert(1)</script>', subtitle: '<b>粗</b>' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<p class="band-sub"><b>粗</b></p>');
  });

  it('keeps the shell free of page specific content', () => {
    const html = page({ styles: '', body: '' });
    expect(html).toContain('<!doctype html>');
    expect(html).not.toContain('class="card"');
    expect(html).not.toContain('class="grid-cards"');
  });
});
