import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { loadThemes, pickTheme } from '../src/web/theme.ts';
import { renderInboxPage } from '../src/web/inbox-page.ts';
import type { CardEvidence, CardRecord, RunRecord } from '../src/types.ts';

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');
const DAY = '2026-12-29';

function evidence(over: Partial<CardEvidence> = {}): CardEvidence {
  return {
    // Local clock so the assertion below does not depend on the machine timezone.
    start: new Date(2026, 11, 29, 14, 2, 0).toISOString(),
    end: new Date(2026, 11, 29, 14, 2, 15).toISOString(),
    segmentId: 'inbox-talk-1111aaaa',
    offsetMs: 8000,
    quote: '文档我周三前给你',
    ...over,
  };
}

function card(over: Partial<CardRecord> = {}): CardRecord {
  return {
    id: `c-${DAY}-01`,
    day: DAY,
    template: 'event',
    title: '答应周三前给文档',
    html: '<h4>答应周三前给文档</h4><blockquote>“文档我周三前给你。”</blockquote>',
    eventIds: ['ev-2026-12-29-1'],
    evidence: [evidence()],
    feedback: null,
    createdAt: '2026-12-29T23:30:00.000Z',
    runId: 1,
    ...over,
  };
}

function run(over: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 1,
    day: DAY,
    started: new Date(2026, 11, 29, 23, 30, 0).toISOString(),
    finished: new Date(2026, 11, 29, 23, 31, 5).toISOString(),
    tokens: 1500,
    cost: null,
    status: 'done',
    stage: 'done',
    error: null,
    calls: [],
    ...over,
  };
}

function render(over: Partial<Parameters<typeof renderInboxPage>[0]> = {}): string {
  const manifest = loadThemes(DESIGN_DIR);
  return renderInboxPage({
    day: DAY,
    cards: [card()],
    days: [{ day: DAY, segmentCount: 3, utteranceCount: 40, recordedMs: 600_000 }],
    theme: pickTheme(manifest, undefined),
    themes: manifest.themes,
    filter: 'all',
    ...over,
  });
}

describe('themes (design/themes/themes.json)', () => {
  it('reads the manifest the design ships', () => {
    const manifest = loadThemes(DESIGN_DIR);
    expect(manifest.default).toBe('hoshizora');
    expect(manifest.themes.map((theme) => theme.id)).toEqual(['hoshizora', 'shinkai', 'yukiyo']);
    expect(manifest.themes[0]!.cover).toBe('hoshizora/cover.webp');
    expect(manifest.themes[0]!.paper).toBe('oklch(0.975 0.012 85)');
  });

  it('falls back to the built-in default theme when the manifest cannot be read', () => {
    const manifest = loadThemes('/definitely/not/a/design/dir');
    expect(manifest.default).toBe('hoshizora');
    expect(manifest.themes).toHaveLength(1);
    expect(manifest.themes[0]!.cover).toBe('hoshizora/cover.webp');
  });

  it('picks the requested theme, or the default when it is unknown', () => {
    const manifest = loadThemes(DESIGN_DIR);
    expect(pickTheme(manifest, 'shinkai').cover).toBe('shinkai/cover.webp');
    expect(pickTheme(manifest, 'ghost').id).toBe('hoshizora');
    expect(pickTheme(manifest, undefined).id).toBe('hoshizora');
  });
});

