import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';

test('recovery code is issued once, can be rotated and resets password and sessions', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const credentials = { email: 'recovery@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) };
  const account = await game.register(credentials);
  assert.match(account.recoveryCode, /^[a-f0-9]{32}$/);
  game.command(account.token, { kind: 'starter.choose', payload: { species: 'SPECIES_BULBASAUR' }, requestId: randomUUID() });
  const rotated = game.command(account.token, { kind: 'profile.recovery', payload: {}, requestId: randomUUID() });
  assert.notEqual(rotated.event.recoveryCode, account.recoveryCode);
  await assert.rejects(game.resetPassword({ email: credentials.email, password: 'new-password-123', recoveryCode: account.recoveryCode }), { code: 'RECOVERY_INVALID' });
  await game.resetPassword({ email: credentials.email, password: 'new-password-123', recoveryCode: rotated.event.recoveryCode });
  assert.throws(() => game.state(account.token), { code: 'SESSION_EXPIRED' });
  const login = await game.login({ ...credentials, password: 'new-password-123' });
  assert.ok(login.token);
});
