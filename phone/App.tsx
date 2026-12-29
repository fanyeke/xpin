/**
 * xpin phone app entry: a thin React Native shell over the Kotlin recording foreground service.
 *
 * @format
 */

import React from 'react';
import {StatusBar} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {RecorderApp} from './src/recorder/RecorderApp';

function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <RecorderApp />
    </SafeAreaProvider>
  );
}

export default App;
