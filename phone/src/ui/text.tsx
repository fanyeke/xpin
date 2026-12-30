/**
 * The three text roles of the design (design/DESIGN.md「Typography」): every string on screen goes
 * through one of these so the type scale, the tracking and the three font stacks stay in one place.
 *
 * - `Serif`  Noto Serif SC, only for dates, page titles and card titles (ships as a 600 face).
 * - `Sans`   system sans, everything you read.
 * - `Mono`   times, counts, durations, labels, with tabular figures so numbers do not jump.
 */

import React from 'react';
import {StyleSheet, Text} from 'react-native';
import type {StyleProp, TextStyle} from 'react-native';
import {fonts} from './tokens';

/** Type scale in px (design rem values at 16px root, rounded to whole pixels). */
export const TYPE = {
  /** 2.2rem：画上的日期。 */
  display: {size: 35, lineHeight: 1.2, tracking: 0.06},
  /** 1.5rem：页面标题。 */
  title: {size: 24, lineHeight: 1.3, tracking: 0.08},
  /** 1.1rem：卡片标题。 */
  heading: {size: 18, lineHeight: 1.4, tracking: 0.04},
  /** 0.9375rem：正文，中文行高 1.75。 */
  body: {size: 15, lineHeight: 1.75, tracking: 0},
  /** 0.85rem：说明文字。 */
  caption: {size: 13, lineHeight: 1.6, tracking: 0},
  /** 0.74rem：等宽标签。 */
  label: {size: 12, lineHeight: 1.5, tracking: 0},
} as const;

export type TextRole = keyof typeof TYPE;

type BaseProps = {
  children: React.ReactNode;
  role?: TextRole;
  /** Overrides the role size; line height and tracking follow the new size. */
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  testID?: string;
  align?: TextStyle['textAlign'];
  /** Loose weight is allowed for sans text only; the serif face is a single 600 weight. */
  bold?: boolean;
};

function resolve(role: TextRole, size: number | undefined): {size: number; lineHeight: number; tracking: number} {
  const scale = TYPE[role];
  const fontSize = size ?? scale.size;
  return {
    size: fontSize,
    lineHeight: Math.round(fontSize * scale.lineHeight),
    tracking: Number((fontSize * scale.tracking).toFixed(2)),
  };
}

function roleStyle(role: TextRole, size: number | undefined, color: string | undefined, align?: TextStyle['textAlign']): TextStyle {
  const metrics = resolve(role, size);
  return {
    fontSize: metrics.size,
    lineHeight: metrics.lineHeight,
    letterSpacing: metrics.tracking,
    color,
    textAlign: align,
  };
}

export function Serif({children, role = 'title', size, color, style, numberOfLines, testID, align}: BaseProps) {
  return (
    <Text
      testID={testID}
      numberOfLines={numberOfLines}
      style={[styles.serif, roleStyle(role, size, color, align), style]}>
      {children}
    </Text>
  );
}

export function Sans({children, role = 'body', size, color, style, numberOfLines, testID, align, bold}: BaseProps) {
  return (
    <Text
      testID={testID}
      numberOfLines={numberOfLines}
      style={[
        styles.sans,
        roleStyle(role, size, color, align),
        bold === true && styles.bold,
        style,
      ]}>
      {children}
    </Text>
  );
}

export function Mono({children, role = 'label', size, color, style, numberOfLines, testID, align}: BaseProps) {
  return (
    <Text
      testID={testID}
      numberOfLines={numberOfLines}
      style={[styles.mono, roleStyle(role, size, color, align), style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  serif: {
    fontFamily: fonts.serif,
    // The shipped face is a 600 static instance: any fontWeight would make Android look for a
    // `NotoSerifSC_bold.ttf` that does not exist and fall back to the system sans.
    fontWeight: 'normal',
  },
  sans: {
    fontFamily: fonts.sans,
  },
  mono: {
    fontFamily: fonts.mono,
    fontVariant: ['tabular-nums'],
  },
  bold: {
    fontWeight: '600',
  },
});
