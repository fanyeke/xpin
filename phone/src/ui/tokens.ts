/**
 * 设计 token（由 phone/scripts/gen-theme.mjs 从 design/themes/ 生成，不要手改）。
 *
 * 改主题颜色请改 design/themes/<id>/theme.json 再跑 `node phone/scripts/gen-theme.mjs`。
 * 颜色全部从 OKLCH 换算成 RN 能读的 #rrggbb / rgba()，与 WebView 侧的 themeVars 同源。
 */

export type ThemeTokens = {
  id: string;
  name: string;
  /** 纸面：整屏的底，也是正文区的底。 */
  paper: string;
  /** 纸面下沉一档：分段控件底、证据条、输入框。 */
  paper2: string;
  /** 卡片纸：比纸面再亮一点（纸色混 55% 白）。 */
  card: string;
  ink: string;
  muted: string;
  line: string;
  /** 唯一的主强调色，只给一个主操作。 */
  accent: string;
  accent2: string;
  accent3: string;
  /** 压在封面上的近白字。 */
  onCover: string;
  /** 纸面顶部的氛围光，取自封面主色。 */
  glow: string;
};

export const DEFAULT_THEME_ID = 'hoshizora';

export const THEMES: Record<string, ThemeTokens> = {
  hoshizora: {
    id: "hoshizora",
    name: "星夜列车",
    paper: "#faf6ee",
    paper2: "#f2ece1",
    card: "#fdfbf7",
    ink: "#151a29",
    muted: "#62687b",
    line: "#dad4c6",
    accent: "#c74b47",
    accent2: "#3b8f93",
    accent3: "#d19f77",
    onCover: "#fbf8f1",
    glow: "rgba(180, 113, 196, 0.45)",
  },
  shinkai: {
    id: "shinkai",
    name: "深海车站",
    paper: "#eef7f8",
    paper2: "#ddebec",
    card: "#f7fbfc",
    ink: "#061821",
    muted: "#526771",
    line: "#c3d5d6",
    accent: "#008c8d",
    accent2: "#599576",
    accent3: "#78a3cf",
    onCover: "#eef7f8",
    glow: "rgba(0, 150, 144, 0.45)",
  },
  yukiyo: {
    id: "yukiyo",
    name: "雪夜车站",
    paper: "#f6f9fd",
    paper2: "#e7ebf2",
    card: "#fbfcfe",
    ink: "#171f2e",
    muted: "#686f7b",
    line: "#d4d8de",
    accent: "#4c73a5",
    accent2: "#9b7998",
    accent3: "#c79071",
    onCover: "#f6f9fc",
    glow: "rgba(104, 168, 199, 0.4)",
  },
};

/** Theme independent tokens straight from design/index.html `:root`. */
export const shared = {
  star: "#ffffff",
  island: "#010203",
  scrim: "rgba(2, 3, 9, 0.5)",
  scrimText: "rgba(2, 3, 9, 0.6)",
  dim: "rgba(2, 3, 9, 0.35)",
  coverText: "rgba(241, 238, 231, 0.88)",
  glassLine: "rgba(255, 255, 255, 0.45)",
  glassHi: "rgba(255, 255, 255, 0.6)",
  successInk: "#1d6835",
  warning: "#dfa11a",
  /** 玻璃控件的底：纸色 55% 不透明。 */
  glassFillAlpha: 0.55,
  /** 画上的遮罩：封面顶部压暗，保证 onCover 字的对比。 */
  scrimAlpha: 0.28,
} as const;

/** React Native 阴影配方（design/index.html 的 --shadow-*）。 */
export const shadows = {
  card: {
    shadowColor: "#202e47",
    shadowOffset: {width: 0, height: 8},
    shadowOpacity: 0.1,
    shadowRadius: 24,
    elevation: 3,
  },
  deck: {
    shadowColor: "#111524",
    shadowOffset: {width: 0, height: 20},
    shadowOpacity: 0.14,
    shadowRadius: 40,
    elevation: 6,
  },
  sheet: {
    shadowColor: "#000000",
    shadowOffset: {width: 0, height: -12},
    shadowOpacity: 0.14,
    shadowRadius: 32,
    elevation: 8,
  },
  glass: {
    shadowColor: "#111524",
    shadowOffset: {width: 0, height: 6},
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 2,
  },
} as const;

export const radii = {sheet: 28, card: 20, tag: 16, input: 12, pill: 999} as const;

export const spacing = {xs: 4, sm: 8, md: 16, lg: 24} as const;

/**
 * 三档字族：衬线只给标题，正文走系统无衬线，数字与标签走等宽。
 *
 * NotoSerifSC 是 600 字重的静态字面，用 normal 字重渲染即可；
 * 再加 fontWeight 会去找不存在的 NotoSerifSC_bold.ttf，Android 会掉回系统无衬线。
 */
export const fonts = {serif: 'NotoSerifSC', sans: 'sans-serif', mono: 'monospace'} as const;

/** 一档主题；未知 id 退回默认主题，不会渲染出没有颜色的界面。 */
export function themeTokens(id: string | null | undefined): ThemeTokens {
  if (id != null && THEMES[id] !== undefined) return THEMES[id];
  return THEMES[DEFAULT_THEME_ID] ?? Object.values(THEMES)[0]!;
}
