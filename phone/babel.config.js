module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // react-native-worklets (reanimated 4) compiles the worklets and must stay the last plugin.
  plugins: ['react-native-worklets/plugin'],
};
