module.exports = {
  preset: '@react-native/jest-preset',
  moduleNameMapper: {
    // react-native-webview needs native code; tests assert on the props it would be given.
    '^react-native-webview$': '<rootDir>/test-utils/webviewStub.tsx',
  },
};
