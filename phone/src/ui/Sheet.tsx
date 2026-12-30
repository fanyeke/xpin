/**
 * The paper sheet (design `.sheet`): a 28 rounded panel that flips up from the bottom on a spring
 * and carries the ambient glow of the theme along its top edge.
 *
 * It can also be dragged by its grabber between rest heights. The drag is tracked 1:1 through a
 * shared value (no React state per frame); the release hands over to the spring, which retargets
 * from wherever the finger left it, so grabbing it mid-flight works.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {StyleSheet, View, useWindowDimensions} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {GestureDetector, usePanGesture} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import Svg, {Defs, LinearGradient, RadialGradient, Rect, Stop} from 'react-native-svg';
import {enterAnimation, returnAnimation, useReducedMotionPref} from './motion';
import {useTheme} from './theme';
import {radii, shadows} from './tokens';

/** Drag further than this past the tallest rest height and the sheet asks to close. */
const DISMISS_DISTANCE = 120;
/** Travel of the entrance flip (design `@keyframes sheet`: translateY(40px)). */
const ENTER_TRAVEL = 40;

type Props = {
  /** Resting distance from the top of the screen, in px. */
  top: number;
  /** Other rest heights the sheet can be dragged to, as distances from the top. */
  snapTops?: number[];
  onSnap?: (top: number) => void;
  /** Dragged past the tallest rest height: the screen decides whether that closes anything. */
  onDismiss?: () => void;
  children?: React.ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /** Skip the entrance spring (used when the sheet is already on screen). */
  still?: boolean;
};

export function Sheet({
  top,
  snapTops,
  onSnap,
  onDismiss,
  children,
  testID = 'screen-sheet',
  style,
  still = false,
}: Props) {
  const theme = useTheme();
  const reduced = useReducedMotionPref();
  const {width} = useWindowDimensions();
  const gradientId = `sheet-glow-${React.useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const gradient = `glow${gradientId}`;

  const enter = useSharedValue(still ? 1 : 0);
  const offset = useSharedValue(0);
  const dragStart = useSharedValue(0);
  const [snappedTop, setSnappedTop] = useState(top);

  useEffect(() => {
    setSnappedTop(top);
  }, [top]);

  useEffect(() => {
    if (still) {
      enter.value = 1;
      return;
    }
    enter.value = enterAnimation(1, reduced);
    return () => {
      cancelAnimation(enter);
    };
  }, [enter, reduced, still]);

  const rests = useMemo(() => {
    const all = [top, ...(snapTops ?? [])];
    return [...new Set(all)].sort((a, b) => a - b);
  }, [snapTops, top]);

  const settle = useCallback(
    (delta: number) => {
      const current = snappedTop + delta;
      if (delta > DISMISS_DISTANCE && onDismiss !== undefined) {
        offset.value = returnAnimation(0, reduced);
        onDismiss();
        return;
      }
      const target = rests.reduce((best, candidate) =>
        Math.abs(candidate - current) < Math.abs(best - current) ? candidate : best,
      );
      setSnappedTop(target);
      onSnap?.(target);
      offset.value = returnAnimation(target - top, reduced);
    },
    [offset, onDismiss, onSnap, reduced, rests, snappedTop, top],
  );

  const canDrag = (snapTops !== undefined && snapTops.length > 0) || onDismiss !== undefined;

  const pan = usePanGesture({
    enabled: canDrag,
    minDistance: 3,
    onBegin: () => {
      'worklet';
      dragStart.value = offset.value;
    },
    onUpdate: event => {
      'worklet';
      offset.value = dragStart.value + event.translationY;
    },
    onDeactivate: event => {
      'worklet';
      runOnJS(settle)(event.translationY);
    },
    onFinalize: event => {
      'worklet';
      if (event.canceled) {
        runOnJS(settle)(0);
      }
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [
      {translateY: (reduced ? 0 : (1 - enter.value) * ENTER_TRAVEL) + offset.value},
    ],
  }));

  const grabber = (
    <View style={styles.grabberHit}>
      <View style={[styles.grabber, {backgroundColor: theme.line}]} />
    </View>
  );

  return (
    <Animated.View
      testID={testID}
      style={[
        styles.sheet,
        {
          top,
          backgroundColor: theme.paper,
          borderTopLeftRadius: radii.sheet,
          borderTopRightRadius: radii.sheet,
        },
        shadows.sheet,
        style,
        sheetStyle,
      ]}>
      <View pointerEvents="none" style={styles.glow} testID={testID === undefined ? undefined : `${testID}-glow`}>
        <Svg width={width} height={GLOW_HEIGHT}>
          <Defs>
            <RadialGradient id={gradient} cx={width / 2} cy={GLOW_HEIGHT} r={width * 0.6} gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={theme.glow} stopOpacity={1} />
              <Stop offset="0.7" stopColor={theme.glow} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={width} height={GLOW_HEIGHT} fill={`url(#${gradient})`} />
        </Svg>
      </View>
      {canDrag ? <GestureDetector gesture={pan}>{grabber}</GestureDetector> : null}
      {children}
    </Animated.View>
  );
}

const GLOW_HEIGHT = 40;

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  glow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -GLOW_HEIGHT,
    height: GLOW_HEIGHT,
  },
  grabberHit: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 4,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: radii.pill,
  },
});
