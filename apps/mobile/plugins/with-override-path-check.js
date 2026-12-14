const { withGradleProperties } = require('expo/config-plugins');

// Проект лежит в пути с кириллицей ("Рабочий стол/Tupiki Kimi"); AGP требует подтверждения.
module.exports = function withOverridePathCheck(config) {
  return withGradleProperties(config, (cfg) => {
    cfg.modResults.push({ type: 'property', key: 'android.overridePathCheck', value: 'true' });
    return cfg;
  });
};
