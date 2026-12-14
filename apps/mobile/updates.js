import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as IntentLauncher from 'expo-intent-launcher';
import * as FileSystem from 'expo-file-system/legacy';

let running = false, attemptedVersion = 0;
export async function checkForUpdate(baseUrl, onStatus = () => {}) {
  if (Platform.OS !== 'android' || running) return 'Проверка обновления уже выполняется.';
  const current = Number(Application.nativeBuildVersion);
  if (!Number.isInteger(current)) return 'Не удалось определить версию приложения.';
  running = true;
  try {
    const response = await fetch(`${baseUrl}/api/app-version`, { headers: { 'Cache-Control': 'no-cache' } });
    if (!response.ok) return `Сервер версий недоступен: HTTP ${response.status}.`;
    const latest = await response.json();
    if (latest.versionCode <= current) return 'Установлена актуальная версия.';
    if (latest.versionCode === attemptedVersion) return `Обновление ${latest.versionName} уже скачано — завершите установку в открывшемся установщике.`;
    attemptedVersion = latest.versionCode;
    onStatus(`Скачиваем обновление ${latest.versionName}…`);
    const target = `${FileSystem.documentDirectory}tupiki-update.apk`;
    const downloaded = await FileSystem.downloadAsync(`${baseUrl}${latest.apkUrl}`, target);
    if (downloaded.status !== 200) throw new Error(`Загрузка APK: HTTP ${downloaded.status}`);
    const contentUri = await FileSystem.getContentUriAsync(downloaded.uri);
    onStatus('Открываем установку обновления…');
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri, type: 'application/vnd.android.package-archive', flags: 0x10000001,
    });
    return `Обновление ${latest.versionName} скачано, откройте установщик и подтвердите установку.`;
  } catch (error) { return `Не удалось обновить: ${error.message}`; }
  finally { running = false; }
}
