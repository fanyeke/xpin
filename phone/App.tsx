/**
 * xpin phone app entry: a thin React Native shell over the Kotlin recording foreground service.
 *
 * @format
 */

import React from 'react';
import {StatusBar} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {RecorderApp} from './src/recorder/RecorderApp';

function App() {
  return (
    <GestureHandlerRootView style={{flex: 1}}>
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" />
        <RecorderApp />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default App;
