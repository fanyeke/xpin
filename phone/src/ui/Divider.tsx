/**
 * 1px separation line (design: 分隔用 1px `border-subtle`). Grouping is done with space; the line
 * only appears where two blocks would otherwise read as one.
 */

import React from 'react';
import {StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {useTheme} from './theme';

type Props = {
  /** Vertical dividers separate columns of a row (the metrics strip). */
  vertical?: boolean;
  color?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function Divider({vertical = false, color, style, testID}: Props) {
  const theme = useTheme();
  const line = color ?? theme.line;
  return (
    <View
      testID={testID}
      style={[vertical ? styles.vertical : styles.horizontal, {backgroundColor: line}, style]}
    />
  );
}

const styles = StyleSheet.create({
  horizontal: {
    height: StyleSheet.hairlineWidth * 2,
    alignSelf: 'stretch',
  },
  vertical: {
    width: StyleSheet.hairlineWidth * 2,
    alignSelf: 'stretch',
  },
});
