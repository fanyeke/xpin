/**
 * The star field of the design (`.stars`): seven white dots over the cover that breathe between
 * 45% and 95% opacity in 3.4 s. Reduced motion keeps the dots and drops the loop.
 */

import React, {useEffect} from 'react';
import {StyleSheet, useWindowDimensions} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import Animated, {Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming} from 'react-native-reanimated';
import Svg, {Circle} from 'react-native-svg';
import {absoluteFill} from './layout';
import {useReducedMotionPref} from './motion';
import {shared} from './tokens';

/** x/y as fractions of the screen, r in dp (design `radial-gradient(1.5px 1.5px at 12% 20%)`). */
const DOTS: ReadonlyArray<readonly [number, number, number]> = [
  [0.12, 0.2, 1.6],
  [0.3, 0.6, 1.1],
  [0.55, 0.25, 2.1],
  [0.72, 0.7, 1.1],
  [0.88, 0.3, 1.6],
  [0.42, 0.85, 1.1],
  [0.65, 0.48, 1.3],
];

const TWINKLE_MS = 1700;

type Props = {
  testID?: string;
  style?: StyleProp<ViewStyle>;
  color?: string;
};

export function Stars({testID = 'screen-stars', style, color = shared.star}: Props) {
  const {width, height} = useWindowDimensions();
  const reduced = useReducedMotionPref();
  const twinkle = useSharedValue(0.7);

  useEffect(() => {
    if (reduced) {
      twinkle.value = 0.7;
      return;
    }
    twinkle.value = withRepeat(
      withSequence(
        withTiming(0.95, {duration: TWINKLE_MS, easing: Easing.inOut(Easing.ease)}),
        withTiming(0.45, {duration: TWINKLE_MS, easing: Easing.inOut(Easing.ease)}),
      ),
      -1,
      true,
    );
    return () => {
      cancelAnimation(twinkle);
    };
  }, [reduced, twinkle]);

  const style2 = useAnimatedStyle(() => ({opacity: twinkle.value}));

  return (
    <Animated.View testID={testID} pointerEvents="none" style={[styles.layer, style, style2]}>
      <Svg width={width} height={height}>
        {DOTS.map(([fx, fy, r], index) => (
          <Circle key={index} cx={fx * width} cy={fy * height} r={r} fill={color} />
        ))}
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...absoluteFill,
  },
});
