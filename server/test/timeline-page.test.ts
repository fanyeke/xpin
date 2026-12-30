import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { buildDayTimeline } from '../src/timeline/day-timeline.ts';
import { pickTheme, readThemeManifest } from '../src/web/theme.ts';
import { renderTimelinePage, type TimelinePageInput } from '../src/web/timeline-page.ts';
import type { SegmentRecord, Utterance } from '../src/types.ts';

const at = (h: number, m: number, s = 0): Date => new Date(2026, 11, 29, h, m, s);
const DAY = '2026-12-29';

const segment: SegmentRecord = {
  id: 'inbox-talk-1111aaaa',
  day: DAY,
  startedAt: at(9, 59).toISOString(),
  durationMs: 120_000,
  format: 'wav',
  sampleRate: 16_000,
  trigger: 'inbox',
  deviceId: 'local',
  sourceName: 'talk.wav',
  state: 'transcribed',
  path: `audio/${DAY}/inbox-talk-1111aaaa.wav`,
};

function utterance(id: string, startedAt: Date, offsetMs: number, text: string, durationMs = 3000): Utterance {
  return {
    id,
    day: DAY,
    start: new Date(startedAt.getTime() + offsetMs).toISOString(),
    end: new Date(startedAt.getTime() + offsetMs + durationMs).toISOString(),
    text,
    segmentId: segment.id,
    offsetMs,
    asrProvider: 'whisper.cpp',
  };
}

function timeline(utterances: Utterance[], segments: SegmentRecord[] = [segment]) {
  return buildDayTimeline({ day: DAY, segments, utterances });
}

const days = [{ day: DAY, segmentCount: 1, utteranceCount: 2, recordedMs: 120_000 }];

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');
const manifest = readThemeManifest(DESIGN_DIR);
const theme = pickTheme(manifest, undefined);

/** The page as the route renders it: the manifest's default pack plus every pack for the switcher. */
function page(over: Partial<TimelinePageInput> = {}): string {
  return renderTimelinePage({
    days,
    timeline: undefined,
    inboxPath: '/srv/xpin/data/inbox',
    theme,
    themes: manifest.themes,
    ...over,
  });
}

