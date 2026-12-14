import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = process.env.TUPIKI_RELEASE_APK ?? path.join(root, 'apps/mobile/android/app/build/outputs/apk/release/app-release.apk');
const targetDir = path.join(root, 'runtime/latest');
const target = process.env.TUPIKI_APK_PATH ?? path.join(targetDir, 'tupiki.apk');
mkdirSync(targetDir, { recursive: true });
mkdirSync(path.dirname(target), { recursive: true });
copyFileSync(source, target);
console.log(`Latest APK: ${target} (${statSync(target).size} bytes)`);
