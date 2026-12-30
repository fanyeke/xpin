module.exports = {
  preset: '@react-native/jest-preset',
  // Reanimated resolves its JS-only entry points under jest so no native module is loaded.
  resolver: 'react-native-reanimated/jest/resolver',
  moduleNameMapper: {
    // react-native-webview needs native code; tests assert on the props it would be given.
    '^react-native-webview$': '<rootDir>/test-utils/webviewStub.tsx',
    // lucide ships 5000 icon modules behind a barrel; the subpath entry keeps jest loading one.
    '^lucide-react-native/icons/(.+)$':
      '<rootDir>/node_modules/lucide-react-native/dist/cjs/icons/$1.js',
    // The safe-area provider needs native code; the stub gives fixed zero insets.
    '^react-native-safe-area-context$': '<rootDir>/test-utils/safeAreaStub.tsx',
  },
  setupFiles: [
    './node_modules/react-native-gesture-handler/jestSetup.js',
    // Component tests render a detector without the root view; jest checks that separately.
    './node_modules/react-native-gesture-handler/jest-setup/disableRootViewCheck.js',
  ],
  // The UI library ships untranspiled ESM, so its sources have to go through babel too.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|react-native-reanimated|react-native-worklets|react-native-gesture-handler|react-native-svg|lucide-react-native)/)',
  ],
};
