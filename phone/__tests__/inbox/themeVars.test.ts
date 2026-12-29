import {oklchToCss} from '../../src/inbox/oklch';
import {themeCssVars, type ThemeManifest} from '../../src/inbox/themeVars';

/** Copies of design/themes/themes.json entries (the manifests the computer serves). */
const hoshizora: ThemeManifest = {
  id: 'hoshizora',
  name: '星夜列车',
  cover: 'hoshizora/cover.webp',
  motion: 'soft',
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

const yukiyo: ThemeManifest = {
  ...hoshizora,
  id: 'yukiyo',
  name: '雪夜车站',
  cover: 'yukiyo/cover.webp',
  paper: 'oklch(0.98 0.006 260)',
  ink: 'oklch(0.24 0.03 260)',
  accent: 'oklch(0.55 0.09 255)',
  accent2: 'oklch(0.62 0.06 330)',
};

describe('OKLCH 换算', () => {
  // Oracles are the hand-converted tokens already in src/recorder/theme.ts.
  test.each([
    ['oklch(0.975 0.012 85)', '#faf6ee'],
    ['oklch(0.945 0.016 85)', '#f2ece1'],
    ['oklch(0.22 0.03 270)', '#151a29'],
    ['oklch(0.52 0.03 270)', '#62687b'],
    ['oklch(0.87 0.02 85)', '#dad4c6'],
    ['oklch(0.58 0.16 25)', '#c74b47'],
    ['oklch(0.60 0.08 200)', '#3b8f93'],
    ['oklch(0.74 0.08 60)', '#d19f77'],
    ['oklch(0.98 0.01 85)', '#fbf8f1'],
  ])('%s → %s', (value, expected) => {
    expect(oklchToCss(value)).toBe(expected);
  });

  test('带透明度的 oklch 输出 rgba', () => {
    expect(oklchToCss('oklch(0.65 0.14 320 / 0.45)')).toMatch(
      /^rgba\(\d+, \d+, \d+, 0\.45\)$/,
    );
  });

  test('读不懂的颜色返回 null，不猜一个值', () => {
    expect(oklchToCss('oklch(0.5 nope)')).toBeNull();
    expect(oklchToCss('#faf6ee')).toBeNull();
    expect(oklchToCss('')).toBeNull();
  });
});

describe('主题变量映射', () => {
  test('星夜列车映射成 CSS 变量，色值与 RN token 一致', () => {
    expect(themeCssVars(hoshizora)).toMatchObject({
      '--paper': '#faf6ee',
      '--paper2': '#f2ece1',
      '--ink': '#151a29',
      '--muted': '#62687b',
      '--line': '#dad4c6',
      '--accent': '#c74b47',
      '--accent2': '#3b8f93',
      '--accent3': '#d19f77',
      '--onCover': '#fbf8f1',
    });
  });

  test('字体变量给出衬线、无衬线、等宽三套栈', () => {
    const vars = themeCssVars(hoshizora);
    expect(vars['--serif']).toContain('serif');
    expect(vars['--sans']).toContain('sans-serif');
    expect(vars['--mono']).toContain('monospace');
  });

  test('glow 保留透明度', () => {
    expect(themeCssVars(hoshizora)['--glow']).toMatch(/^rgba\(/);
  });

  test('换主题后强调色与纸色跟着换', () => {
    const a = themeCssVars(hoshizora);
    const b = themeCssVars(yukiyo);
    expect(b['--accent']).not.toBe(a['--accent']);
    expect(b['--accent2']).not.toBe(a['--accent2']);
    expect(b['--paper']).not.toBe(a['--paper']);
    // 没改的字段仍是同一套色
    expect(b['--muted']).toBe(a['--muted']);
  });

  test('卡片底色比纸面更白一档', () => {
    const vars = themeCssVars(hoshizora);
    const card = vars['--card'];
    expect(card).toMatch(/^#[0-9a-f]{6}$/);
    expect(card).not.toBe(vars['--paper']);
  });

  test('解析不出的颜色不写变量，交给基础样式兜底', () => {
    const broken = {...hoshizora, accent: 'oklch(broken)', line: ''};
    const vars = themeCssVars(broken);
    expect(vars['--accent']).toBeUndefined();
    expect(vars['--line']).toBeUndefined();
    expect(vars['--paper']).toBe('#faf6ee');
  });
});
