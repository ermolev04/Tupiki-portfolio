const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

// Доверие к собственному CA (apps/mobile/certs/tupiki_ca.crt) — сервер игры со своим
// сертификатом, без покупного домена. Без этого Android не принимает наш TLS.
// CA важен не меньше keystore: потеря/замена сломают связь всех установленных APK.
module.exports = function withTupikiCa(config) {
  config = withDangerousMod(config, ['android', async (cfg) => {
    const resDir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res');
    fs.mkdirSync(path.join(resDir, 'raw'), { recursive: true });
    fs.mkdirSync(path.join(resDir, 'xml'), { recursive: true });
    fs.copyFileSync(
      path.join(cfg.modRequest.projectRoot, 'certs', 'tupiki_ca.crt'),
      path.join(resDir, 'raw', 'tupiki_ca.crt'));
    fs.writeFileSync(path.join(resDir, 'xml', 'network_security_config.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config>
    <trust-anchors>
      <certificates src="system"/>
      <certificates src="@raw/tupiki_ca"/>
    </trust-anchors>
  </base-config>
  <!-- Отладка: Metro dev-server доступен только по cleartext с локальных адресов. -->
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">10.0.2.2</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
    <domain includeSubdomains="false">192.168.0.156</domain>
  </domain-config>
</network-security-config>
`);
    return cfg;
  }]);
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application[0];
    app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    return cfg;
  });
  return config;
};
