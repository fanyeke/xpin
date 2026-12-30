/**
 * jest stand-in for react-native-safe-area-context: the provider needs native code, and the
 * numbers it would report are device state no test should depend on. Zero insets keep layout
 * assertions about the design's own spacing.
 */

import React from 'react';
import {View} from 'react-native';
import type {ViewStyle} from 'react-native';

export type EdgeInsets = {top: number; left: number; right: number; bottom: number};

const INSETS: EdgeInsets = {top: 0, left: 0, right: 0, bottom: 0};

export const initialWindowMetrics = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: INSETS,
};

export function useSafeAreaInsets(): EdgeInsets {
  return INSETS;
}

export function useSafeAreaFrame() {
  return initialWindowMetrics.frame;
}

export function SafeAreaProvider({children}: {children: React.ReactNode}) {
  return <>{children}</>;
}

export function SafeAreaView({
  children,
  style,
}: {
  children?: React.ReactNode;
  style?: ViewStyle | ViewStyle[];
}) {
  return <View style={style}>{children}</View>;
}

export const SafeAreaInsetsContext = React.createContext<EdgeInsets>(INSETS);
export const SafeAreaFrameContext = React.createContext(initialWindowMetrics.frame);
