/**
 * Three-column metric strip (design `.metrics`): serif numbers with tabular figures on sunken
 * paper, hairline dividers between the columns, a small caption under each.
 */

import React from 'react';
import {StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {Divider} from './Divider';
import {Sans, Serif} from './text';
import {useTheme} from './theme';
import {radii, spacing} from './tokens';

export type Metric = {
  value: string;
  label: string;
};

type Props = {
  items: Metric[];
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function Metrics({items, testID, style}: Props) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[styles.strip, {backgroundColor: theme.paper2, borderRadius: radii.tag}, style]}>
      {items.map((item, index) => (
        <React.Fragment key={`${item.label}-${index}`}>
          {index > 0 ? <Divider vertical testID={testID === undefined ? undefined : `${testID}-divider-${index}`} /> : null}
          <View style={styles.cell}>
            <Serif size={19} color={theme.ink} align="center">
              {item.value}
            </Serif>
            <Sans role="label" size={11} color={theme.muted} align="center">
              {item.label}
            </Sans>
          </View>
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingVertical: spacing.md - 4,
  },
  cell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
});
