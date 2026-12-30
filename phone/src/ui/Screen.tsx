/**
 * Screen: the four layers of the design, bottom to top — cover art, star field, the fade/mask that
 * lets type sit on the art, the paper sheet with its ambient glow, and the glass controls.
 *
 * `fade` picks which of the three cover treatments the mockup defines (design/index.html
 * `.cover`, `.cover.top`, `.cover.dim`); a screen that has no paper (the inbox) drops `sheetTop`
 * and lays its own content over the art. Safe-area insets are applied here so no screen has to.
 */

import React from 'react';
import {Image, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';
import {rgbOnly} from './color';
import {Icon} from './Icon';
import {absoluteFill} from './layout';
import {Sheet} from './Sheet';
import {Stars} from './Stars';
import {coverSource, useTheme} from './theme';
import {radii, shadows, shared, spacing} from './tokens';

/** The three cover treatments of design/index.html. */
export type ScreenFade = 'home' | 'top' | 'dim';

type Props = {
  /** Remote cover of the current theme pack; `null` falls back to the bundled 星夜列车 cover. */
  coverUri?: string | null;
  fade?: ScreenFade;
  /** Distance from the top of the screen where the paper starts (px). Omit for no paper. */
  sheetTop?: number;
  sheetSnapTops?: number[];
  onSheetSnap?: (top: number) => void;
  /** Type that sits on the cover above the sheet (title, segmented control). */
  header?: React.ReactNode;
  /** Fixed bottom bar; sits above the sheet, inside the safe area. */
  bottomBar?: React.ReactNode;
  /** Back affordance on the top-left corner (glass disc). */
  onBack?: () => void;
  scroll?: boolean;
  children?: React.ReactNode;
  testID?: string;
  coverTestID?: string;
  maskTestID?: string;
  starsTestID?: string;
  sheetTestID?: string;
  headerStyle?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
};

type FadeStop = {offset: number; color: string; opacity: number};

function fadeStops(fade: ScreenFade, paper: string): FadeStop[] {
  switch (fade) {
    case 'top':
      return [
        {offset: 0, color: rgbOnly(shared.scrim), opacity: 0.5},
        {offset: 0.32, color: rgbOnly(shared.scrim), opacity: 0},
        {offset: 0.52, color: paper, opacity: 0},
        {offset: 0.68, color: paper, opacity: 1},
        {offset: 1, color: paper, opacity: 1},
      ];
    case 'dim':
      return [
        {offset: 0, color: rgbOnly(shared.dim), opacity: 0.35},
        {offset: 0.3, color: rgbOnly(shared.dim), opacity: 0},
        {offset: 0.52, color: paper, opacity: 1},
        {offset: 1, color: paper, opacity: 1},
      ];
    case 'home':
    default:
      return [
        {offset: 0, color: paper, opacity: 0},
        {offset: 0.4, color: paper, opacity: 0},
        {offset: 0.64, color: paper, opacity: 1},
        {offset: 1, color: paper, opacity: 1},
      ];
  }
}

export function Screen({
  coverUri = null,
  fade = 'home',
  sheetTop,
  sheetSnapTops,
  onSheetSnap,
  header,
  bottomBar,
  onBack,
  scroll = false,
  children,
  testID,
  coverTestID = 'screen-cover',
  maskTestID = 'screen-mask',
  starsTestID = 'screen-stars',
  sheetTestID = 'screen-sheet',
  headerStyle,
  contentStyle,
}: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const gradientId = `fade-${React.useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const stops = fadeStops(fade, theme.paper);

  const body =
    scroll && sheetTop !== undefined ? (
      <ScrollView
        testID="screen-scroll"
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, contentStyle]}
        showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    ) : (
      <View style={[styles.fillContent, contentStyle]}>{children}</View>
    );

  return (
    <View testID={testID} style={[styles.root, {backgroundColor: theme.ink}]}>
      <Image
        testID={coverTestID}
        source={coverSource(coverUri)}
        style={styles.coverImage}
        resizeMode="cover"
      />
      <Stars testID={starsTestID} />
      <View testID={maskTestID} pointerEvents="none" style={styles.cover}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
              {stops.map((stop, index) => (
                <Stop
                  key={index}
                  offset={`${Math.round(stop.offset * 100)}%`}
                  stopColor={stop.color}
                  stopOpacity={stop.opacity}
                />
              ))}
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradientId})`} />
        </Svg>
      </View>

      {header !== undefined ? (
        <View style={[styles.header, {paddingTop: insets.top + spacing.sm}, headerStyle]}>
          {header}
        </View>
      ) : null}

      {onBack !== undefined ? (
        <Pressable
          testID="nav-back"
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={onBack}
          style={[styles.back, {marginTop: insets.top + spacing.sm}, shadows.glass]}>
          <Icon name="chevron-left" size={20} color={theme.ink} />
        </Pressable>
      ) : null}

      {sheetTop !== undefined ? (
        <Sheet
          testID={sheetTestID}
          top={sheetTop}
          snapTops={sheetSnapTops}
          onSnap={onSheetSnap}>
          {body}
        </Sheet>
      ) : (
        <View testID="screen-overlay" pointerEvents="box-none" style={[styles.overlay, contentStyle]}>
          {children}
        </View>
      )}

      {bottomBar !== undefined ? (
        <View pointerEvents="box-none" style={[styles.bottom, {paddingBottom: insets.bottom + spacing.lg}]}>
          {bottomBar}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  cover: {
    ...absoluteFill,
  },
  coverImage: {
    ...absoluteFill,
  },
  header: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  back: {
    position: 'absolute',
    left: spacing.lg,
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: shared.glassLine,
  },
  // No paper: the content layer fills the whole screen and the screen's own padding keeps it clear
  // of the header and the bottom bar. Anything less than a definite height collapses `flex: 1`
  // children, which is what flattened the card stack. `box-none` so the header stays tappable.
  overlay: {
    ...absoluteFill,
  },
  fillContent: {
    flex: 1,
  },
  // The paper has a definite height, so the scrolling body has to take what is left of it.
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: spacing.lg * 2,
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
  },
});
