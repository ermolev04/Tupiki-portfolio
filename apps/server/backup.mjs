import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function backupStore(store, directory = process.env.BACKUP_DIR ?? fileURLToPath(new URL('../../runtime/backups/', import.meta.url)), keep = 48) {
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `game-${new Date().toISOString().replaceAll(':', '-')}.sqlite`);
  store.db.prepare('VACUUM INTO ?').run(file);
  const old = readdirSync(directory).filter(name => /^game-.*\.sqlite$/.test(name)).sort();
  for (const name of old.slice(0, Math.max(0, old.length - keep))) unlinkSync(path.join(directory, name));
  return file;
}
export function startBackups(store, log = console.log) {
  const run = () => backupStore(store).then(file => log(`Backup: ${file}`)).catch(error => log(`Backup failed: ${error.message}`));
  run();
  const timer = setInterval(run, 3600000);
  timer.unref();
  return timer;
}
