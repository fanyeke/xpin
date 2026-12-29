import React from 'react';
import {View} from 'react-native';

/**
 * Stand-in for react-native-webview under jest: keeps every prop on a real View so tests can
 * assert on the html the component would have loaded without starting a WebView.
 */
export function WebView(props: Record<string, unknown>) {
  return <View {...props} />;
}

export default WebView;
