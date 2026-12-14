import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function logError(error, req = null, service = 'game') {
  const directory = process.env.LOG_DIR ?? fileURLToPath(new URL('../../runtime/logs/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${service}-${new Date().toISOString().slice(0, 10)}.log`);
  const line = `${new Date().toISOString()} ${req?.method ?? ''} ${req?.url ?? ''}\n${error?.stack ?? error}\n\n`;
  appendFileSync(file, line, 'utf8');
  console.error(`request failed: ${error?.name ?? error}`);
}
