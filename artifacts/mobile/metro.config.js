const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The embedded Node project is bundled as native assets by
// nodejs-mobile-react-native; Metro must not scan it as app JavaScript.
config.resolver.blockList = [/nodejs-assets\/.*/];

module.exports = config;
