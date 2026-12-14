import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { GameClient } from '../packages/client/client.mjs';
import { Game } from '../apps/server/game.mjs';
import { Store } from '../apps/server/store.mjs';
const memory = () => {
  const data = new Map();
  return { get: async key => data.get(key) ?? null, set: async (key, value) => data.set(key, value), remove: async key => data.delete(key) };
};
function setup(t) {
  const store = new Store(), game = new Game(store, { clock: () => Date.parse('2026-11-10T08:00:00Z'), random: () => 0 });
  t.after(() => store.close());
  let dropNext = false;
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.split('/').at(-1), body = init.body ? JSON.parse(init.body) : null;
    const token = init.headers.Authorization?.slice(7);
    try {
      const result = path === 'register' ? await game.register(body) : path === 'login' ? await game.login(body)
        : path === 'state' ? game.state(token) : game.command(token, body);
      if (dropNext && path === 'command') { dropNext = false; throw new TypeError('connection lost after commit'); }
      return { ok: true, status: 200, json: async () => result };
    } catch (error) {
      if (!error.status) throw error;
      return { ok: false, status: error.status, json: async () => ({ code: error.code, message: error.message }) };
    }
  };
  const options = { baseUrl: 'http://localhost:18080', secrets: memory(), storage: memory(), randomId: randomUUID, randomDeviceKey: () => 'a'.repeat(64), fetchImpl };
  return { options, game, drop: () => { dropNext = true; } };
}
const credentials = { name: 'Test', email: 'client@example.test', password: 'test-password-12345' };
const position = { lat: 59.9, lon: 30.3 };
test('lost response is retried with same ID after app restart without duplicating starter', async t => {
  const f = setup(t); let client = new GameClient(f.options);
  await client.initialize(); await client.authenticate('register', credentials);
  f.drop(); await assert.rejects(client.command('starter.choose', { species: 'SPECIES_BULBASAUR' }), /connection lost/);
  assert.ok(await client.pendingCommand());
  client = new GameClient(f.options); await client.initialize();
  const replay = await client.retry(); assert.equal(replay.state.monsters.length, 1);
  assert.equal(await client.pendingCommand(), null);
});
test('battle checkpoint lives on old device; new device storage never receives it', async t => {
  const f = setup(t), old = new GameClient(f.options);
  await old.initialize(); await old.authenticate('register', credentials);
  const start = await old.command('starter.choose', { species: 'SPECIES_BULBASAUR' });
  const spawned = await old.command('world.spawn', { position, candidate: position });
  await old.command('battle.start', { position, encounterId: spawned.event.encounterId, monsterId: start.state.team[0] });
  const checkpoint = await old.localBattle(); assert.ok(checkpoint.id);
  const newer = new GameClient({ ...f.options, secrets: memory(), storage: memory(), randomDeviceKey: () => 'b'.repeat(64) });
  await newer.initialize(); const state = await newer.authenticate('login', credentials);
  assert.equal(state.activeBattle, null); assert.equal(await newer.localBattle(), null);
  await assert.rejects(old.loadState(), { code: 'SESSION_EXPIRED' });
  assert.equal((await old.localBattle()).id, checkpoint.id);
  await old.authenticate('login', credentials); assert.equal((await old.loadState()).activeBattle.id, checkpoint.id);
});
test('permanent command rejection clears outbox while transient errors preserve it', async t => {
  const f = setup(t), client = new GameClient(f.options);
  await client.initialize(); await client.authenticate('register', credentials);
  await assert.rejects(client.command('starter.choose', { species: 'SPECIES_MISSING' }), { code: 'STARTER_INVALID' });
  assert.equal(await client.pendingCommand(), null);
  f.drop(); await assert.rejects(client.command('starter.choose', { species: 'SPECIES_CHARMANDER' }));
  assert.ok(await client.pendingCommand());
});
