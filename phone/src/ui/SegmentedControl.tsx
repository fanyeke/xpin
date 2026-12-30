/**
 * Two-or-three way switch (design `.seg`): a pill on sunken paper with a raised card pill sliding
 * under the active option. The indicator is one shared value, so tapping fast mid-slide keeps it
 * interruptible instead of restarting.
 */

import React, {useEffect, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import type {LayoutChangeEvent, StyleProp, ViewStyle} from 'react-native';
import Animated, {useAnimatedStyle, useSharedValue} from 'react-native-reanimated';
import {controlAnimation, useReducedMotionPref} from './motion';
import {Sans} from './text';
import {useTheme} from './theme';
import {radii, shadows, spacing} from './tokens';

export type SegmentOption = {
  value: string;
  label: string;
  testID?: string;
};

type Props = {
  options: SegmentOption[];
  value: string;
  onChange: (value: string) => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

const PADDING = 4;
const GAP = 4;

/** Width of one option once the track's padding and the gaps are taken out. */
export function segmentItemWidth(containerWidth: number, count: number): number {
  const items = Math.max(1, count);
  if (containerWidth <= 0) return 0;
  return Math.max(0, (containerWidth - PADDING * 2 - GAP * (items - 1)) / items);
}

/** Left edge of the raised pill under option `index`. */
export function segmentIndicatorX(index: number, itemWidth: number): number {
  'worklet';
  return index * (itemWidth + GAP);
}

export function SegmentedControl({options, value, onChange, testID, style}: Props) {
  const theme = useTheme();
  const reduced = useReducedMotionPref();
  const [width, setWidth] = useState(0);
  const activeIndex = Math.max(
    0,
    options.findIndex(option => option.value === value),
  );
  const position = useSharedValue(activeIndex);

  useEffect(() => {
    position.value = controlAnimation(activeIndex, reduced);
  }, [activeIndex, position, reduced]);

  const itemWidth = segmentItemWidth(width, options.length);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: reduced
          ? segmentIndicatorX(activeIndex, itemWidth)
          : segmentIndicatorX(position.value, itemWidth),
      },
    ],
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  };

  return (
    <View
      testID={testID}
      onLayout={onLayout}
      style={[styles.track, {backgroundColor: theme.paper2, borderRadius: radii.pill}, style]}>
      {itemWidth > 0 ? (
        <Animated.View
          testID={testID === undefined ? 'segment-indicator' : `${testID}-indicator`}
          pointerEvents="none"
          style={[
            styles.indicator,
            {width: itemWidth, backgroundColor: theme.card, borderRadius: radii.pill},
            shadows.card,
            indicatorStyle,
          ]}
        />
      ) : null}
      {options.map(option => {
        const on = option.value === value;
        return (
          <Pressable
            key={option.value}
            testID={option.testID}
            accessibilityRole="button"
            accessibilityState={{selected: on}}
            onPress={() => {
              if (!on) onChange(option.value);
            }}
            style={styles.item}>
            <Sans role="caption" size={14} bold={on} color={on ? theme.ink : theme.muted}>
              {option.label}
            </Sans>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    padding: PADDING,
    gap: GAP,
    alignItems: 'center',
  },
  indicator: {
    position: 'absolute',
    top: PADDING,
    bottom: PADDING,
    left: PADDING,
  },
  item: {
    flex: 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
