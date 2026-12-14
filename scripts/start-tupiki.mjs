import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = new URL('../', import.meta.url);
const options = { cwd: fileURLToPath(root), stdio: 'inherit' };
const game = spawn(process.execPath, ['apps/server/main.mjs'], options);
let admin;
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  game.kill(); admin?.kill();
  setTimeout(() => process.exit(code), 500).unref();
}
game.on('exit', code => { if (!stopping) { console.error(`Игровой сервер остановился (${code}).`); stop(code ?? 1); } });
process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
let ready = false;
for (let attempt = 0; attempt < 40 && !stopping; attempt++) {
  if (game.exitCode !== null) break;
  try {
    const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? 18080}/health`, { signal: AbortSignal.timeout(500) });
    if (response.ok) { ready = true; break; }
  } catch { /* Server is still starting. */ }
  await delay(250);
}
if (!ready) {
  console.error('Игровой сервер не запустился.');
  stop(1);
} else {
  admin = spawn(process.execPath, ['apps/admin/main.mjs'], options);
  admin.on('exit', code => { if (!stopping) { console.error(`Админка остановилась (${code}).`); stop(code ?? 1); } });
  console.log('Запуск: игра http://127.0.0.1:18080 · админка http://127.0.0.1:18081');
}
