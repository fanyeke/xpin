/**
 * Theme context for the UI library: the screens hand in the theme pack the computer serves, and
 * every component reads the same tokens through `useTheme()`.
 *
 * The three packs that ship in `design/themes/` come from the generated `tokens.ts` (identical to
 * the web side); a fourth pack added on the computer later is converted with the same OKLCH math.
 * With no pack at all (offline, not paired yet) the built-in 星夜列车 tokens and cover are used, so
 * the first screen never renders without art or colour.
 */

import React, {createContext, useContext, useMemo} from 'react';
import type {ImageSourcePropType} from 'react-native';
import {themeCssVars, type ThemeManifest} from '../inbox/themeVars';
import {mixHex} from '../inbox/oklch';
import {DEFAULT_THEME_ID, THEMES, themeTokens} from './tokens';
import type {ThemeTokens} from './tokens';

/** The cover that ships with the app: 星夜列车, used whenever no computer cover is available. */
export const BUILTIN_COVER: ImageSourcePropType = require('../assets/covers/hoshizora.webp');

const DEFAULT_THEME: ThemeTokens = themeTokens(DEFAULT_THEME_ID);

const ThemeContext = createContext<ThemeTokens>(DEFAULT_THEME);

/**
 * Tokens for a theme pack. A known pack id reuses the generated tokens; an unknown pack is
 * converted from its manifest so a new theme folder on the computer works without a phone build.
 */
export function tokensFor(manifest: ThemeManifest | null | undefined): ThemeTokens {
  if (manifest == null) return DEFAULT_THEME;
  const generated = THEMES[manifest.id];
  if (generated !== undefined) return generated;

  const vars = themeCssVars(manifest);
  const paper = vars['--paper'] ?? DEFAULT_THEME.paper;
  return {
    id: manifest.id,
    name: manifest.name,
    paper,
    paper2: vars['--paper2'] ?? DEFAULT_THEME.paper2,
    card: vars['--card'] ?? mixHex(paper, '#ffffff', 0.55) ?? DEFAULT_THEME.card,
    ink: vars['--ink'] ?? DEFAULT_THEME.ink,
    muted: vars['--muted'] ?? DEFAULT_THEME.muted,
    line: vars['--line'] ?? DEFAULT_THEME.line,
    accent: vars['--accent'] ?? DEFAULT_THEME.accent,
    accent2: vars['--accent2'] ?? DEFAULT_THEME.accent2,
    accent3: vars['--accent3'] ?? DEFAULT_THEME.accent3,
    onCover: vars['--onCover'] ?? DEFAULT_THEME.onCover,
    glow: vars['--glow'] ?? DEFAULT_THEME.glow,
  };
}

/**
 * Cover art for a screen. Once paired, the computer's `/themes/<id>/cover.webp` wins; before that
 * (or when the request fails) the bundled 星夜列车 cover keeps the screen from going flat.
 */
export function coverSource(coverUri: string | null | undefined): ImageSourcePropType {
  if (typeof coverUri === 'string' && coverUri.trim() !== '') return {uri: coverUri};
  return BUILTIN_COVER;
}

export function ThemeProvider({
  theme,
  children,
}: {
  theme?: ThemeTokens;
  children: React.ReactNode;
}) {
  return <ThemeContext.Provider value={theme ?? DEFAULT_THEME}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeTokens {
  return useContext(ThemeContext);
}

/** Convenience for screens that hold a theme pack manifest rather than tokens. */
export function useThemeFor(manifest: ThemeManifest | null | undefined): ThemeTokens {
  return useMemo(() => tokensFor(manifest), [manifest]);
}
