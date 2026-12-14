const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');
const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, '../..')];
config.resolver.sourceExts = [...new Set([...config.resolver.sourceExts, 'mjs'])];
// Сборочные каталоги нативных модулей Metro не отслеживаем: их удаление во время
// gradle-сборки иначе роняет watcher (ENOENT) и сам Metro.
config.resolver.blockList = [/\.cxx[\/\\]/, /\/build[\/\\]/, /android\/app\/build[\/\\]/];
module.exports = config;
