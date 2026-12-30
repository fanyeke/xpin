/**
 * The five-second undo after a card flies out (design: 飞出后可撤销). Slides up on a spring, sits
 * on the glass pill so a card flying underneath does not swallow it.
 */

import React, {useEffect} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import Animated, {useAnimatedStyle, useSharedValue} from 'react-native-reanimated';
import {alpha} from './color';
import {enterAnimation, useReducedMotionPref} from './motion';
import {Mono, Sans} from './text';
import {useTheme} from './theme';
import {radii, shadows, shared, spacing} from './tokens';

type Props = {
  onUndo: () => void;
  /** What was recorded, e.g. `已记下`; the design keeps it short. */
  message?: string;
  actionLabel?: string;
  testID?: string;
  buttonTestID?: string;
  style?: StyleProp<ViewStyle>;
};

export function UndoBar({
  onUndo,
  message = '已记下',
  actionLabel = '撤销',
  testID = 'inbox-undo',
  buttonTestID = 'inbox-undo-button',
  style,
}: Props) {
  const theme = useTheme();
  const reduced = useReducedMotionPref();
  const enter = useSharedValue(0);

  useEffect(() => {
    enter.value = enterAnimation(1, reduced);
  }, [enter, reduced]);

  const enterStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{translateY: reduced ? 0 : (1 - enter.value) * 14}],
  }));

  return (
    <Animated.View
      testID={testID}
      style={[
        styles.bar,
        {
          backgroundColor: alpha(theme.paper, shared.glassFillAlpha),
          borderColor: shared.glassLine,
          borderRadius: radii.pill,
        },
        shadows.glass,
        style,
        enterStyle,
      ]}>
      <Mono size={12} color={theme.muted}>
        {message}
      </Mono>
      <View style={styles.spacer} />
      <Pressable
        testID={buttonTestID}
        accessibilityRole="button"
        accessibilityLabel={actionLabel}
        onPress={onUndo}
        hitSlop={8}>
        <Sans role="caption" bold color={theme.accent}>
          {actionLabel}
        </Sans>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
  },
  spacer: {
    flex: 1,
  },
});
