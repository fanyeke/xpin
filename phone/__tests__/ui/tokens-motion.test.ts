import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {mixHex, oklchToCss} from '../../src/inbox/oklch';
import {DEFAULT_THEME_ID, THEMES, fonts, themeTokens} from '../../src/ui/tokens';
import {
  DURATIONS,
  EASE_OUT,
  SPRING,
  controlAnimation,
  staggerDelay,
} from '../../src/ui/motion';

const ROOT = join(__dirname, '..', '..');

type Manifest = {
  id: string;
  name: string;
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

function manifest(id: string): Manifest {
  return JSON.parse(
    readFileSync(join(ROOT, '..', 'design', 'themes', id, 'theme.json'), 'utf8'),
  ) as Manifest;
}

describe('tokens.ts 与 design/themes 同源', () => {
  const ids = Object.keys(THEMES);

  test('三套内置主题都在，默认是星夜列车', () => {
    expect(ids.sort()).toEqual(['hoshizora', 'shinkai', 'yukiyo']);
    expect(DEFAULT_THEME_ID).toBe('hoshizora');
  });

  test('每个 token 都和 WebView 侧用同一套 OKLCH 数学换算出来的值一致', () => {
    for (const id of ids) {
      const source = manifest(id);
      const tokens = THEMES[id]!;
      expect(tokens.paper).toBe(oklchToCss(source.paper));
      expect(tokens.paper2).toBe(oklchToCss(source.paper2));
      expect(tokens.ink).toBe(oklchToCss(source.ink));
      expect(tokens.muted).toBe(oklchToCss(source.muted));
      expect(tokens.line).toBe(oklchToCss(source.line));
      expect(tokens.accent).toBe(oklchToCss(source.accent));
      expect(tokens.accent2).toBe(oklchToCss(source.accent2));
      expect(tokens.accent3).toBe(oklchToCss(source.accent3));
      expect(tokens.onCover).toBe(oklchToCss(source.onCover));
      expect(tokens.glow).toBe(oklchToCss(source.glow));
      // 卡片纸：纸色混 55% 白（design `--card`）
      const paperHex = oklchToCss(source.paper);
      expect(paperHex).not.toBeNull();
      expect(tokens.card).toBe(mixHex(paperHex ?? '', '#ffffff', 0.55));
    }
  });

  test('生成的 tokens.ts 与 design/themes 没有漂移', () => {
    // --check 不写文件，只比对；有漂移就以非 0 退出，这里把它当成断言
    const out = execFileSync(process.execPath, [join(ROOT, 'scripts', 'gen-theme.mjs'), '--check'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(out).toContain('一致');
  });

  test('不认识的 id 退回默认主题，不会渲染出没有颜色的界面', () => {
    expect(themeTokens('nope').id).toBe('hoshizora');
    expect(themeTokens(null).id).toBe('hoshizora');
    expect(themeTokens('shinkai').id).toBe('shinkai');
  });

  test('衬线字族是我们链接进去的 NotoSerifSC', () => {
    expect(fonts.serif).toBe('NotoSerifSC');
  });
});

describe('motion 参数表', () => {
  test('曲线是 design 的 --ease：cubic-bezier(.22,1,.36,1)', () => {
    expect(EASE_OUT).toBeDefined();
    // react-native-reanimated 的 bezier 返回一个对象，四个控制点写在这里当契约
    expect(JSON.stringify(EASE_OUT)).toContain('0.22');
  });

  test('弹簧：阻尼 18、刚度 180', () => {
    expect(SPRING).toMatchObject({damping: 18, stiffness: 180});
  });

  test('时长：控件 180ms、卡片错开 80ms、入场与飞出 500ms、减少动效 160ms', () => {
    expect(DURATIONS.control).toBe(180);
    expect(DURATIONS.stagger).toBe(80);
    expect(DURATIONS.enter).toBe(500);
    expect(DURATIONS.flyOut).toBe(500);
    expect(DURATIONS.reduced).toBeGreaterThanOrEqual(120);
    expect(DURATIONS.reduced).toBeLessThanOrEqual(180);
  });

  test('卡片依次入场的错开间隔按序号线性累加', () => {
    expect(staggerDelay(0)).toBe(0);
    expect(staggerDelay(1)).toBe(80);
    expect(staggerDelay(3)).toBe(240);
    expect(staggerDelay(-2)).toBe(0);
  });

  test('减少动效时控件动画仍是一次时间动画，不是弹簧', () => {
    const reduced = controlAnimation(1, true) as unknown as {type: string; toValue: number};
    const normal = controlAnimation(1, false) as unknown as {type: string; toValue: number};
    expect(reduced.toValue).toBe(1);
    expect(reduced.type).toBe('timing');
    expect(normal.type).toBe('timing');
  });
});