describe('inbox page (docs/04 §8.2 cover banner, three columns, per-card shell)', () => {
  it('renders the cover banner with the theme cover and the day title', () => {
    const html = render();
    expect(html).toContain('<img class="cover" src="/themes/hoshizora/cover.webp"');
    expect(html).toContain('12 月 29 日的收件箱');
    expect(html).toContain('--accent:oklch(0.58 0.16 25)');
  });

  it('uses the theme asked for in the query string', () => {
    const manifest = loadThemes(DESIGN_DIR);
    const html = render({ theme: pickTheme(manifest, 'shinkai') });
    expect(html).toContain('src="/themes/shinkai/cover.webp"');
    expect(html).toContain('--accent:oklch(0.58 0.10 195)');
  });

  it('lays out the cards in a three column masonry that collapses to one on a phone', () => {
    const html = render();
    expect(html).toMatch(/\.grid-cards\{[^}]*columns:3/);
    expect(html).toMatch(/@media \(max-width:760px\)[\s\S]*columns:1/);
  });

  it('renders each card with its template label, time, body html and footer', () => {
    const html = render();
    expect(html).toContain('<article class="card event" data-card="c-2026-12-29-01"');
    expect(html).toContain('<span>发生了什么</span>');
    expect(html).toContain('<span class="when">14:02</span>');
    expect(html).toContain('<h4>答应周三前给文档</h4>');
    expect(html).toContain('class="card event"');
  });

  it('labels a template the Agent invented with its own name', () => {
    const html = render({ cards: [card({ template: 'meeting-grid' })] });
    expect(html).toContain('<span>meeting-grid</span>');
  });

  it('puts a play button on the evidence, wired to the audio endpoint with the offset', () => {
    const html = render();
    expect(html).toContain('class="play"');
    expect(html).toMatch(/<button class="play"[^>]*data-segment="inbox-talk-1111aaaa"[^>]*data-offset="8000"[^>]*data-end="23000"/);
    expect(html).toContain('/v1/audio/');
    expect(html).toContain('片段 aaaa · 0:08');
  });

  it('shows one play button per evidence and a count when there are several', () => {
    const html = render({
      cards: [card({ evidence: [evidence(), evidence({ segmentId: 'pixel8-0007', offsetMs: 2000 })] })],
    });
    expect(html.match(/class="play"/g)).toHaveLength(2);
    expect(html).toContain('2 段证据');
  });

  it('offers the three feedback links on a card nobody has judged yet', () => {
    const html = render();
    expect(html).toContain('data-feedback="useful"');
    expect(html).toContain('data-feedback="not_useful"');
    expect(html).toContain('data-feedback="dont_show_again"');
    expect(html).toContain('有用');
    expect(html).toContain('没用');
    expect(html).toContain('不再推');
    expect(html).toContain('/v1/cards/');
  });

  it('shows already recorded feedback as noted instead of the links', () => {
    const html = render({ cards: [card({ feedback: 'useful' })] });
    expect(html).toContain('已记下');
    expect(html).not.toContain('data-feedback="useful"');
  });

  it('filters to the cards with feedback when asked', () => {
    const cards = [card(), card({ id: `c-${DAY}-02`, title: '第二条', feedback: 'not_useful' })];
    const html = render({ cards, filter: 'feedback' });
    expect(html).toContain('第二条');
    expect(html).not.toContain('<article class="card event" data-card="c-2026-12-29-01"');
    expect(html).toContain('已反馈 1');
    expect(html).toContain('全部');
  });

  it('shows a generate hint instead of an empty grid when the day has no cards', () => {
    const html = render({ cards: [] });
    expect(html).toContain('这一天还没有卡片');
    expect(html).toContain('data-generate');
    expect(html).toContain('/v1/inbox/2026-12-29/generate');
  });

  it('escapes the card title it puts in the shell', () => {
    const html = render({ cards: [card({ title: '<script>alert(1)</script>' })] });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('links to the other days and the timeline page', () => {
    const html = render({
      days: [
        { day: DAY, segmentCount: 3, utteranceCount: 40, recordedMs: 600_000 },
        { day: '2026-12-28', segmentCount: 2, utteranceCount: 20, recordedMs: 300_000 },
      ],
    });
    expect(html).toContain('href="/inbox/2026-12-28"');
    expect(html).toContain('href="/?day=2026-12-29"');
  });
});
 
describe('inbox page cost subtotal and async generate (v0.1.6)', () => {
  it('polls the run endpoint and shows the stage while the cards are being written', () => {
    const html = render({ cards: [] });
    expect(html).toContain('/v1/runs/');
    expect(html).toContain('排队中');
    expect(html).toContain('在抽事件');
    expect(html).toContain('在写卡片');
    expect(html).toContain('在整理记忆');
    expect(html).toContain('data-generate="/v1/inbox/2026-12-29/generate"');
  });

  it('renders the day cost subtotal from the runs of that day', () => {
    const html = render({
      runs: [
        run(),
        run({
          id: 2,
          started: new Date(2026, 11, 29, 23, 40, 0).toISOString(),
          finished: new Date(2026, 11, 29, 23, 42, 14).toISOString(),
          tokens: 2100,
        }),
      ],
    });
    expect(html).toContain('class="cost"');
    expect(html).toContain('这一天生成过 2 次');
    expect(html).toContain('合计 3600 tokens');
    expect(html).toContain('用时 199 秒');
  });

  it('says the token count is unknown when a run reported none, instead of calling it zero', () => {
    const html = render({ runs: [run({ tokens: null })] });
    expect(html).toContain('合计 tokens 未知');
    expect(html).not.toContain('合计 0 tokens');
  });

  it('shows no cost line when the day has never been generated', () => {
    const html = render({ runs: [] });
    expect(html).not.toContain('class="cost"');
    expect(html).not.toContain('tokens');
  });
});

describe('inbox page through the shared shell (v0.1.7)', () => {
  const manifest = loadThemes(DESIGN_DIR);

  it('renders inside the shell: theme variables, cover banner, switcher and motion', () => {
    const html = render({ theme: pickTheme(manifest, 'shinkai') });

    expect(html).toContain('--paper:oklch(0.97 0.01 200)');
    expect(html).toContain('--accent:oklch(0.58 0.10 195)');
    expect(html).toContain('--on-cover:oklch(0.97 0.01 200)');
    expect(html).toContain('<img class="cover" src="/themes/shinkai/cover.webp" alt="">');
    expect(html).toContain('<h1>12 月 29 日的收件箱</h1>');
    expect(html.match(/class="theme"/g)).toHaveLength(3);
    expect(html).toContain('aria-current="true"><i style="background:oklch(0.58 0.10 195)"></i><span>深海车站</span>');
    expect(html).toContain('@media (prefers-reduced-motion:reduce)');
  });

  it('marks the inbox in the top bar and keeps the filter when the theme is switched', () => {
    const html = render({ filter: 'feedback', cards: [card({ feedback: 'useful' })] });

    expect(html).toContain('<a class="pill" href="/">时间轴</a>');
    expect(html).toContain('<a class="pill" href="/inbox/2026-12-29" aria-current="page">收件箱</a>');
    expect(html).toContain('href="/theme/shinkai?next=%2Finbox%2F2026-12-29%3Ffilter%3Dfeedback"');
  });

  it('keeps the count and filter chips out of the banner, under it with the day switcher', () => {
    const html = render();
    const band = html.slice(html.indexOf('<header class="band">'), html.indexOf('</header>'));
    expect(band).not.toContain('已反馈');
    expect(html).toContain('class="filters"');
    expect(html).toContain('1 张');
    expect(html).toContain('全部');
  });
});
