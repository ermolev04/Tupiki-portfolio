import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';

const email = process.env.TUPIKI_ADMIN_EMAIL;
const password = process.env.TUPIKI_ADMIN_PASSWORD;
if (!email || !password || password.length < 12) {
  throw new Error('Set TUPIKI_ADMIN_EMAIL and TUPIKI_ADMIN_PASSWORD (at least 12 characters)');
}
const runtime = new URL('../runtime/', import.meta.url);
mkdirSync(runtime, { recursive: true });
const store = new Store(fileURLToPath(new URL('game.sqlite', runtime)));
try {
  if (store.db.prepare("SELECT id FROM players WHERE role='superadmin' LIMIT 1").get()) {
    throw new Error('A superadmin already exists. Use the admin UI to manage roles.');
  }
  const game = new Game(store);
  const account = await game.register({
    email, password, name: 'Администратор', deviceKey: randomBytes(32).toString('hex')
  });
  store.db.prepare("UPDATE players SET role='superadmin' WHERE id=?").run(Number(account.id));
  console.log(`Superadmin created: ${email} (#${account.id}). Save the recovery code privately: ${account.recoveryCode}`);
} finally {
  store.close();
}
