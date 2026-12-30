/**
 * The two buttons of the design (`design/index.html .btn`): a flat accent pill for the one primary
 * action, and a glass pill for everything else — paper at 55%, a white inner highlight, a 1px
 * white border. Both 52 high, pill shaped, pressing scales to .97 in 180 ms.
 *
 * React Native has no backdrop blur in core, so the glass is the translucent paper mix plus the
 * inner highlight; over the cover art it reads as frosted glass without pulling in a native blur
 * dependency this app cannot verify on the emulator.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import Animated, {useAnimatedStyle, useSharedValue} from 'react-native-reanimated';
import {alpha} from './color';
import {Icon, type IconName} from './Icon';
import {controlAnimation, useReducedMotionPref} from './motion';
import {Sans} from './text';
import {useTheme} from './theme';
import {radii, shadows, shared, spacing} from './tokens';

type Props = {
  testID?: string;
  label: string;
  onPress?: () => void;
  /** `primary` is the accent pill; `glass` is the frosted one. */
  variant?: 'primary' | 'glass';
  disabled?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  height?: number;
  /** Dense variant for the four record controls: 44 high, tighter padding, smaller label. */
  compact?: boolean;
  accessibilityLabel?: string;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function GlassButton({
  testID,
  label,
  onPress,
  variant = 'glass',
  disabled = false,
  icon,
  style,
  height,
  compact = false,
  accessibilityLabel,
}: Props) {
  const theme = useTheme();
  const reduced = useReducedMotionPref();
  const down = useSharedValue(0);

  const pressStyle = useAnimatedStyle(() => {
    // Reduced motion keeps the press legible without moving anything: a short opacity dip.
    const scale = reduced ? 1 : 1 - down.value * 0.03;
    const dim = disabled ? 0.4 : 1;
    const press = reduced ? 1 - down.value * 0.25 : 1;
    return {transform: [{scale}], opacity: dim * press};
  });

  const primary = variant === 'primary';
  const textColor = primary ? theme.paper : theme.ink;

  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled}}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      onPressIn={() => {
        down.value = controlAnimation(1, reduced);
      }}
      onPressOut={() => {
        down.value = controlAnimation(0, reduced);
      }}
      style={[
        styles.button,
        compact && styles.compactButton,
        {height: height ?? (compact ? 44 : 52), borderRadius: radii.pill},
        primary
          ? {backgroundColor: theme.accent}
          : [
              styles.glass,
              {
                backgroundColor: alpha(theme.paper, shared.glassFillAlpha),
                borderColor: shared.glassLine,
              },
              shadows.glass,
            ],
        style,
        pressStyle,
      ]}>
      {!primary ? (
        <View pointerEvents="none" style={[styles.highlight, {backgroundColor: shared.glassHi}]} />
      ) : null}
      {icon !== undefined ? (
        <View style={styles.icon}>
          <Icon name={icon} size={18} color={textColor} />
        </View>
      ) : null}
      <Sans bold size={compact ? 14 : 15} color={textColor} style={compact ? styles.compactLabel : styles.label}>
        {label}
      </Sans>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    overflow: 'hidden',
  },
  glass: {
    borderWidth: 1,
  },
  highlight: {
    position: 'absolute',
    top: 1,
    left: 12,
    right: 12,
    height: 1,
    opacity: 0.6,
  },
  icon: {
    marginRight: spacing.sm,
  },
  compactButton: {
    paddingHorizontal: spacing.sm,
  },
  label: {
    // design `.btn`: letter-spacing .14em on the label, the only wide tracking besides titles.
    letterSpacing: 2.1,
  },
  compactLabel: {
    letterSpacing: 1.2,
  },
});
