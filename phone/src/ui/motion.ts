/**
 * Motion tokens (design/index.html `--ease`, `--spring` and the keyframes they drive).
 *
 * One curve family per surface: everything that is a click, a hover or a panel entrance uses the
 * exponential ease-out; only things with physical weight (a sheet landing, a card springing back
 * into the deck) use the spring, because those can be interrupted mid-flight and have to retarget
 * from their current position. When the system asks for reduced motion, spatial movement is
 * dropped and only a short opacity fade is kept, so state changes still read.
 */

import {Easing, useReducedMotion, withSpring, withTiming} from 'react-native-reanimated';
import type {WithSpringConfig, WithTimingConfig} from 'react-native-reanimated';

/** `cubic-bezier(.22,1,.36,1)`: steep first frame, soft landing. */
export const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

/** Durations in milliseconds. */
export const DURATIONS = {
  /** 控件状态（按下、分段切换、反馈变灰）。 */
  control: 180,
  /** 减少动效时的透明度淡入淡出。 */
  reduced: 160,
  /** 有体重的东西入场（纸面翻上来、卡片落位）：弹簧的观感时长，写进文档用。 */
  enter: 500,
  /** 卡片依次入场的错开间隔。 */
  stagger: 80,
  /** 卡片飞出屏幕。 */
  flyOut: 500,
} as const;

/** 阻尼与刚度：欠阻尼一点，落地有血肉但不过冲。 */
export const SPRING: WithSpringConfig = {damping: 18, stiffness: 180, mass: 1};

/** 拖拽松手回弹：比入场更紧，手指松开立刻收回。 */
export const SPRING_RETURN: WithSpringConfig = {damping: 20, stiffness: 220, mass: 1};

/** Card stagger delay for index `i` (design: 卡片依次错开 80 毫秒). */
export function staggerDelay(index: number): number {
  return Math.max(0, index) * DURATIONS.stagger;
}

/** True when the system asks for reduced motion; the UI drops travel and keeps opacity. */
export function useReducedMotionPref(): boolean {
  return useReducedMotion();
}

/**
 * Entrance of something with weight: a spring to `to`, or a bare opacity fade under reduced
 * motion. Returns the value to hand to `withSpring` / `withTiming` inside `useAnimatedStyle`.
 */
export function enterAnimation(
  to: number,
  reduced: boolean,
  config?: WithSpringConfig,
): number {
  if (reduced) {
    return withTiming(to, {duration: DURATIONS.reduced, easing: EASE_OUT});
  }
  return withSpring(to, {...SPRING, ...(config ?? {})} as WithSpringConfig);
}

/** Snap-back of a dragged card: spring, no bounce, retargets from wherever the card is. */
export function returnAnimation(to: number, reduced: boolean): number {
  if (reduced) {
    return withTiming(to, {duration: DURATIONS.reduced, easing: EASE_OUT});
  }
  return withSpring(to, {...SPRING_RETURN, overshootClamping: false});
}

/** Control-level state change: 180 ms exponential ease-out. */
export function controlAnimation(
  to: number,
  reduced: boolean,
  config?: WithTimingConfig,
): number {
  return withTiming(to, {
    duration: reduced ? DURATIONS.reduced : DURATIONS.control,
    easing: EASE_OUT,
    ...config,
  });
}

/** Fly-out of a swiped card: keeps its horizontal travel, lands fast, fades out. */
export function flyOutAnimation(to: number, reduced: boolean): number {
  if (reduced) {
    return withTiming(to, {duration: DURATIONS.reduced, easing: EASE_OUT});
  }
  return withTiming(to, {duration: DURATIONS.flyOut, easing: EASE_OUT});
}
