import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { pickTheme, readThemeManifest } from '../src/web/theme.ts';
import { renderPage } from '../src/web/shell.ts';

const DESIGN_DIR = join(import.meta.dirname, '..', '..', 'design');
const manifest = readThemeManifest(DESIGN_DIR);
const theme = pickTheme(manifest, undefined);

function styleSheet(): string {
  const html = renderPage({
    title: '时间轴',
    theme,
    themes: manifest.themes,
    activeNav: 'timeline',
    styles: '.grid-cards{columns:1}',
    body: '',
  });
  return html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
}

function reducedMotion(): string {
  const style = styleSheet();
  const start = style.indexOf('@media (prefers-reduced-motion:reduce)');
  expect(start).toBeGreaterThan(-1);
  return style.slice(start);
}

describe('motion (design/DESIGN.md 收件箱与卡片 + design/index.html)', () => {
  it('declares the one curve family and the spring the design ships', () => {
    const style = styleSheet();
    expect(style).toContain('--ease:cubic-bezier(.22,1,.36,1)');
    expect(style).toContain('--spring:cubic-bezier(.34,1.3,.64,1)');
  });

  it('brings a card in on the spring, from slightly smaller', () => {
    const style = styleSheet();
    expect(style).toMatch(/\.card,\.line\{animation:pop \.6s var\(--spring\) both\}/);
    expect(style).toMatch(/@keyframes pop\{0%\{opacity:0;transform:scale\(\.92\)\}100%\{opacity:1;transform:none\}\}/);
  });

  it('staggers the cards 80 ms apart, in the order they are drawn', () => {
    const style = styleSheet();
    expect(style).toContain('.card:nth-of-type(1),.line:nth-of-type(1){animation-delay:0ms}');
    expect(style).toContain('.card:nth-of-type(2),.line:nth-of-type(2){animation-delay:80ms}');
    expect(style).toContain('.card:nth-of-type(3),.line:nth-of-type(3){animation-delay:160ms}');
  });

  it('fades the page in over 240 ms when the browser moves between pages', () => {
    const style = styleSheet();
    expect(style).toMatch(/@keyframes fade-in\{0%\{opacity:0\}100%\{opacity:1\}\}/);
    expect(style).toMatch(/body\{animation:fade-in \.24s var\(--ease\) both\}/);
  });

  it('presses a button down to 0.97 in 180 ms', () => {
    const style = styleSheet();
    expect(style).toMatch(/button,\.pill,\.theme,\[data-feedback\]\{transition:transform \.18s var\(--ease\)\}/);
    expect(style).toContain('transform:scale(.97)');
    expect(style).toMatch(/button:active,\.pill:active,\.theme:active,\[data-feedback\]:active\{transform:scale\(\.97\)\}/);
  });

  it('lets the stars on the cover twinkle slowly, as the only ambient motion', () => {
    const style = styleSheet();
    expect(style).toMatch(/@keyframes tw\{0%,100%\{opacity:\.45\}50%\{opacity:\.95\}\}/);
    expect(style).toMatch(/\.stars\{animation:tw 3\.4s ease-in-out infinite\}/);
  });

  it('emits motion after the page styles, so a page rule cannot lose to the shell', () => {
    const style = styleSheet();
    expect(style.indexOf('.grid-cards{columns:1}')).toBeLessThan(style.indexOf('--spring:'));
  });

  it('turns every animation and transition off when the browser asks for less motion', () => {
    const block = reducedMotion();
    expect(block).toContain('animation:none');
    expect(block).toContain('transition:none');
    expect(block).toContain('transform:none');
    expect(block).toMatch(/body,\.card,\.line,\.stars\{animation:none\}/);
    expect(block).toMatch(/button,\.pill,\.theme,\[data-feedback\]\{transition:none\}/);
    expect(block).not.toContain('0.01ms');
    expect(block).not.toContain('!important');
  });

  it('leaves the reduced motion block as the last word in the sheet', () => {
    const style = styleSheet();
    expect(style.trimEnd().endsWith('}')).toBe(true);
    expect(style.indexOf('@media (prefers-reduced-motion:reduce)')).toBeGreaterThan(style.indexOf('.stars{animation:tw'));
  });
});
