import test from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { AdminService } from '../apps/admin/service.mjs';
import { backupStore } from '../apps/server/backup.mjs';

test('SQLite backup restores all persisted data', async t => {
  const store = new Store();
  t.after(() => store.close());
  store.create('backup@test.local', 'hash', 'Backup', { value: 42 });
  const file = await backupStore(store, 'G:/tb/backups-test', 3);
  const copy = new Store(file);
  t.after(() => { copy.close(); unlinkSync(file); });
  assert.equal(copy.byEmail('backup@test.local').name, 'Backup');
  assert.equal(JSON.parse(copy.byEmail('backup@test.local').state).value, 42);
});

test('superadmin assigns moderator; ordinary user cannot enter admin', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const root = await game.register({ email: 'admin@tupiki.local', password: 'admin-tupiki-2026', name: 'Root', deviceKey: 'a'.repeat(64) });
  store.db.prepare("UPDATE players SET role='superadmin' WHERE id=?").run(Number(root.id));
  const user = await game.register({ email: 'moderator@example.test', password: 'not-a-real-password-123', name: 'Mod', deviceKey: 'b'.repeat(64) });
  const admin = new AdminService(store, game), rootAuth = admin.authorize(await admin.login('admin@tupiki.local', 'admin-tupiki-2026'));
  await assert.rejects(admin.login('moderator@example.test', 'not-a-real-password-123'), { code: 'ADMIN_LOGIN' });
  admin.mutate(rootAuth, 'role.set', { id: Number(user.id), role: 'moderator' });
  const token = await admin.login('moderator@example.test', 'not-a-real-password-123');
  assert.equal(admin.authorize(token).player_id, Number(user.id));
  assert.throws(() => admin.mutate(admin.authorize(token), 'role.set', { id: Number(user.id), role: 'player' }), { code: 'SUPERADMIN_REQUIRED' });
});
