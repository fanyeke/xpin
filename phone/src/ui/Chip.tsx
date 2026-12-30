/**
 * Pill chip (design `.chips span` / `.mini`): a question's reply options, the feed's filters, a
 * suggestion's action. 1px line, no fill, so a row of chips never turns into colour blocks.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import {Sans} from './text';
import {useTheme} from './theme';
import {radii, spacing} from './tokens';

type Props = {
  label: string;
  onPress?: () => void;
  /** Selected chips take the accent text and a stronger border. */
  selected?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function Chip({label, onPress, selected = false, testID, style}: Props) {
  const theme = useTheme();
  const look = [
    styles.chip,
    {
      borderColor: selected ? theme.accent : theme.line,
      backgroundColor: selected ? theme.card : 'transparent',
    },
    style,
  ];
  const text = (
    <Sans role="caption" bold color={selected ? theme.accent : theme.ink}>
      {label}
    </Sans>
  );

  if (onPress === undefined) {
    return (
      <View testID={testID} accessibilityState={{selected}} style={look}>
        {text}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{selected}}
      onPress={onPress}
      style={({pressed}) => [look, pressed && styles.pressed]}>
      {text}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingVertical: spacing.sm,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
