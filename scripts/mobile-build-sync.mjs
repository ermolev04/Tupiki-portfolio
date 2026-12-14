// Синхронизация исходников в ASCII-копию для Android-сборки.
// NDK/clang не переваривают кириллицу в пути проекта ("Рабочий стол"),
// поэтому gradle запускается из G:\tb — зеркала apps/mobile и packages.
// По просьбе владельца ничего сборочного на диске C не хранится.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = process.env.MOBILE_BUILD_DIR ?? path.join(root, '.build', 'mobile');

if (process.platform !== 'win32') {
  console.error('Скрипт рассчитан на Windows (robocopy).');
  process.exit(1);
}
if (path.resolve(root) === path.resolve(buildDir)) {
  console.error('Build-каталог совпадает с проектом, синхронизация отменена.');
  process.exit(1);
}
mkdirSync(path.join(buildDir, 'apps'), { recursive: true });

const sources = ['apps\\mobile', 'packages\\client', 'packages\\core'];
for (const rel of sources) {
  const from = path.join(root, rel);
  if (!existsSync(from)) { console.error(`Нет источника: ${from}`); process.exit(1); }
  // robocopy: коды 0–7 — успех (1 = скопированы файлы), >=8 — ошибка.
  let status = 0;
  try {
    execFileSync('robocopy', [from, path.join(buildDir, rel), '/MIR', '/NFL', '/NDL', '/NP', '/NJS', '/NJH'], { stdio: 'inherit' });
  } catch (e) {
    status = typeof e.status === 'number' ? e.status : 8;
  }
  if (status >= 8) { console.error(`robocopy завершился с ошибкой (${status}): ${rel}`); process.exit(1); }
}
console.log(`Синхронизировано в ${buildDir}`);
