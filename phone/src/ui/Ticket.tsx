/**
 * The status ticket (design `.ticket`): a paper stub punched with a dashed rail and a status dot,
 * the state word in serif on top and a mono line of numbers under it. It pops in with the design's
 * `pop` keyframe when the screen opens, so the first thing you read is whether it is recording.
 */

import React, {useEffect} from 'react';
import {StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import Animated, {useAnimatedStyle, useSharedValue} from 'react-native-reanimated';
import {enterAnimation, useReducedMotionPref} from './motion';
import {Mono, Serif} from './text';
import {useTheme} from './theme';
import {radii, shadows, shared, spacing} from './tokens';

/** Which dot the state gets: recording is the accent, paused is the warning amber. */
export type TicketTone = 'recording' | 'paused' | 'idle' | 'stopped';

type Props = {
  title: string;
  subtitle: string;
  tone?: TicketTone;
  testID?: string;
  titleTestID?: string;
  subtitleTestID?: string;
  style?: StyleProp<ViewStyle>;
};

const DASH_COUNT = 7;

export function Ticket({
  title,
  subtitle,
  tone = 'idle',
  testID,
  titleTestID,
  subtitleTestID,
  style,
}: Props) {
  const theme = useTheme();
  const reduced = useReducedMotionPref();
  const enter = useSharedValue(0);

  useEffect(() => {
    enter.value = enterAnimation(1, reduced);
  }, [enter, reduced]);

  const popStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{scale: reduced ? 1 : 0.92 + 0.08 * enter.value}],
  }));

  const dotColor =
    tone === 'recording' ? theme.accent : tone === 'paused' ? shared.warning : theme.muted;

  return (
    <Animated.View
      testID={testID}
      style={[
        styles.ticket,
        {backgroundColor: theme.paper, borderRadius: radii.tag},
        shadows.card,
        style,
        popStyle,
      ]}>
      <View style={styles.rail} pointerEvents="none">
        {Array.from({length: DASH_COUNT}, (_, index) => (
          <View key={index} style={[styles.dash, {backgroundColor: theme.line}]} />
        ))}
      </View>
      <View style={[styles.dotRing, {borderColor: theme.line, backgroundColor: theme.paper}]}>
        <View
          testID={testID === undefined ? undefined : `${testID}-dot`}
          style={[styles.dot, {backgroundColor: dotColor}]}
        />
      </View>
      <View style={styles.body}>
        <Serif testID={titleTestID} role="heading" size={17} color={theme.ink}>
          {title}
        </Serif>
        <Mono testID={subtitleTestID} size={12} color={theme.muted}>
          {subtitle}
        </Mono>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ticket: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingLeft: 44,
    paddingRight: 14,
    paddingVertical: 10,
    gap: 2,
  },
  rail: {
    position: 'absolute',
    left: 30,
    top: 0,
    bottom: 0,
    width: 2,
    justifyContent: 'space-between',
  },
  dash: {
    width: 2,
    height: 6,
    borderRadius: 1,
  },
  dotRing: {
    position: 'absolute',
    left: 8,
    top: 10,
    width: 18,
    height: 18,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: radii.pill,
  },
  body: {
    flex: 1,
    gap: spacing.xs,
  },
});
