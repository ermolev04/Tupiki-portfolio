import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../apps/server/store.mjs';

const email = process.env.TUPIKI_RESET_EMAIL;
const password = process.env.TUPIKI_RESET_PASSWORD;
if (!email || !password || password.length < 12) {
  throw new Error('Set TUPIKI_RESET_EMAIL and TUPIKI_RESET_PASSWORD (at least 12 characters)');
}
const db = new DatabaseSync(fileURLToPath(new URL('../runtime/game.sqlite', import.meta.url)));
try {
  const player = db.prepare('SELECT id FROM players WHERE email=?').get(email.trim().toLowerCase());
  if (!player) throw new Error('Account not found');
  db.prepare('UPDATE players SET password=? WHERE id=?').run(await hashPassword(password), player.id);
  db.prepare('DELETE FROM sessions WHERE player_id=?').run(player.id);
  console.log(`Password reset for account #${String(player.id).padStart(6, '0')}`);
} finally {
  db.close();
}
