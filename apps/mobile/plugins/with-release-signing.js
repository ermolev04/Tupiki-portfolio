const { withAppBuildGradle } = require('expo/config-plugins');

// Release signing is supplied by the owner through environment variables.
module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    contents = contents.replace(
      `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }`,
      `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
        release {
            storeFile file(System.getenv('TUPIKI_KEYSTORE_FILE') ?: '../../keystore/release.keystore')
            storePassword System.getenv('TUPIKI_KEYSTORE_PASSWORD') ?: ''
            keyAlias System.getenv('TUPIKI_KEY_ALIAS') ?: ''
            keyPassword System.getenv('TUPIKI_KEY_PASSWORD') ?: ''
        }
    }`
    );
    contents = contents.replace(
      `            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug`,
      `            signingConfig signingConfigs.release`
    );
    cfg.modResults.contents = contents;
    return cfg;
  });
};
