/**
 * Legacy screen chrome for the settings, permissions and keep-alive screens. It now renders the ui
 * library's Screen / GlassButton / paper card, so those screens inherit the visual language without
 * a rewrite; Phase A screens (home, inbox, pairing) use the ui components directly.
 */

import React from 'react';
import {StyleSheet, View, useWindowDimensions} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {GlassButton} from '../ui/GlassButton';
import {Screen as UIScreen} from '../ui/Screen';
import {Mono, Sans, Serif} from '../ui/text';
import {useTheme} from '../ui/theme';
import {radii, shadows, spacing} from '../ui/tokens';

type PillButtonProps = {
  testID: string;
  label: string;
  onPress?: () => void;
  enabled?: boolean;
  variant?: 'primary' | 'glass';
  style?: StyleProp<ViewStyle>;
};

export function PillButton({
  testID,
  label,
  onPress,
  enabled = true,
  variant = 'glass',
  style,
}: PillButtonProps) {
  return (
    <GlassButton
      testID={testID}
      label={label}
      onPress={onPress}
      disabled={!enabled}
      variant={variant}
      style={style}
    />
  );
}

type ScreenProps = {
  title: string;
  caption?: string;
  onBack?: () => void;
  /** Cover art of the current theme pack (`{server}/themes/<id>/cover.webp`). */
  coverUri?: string | null;
  /** `false` hands the whole sheet to the children instead of wrapping them in a ScrollView. */
  scroll?: boolean;
  children: React.ReactNode;
};

/** Settings-like screen: the paper starts high (design: 设置类从 130 到 150px 起). */
export function Screen({title, caption, onBack, coverUri, scroll = true, children}: ScreenProps) {
  const theme = useTheme();
  const {height} = useWindowDimensions();
  const sheetTop = Math.round(height * 0.3);
  return (
    <UIScreen
      fade="dim"
      coverUri={coverUri}
      sheetTop={sheetTop}
      onBack={onBack}
      scroll={scroll}
      contentStyle={styles.sheetContent}>
      <View style={styles.heading}>
        <Serif role="title" color={theme.ink}>
          {title}
        </Serif>
        {caption !== undefined ? (
          <Mono size={12} color={theme.muted}>
            {caption}
          </Mono>
        ) : null}
      </View>
      {children}
    </UIScreen>
  );
}

export function Notice({children}: {children: React.ReactNode}) {
  const theme = useTheme();
  return (
    <View style={[styles.notice, {backgroundColor: theme.paper2, borderRadius: radii.tag}]}>
      {typeof children === 'string' || typeof children === 'number' ? (
        <Sans role="caption" color={theme.muted}>
          {children}
        </Sans>
      ) : (
        children
      )}
    </View>
  );
}

export function Card({children}: {children: React.ReactNode}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.card,
        {backgroundColor: theme.card, borderRadius: radii.card},
        shadows.card,
      ]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sheetContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.lg * 2,
  },
  heading: {
    gap: 2,
  },
  notice: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  card: {
    paddingHorizontal: 18,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
});
