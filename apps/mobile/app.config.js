const production = process.env.APP_ENV === 'production';
if (production && !/^https:\/\//.test(process.env.EXPO_PUBLIC_API_URL ?? '')) {
  throw new Error('Production build requires EXPO_PUBLIC_API_URL with an HTTPS URL');
}
module.exports = {
  expo: {
    name: 'Тупики', slug: 'tupiki', version: '0.1.55', orientation: 'default', userInterfaceStyle: 'dark',
    android: { package: 'dev.tupiki.mobile', versionCode: 58, allowBackup: false, permissions: ['REQUEST_INSTALL_PACKAGES'] },
    ios: { bundleIdentifier: 'dev.tupiki.mobile' },
    plugins: [
      ['expo-build-properties', { android: { minSdkVersion: 31, usesCleartextTraffic: !production } }],
      './plugins/with-override-path-check',
      './plugins/with-release-signing',
      './plugins/with-tupiki-ca',
      'expo-secure-store', 'expo-sqlite',
      ['expo-location', { locationWhenInUsePermission: 'Геопозиция нужна для поиска монстров рядом с вами.', isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true }]
    ],
    extra: { stage: 'prototype', production }
  }
};