describe('timeline page (docs/04 §8.1, design/DESIGN.md tokens)', () => {
  it('groups sentences under their local hour and links each one to its audio offset', () => {
    const html = page({
      days,
      timeline: timeline([
        utterance('u0', at(9, 59, 30), 60, '九点五十九那句'),
        utterance('u1', at(10, 0, 0), 4430, '十点整那句'),
      ]),
      inboxPath: '/srv/xpin/data/inbox',
    });

    const nine = html.indexOf('9 时');
    const ten = html.indexOf('10 时');
    expect(nine).toBeGreaterThan(-1);
    expect(ten).toBeGreaterThan(nine);
    expect(html.indexOf('九点五十九那句')).toBeLessThan(ten);

    expect(html).toContain('data-segment="inbox-talk-1111aaaa"');
    expect(html).toContain('data-offset="4430"');
    expect(html).toContain('data-end="7430"');
    expect(html).toContain('10:00:04');
    expect(html).toContain('/v1/audio/');
  });

  it('shows the gaps with a human readable reason', () => {
    const failed: SegmentRecord = {
      ...segment,
      id: 'inbox-lost-2222bbbb',
      startedAt: at(10, 0, 0).toISOString(),
      state: 'failed',
      error: 'whisper-cli failed (exit 1)',
    };
    const html = page({
      days,
      timeline: timeline([utterance('u0', at(9, 59, 30), 0, '一句话')], [segment, failed]),
      inboxPath: '/srv/xpin/data/inbox',
    });

    expect(html).toContain('class="gap"');
    expect(html).toContain('没转出来');
  });

  it('escapes transcribed text so a transcript can never inject markup', () => {
    const html = page({
      days,
      timeline: timeline([utterance('u0', at(10, 0, 0), 0, '<script>alert(1)</script>')]),
      inboxPath: '/srv/xpin/data/inbox',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('offers a day switcher and marks the day on screen', () => {
    const html = page({
      days: [...days, { day: '2026-12-28', segmentCount: 3, utteranceCount: 12, recordedMs: 600_000 }],
      timeline: timeline([utterance('u0', at(10, 0, 0), 0, '一句话')]),
      inboxPath: '/srv/xpin/data/inbox',
    });

    expect(html).toContain('href="/?day=2026-12-28"');
    expect(html).toMatch(/<a[^>]*href="\/\?day=2026-12-29"[^>]*aria-current="page"/);
  });

  it('explains where to drop audio when nothing has been received yet', () => {
    const html = page({ days: [], timeline: undefined, inboxPath: '/srv/xpin/data/inbox' });

    expect(html).toContain('/srv/xpin/data/inbox');
    expect(html).toContain('还没有');
    expect(html).not.toContain('data-segment=');
  });

  it('lets the browser fetch audio metadata up front, so the first click can seek and play', () => {
    // Checked in a real browser: with preload="none" the element stays at readyState 0 and the
    // loadedmetadata handler never fires, so clicking a line only marked it without playing.
    const html = page({
      days,
      timeline: timeline([utterance('u0', at(10, 0, 0), 0, '一句话')]),
      inboxPath: '/srv/xpin/data/inbox',
    });

    expect(html).toContain('<audio id="player" preload="metadata">');
  });

  it('uses the paper and ink tokens from the design system', () => {
    const html = page({
      days,
      timeline: timeline([utterance('u0', at(10, 0, 0), 0, '一句话')]),
      inboxPath: '/srv/xpin/data/inbox',
    });

    expect(html).toContain('--paper:oklch(0.975 0.012 85)');
    expect(html).toContain('--ink:oklch(0.22 0.03 270)');
    expect(html).toContain("'Noto Serif SC','Songti SC','Source Serif 4',serif");
    expect(html).toContain('--radius-card:20px');
  });
});

describe('timeline page through the shared shell (v0.1.7)', () => {
  it('renders inside the shell: theme variables, cover banner, switcher and motion', () => {
    const html = page({
      theme: pickTheme(manifest, 'yukiyo'),
      timeline: timeline([utterance('u0', at(10, 0, 0), 0, '一句话')]),
    });

    expect(html).toContain('--paper:oklch(0.98 0.006 260)');
    expect(html).toContain('--accent:oklch(0.55 0.09 255)');
    expect(html).toContain('<img class="cover" src="/themes/yukiyo/cover.webp" alt="">');
    expect(html).toContain('<h1>时间轴</h1>');
    expect(html).toContain('<title>时间轴 · 2026-12-29</title>');
    expect(html).toContain('class="themes"');
    expect(html.match(/class="theme"/g)).toHaveLength(3);
    expect(html).toContain('@media (prefers-reduced-motion:reduce)');
  });

  it('marks the timeline in the top bar and links the inbox of the day on screen', () => {
    const html = page({ timeline: timeline([utterance('u0', at(10, 0, 0), 0, '一句话')]) });

    expect(html).toContain('<a class="pill" href="/" aria-current="page">时间轴</a>');
    expect(html).toContain('<a class="pill" href="/inbox/2026-12-29">收件箱</a>');
  });

  it('offers no inbox entry while no day is on screen, and keeps the switcher on this page', () => {
    const html = page({ theme: pickTheme(manifest, 'shinkai') });

    expect(html).not.toContain('>收件箱<');
    expect(html).toContain('href="/theme/shinkai?next=%2F"');
  });

  it('brings the day summary under the banner title', () => {
    const html = page({ timeline: timeline([utterance('u0', at(10, 0, 0), 0, '一句话')]) });

    expect(html).toContain('<p class="band-sub">2026-12-29 · 已录 2 分 · 1 句 · 缺口 0 秒</p>');
  });
});

describe('timeline page after retention (docs/04 §9.3)', () => {
  it('marks a line whose original audio was purged and keeps its text', () => {
    const purged: SegmentRecord = { ...segment, state: 'purged' };
    const html = page({ timeline: timeline([utterance('u0', at(9, 59, 30), 60, '这句的原音已经清掉')], [purged]) });

    expect(html).toContain('data-purged="1"');
    expect(html).toContain('原音已清理');
    expect(html).toContain('这句的原音已经清掉');
  });

  it('leaves a line inside the retention window playable as before', () => {
    const html = page({ timeline: timeline([utterance('u0', at(9, 59, 30), 60, '这段还能听')]) });

    expect(html).not.toContain('data-purged=');
    expect(html).not.toContain('原音已清理');
    expect(html).toContain('data-offset="60"');
  });
});
