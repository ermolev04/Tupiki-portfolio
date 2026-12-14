import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { createHttpServer } from '../apps/server/http.mjs';
import { config as defaultConfig } from '../apps/server/catalog.mjs';
const position = { lat: 59.9386, lon: 30.3141 };
const testPhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const credentials = { email: 'test@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) };
async function setup(t, path = ':memory:', config = defaultConfig) {
  let now = Date.parse('2026-11-10T08:00:00Z');
  const store = new Store(path), game = new Game(store, { clock: () => now, random: () => 0, config });
  t.after(() => store.close());
  const account = await game.register(credentials);
  const cmd = (kind, payload = {}, requestId = randomUUID(), token = account.token) => game.command(token, { kind, payload, requestId });
  const state = () => game.state(account.token);
  cmd('starter.choose', { species: 'SPECIES_BULBASAUR' });
  return { store, game, account, cmd, state, advance: ms => now += ms };
}
function start(f) {
  const spawned = f.cmd('world.spawn', { position, candidate: position });
  return f.cmd('battle.start', { encounterId: spawned.event.encounterId, monsterId: f.state().team[0], position }).state.activeBattle;
}
test('IDs reserve 000000 and 000001; starter is exactly once', async t => {
  const f = await setup(t); assert.equal(f.account.id, '000002');
  assert.equal(f.state().xp, 0);
  assert.throws(() => f.cmd('starter.choose', { species: 'SPECIES_CHARMANDER' }), { code: 'STARTER_ALREADY_CHOSEN' });
});
test('SQL payload in nickname stays data, passwords and tokens are not stored in plaintext', async t => {
  const f = await setup(t);
  const name = "x'); DROP TABLE players; --";
  await f.game.register({ ...credentials, name, email: 'second@example.test' });
  assert.equal(f.store.byEmail('second@example.test').name, name);
  assert.notEqual(f.store.byEmail(credentials.email).password, credentials.password);
  assert.notEqual(f.store.db.prepare('SELECT token_hash FROM sessions WHERE player_id=2').get().token_hash, f.account.token);
});
test('same request replays result once; reuse with changed payload is rejected', async t => {
  const f = await setup(t), id = randomUUID();
  const args = { position, candidate: position };
  const first = f.cmd('world.spawn', args, id);
  assert.deepEqual(f.cmd('world.spawn', args, id), first);
  assert.equal(f.state().encounters.length, 1);
  assert.throws(() => f.cmd('world.spawn', { ...args, candidate: { lat: 0, lon: 0 } }, id), { code: 'REQUEST_ID_REUSED' });
});
test('active encounter reserves 35m, interaction adds timed exclusion, despawn does not', async t => {
  const f = await setup(t);
  f.cmd('world.spawn', { position, candidate: position }); f.advance(10000);
  assert.equal(f.cmd('world.spawn', { position, candidate: position }).event.reason, 'reserved');
  f.advance(10000);
  const far = { lat: position.lat + 0.002, lon: position.lon };
  f.cmd('world.spawn', { position: far, candidate: far });
  assert.equal(f.state().encounters.length, 1); assert.equal(f.state().exclusions.length, 0);
});
test('spawn coordinates and interaction range are enforced', async t => {
  const f = await setup(t);
  assert.throws(() => f.cmd('world.spawn', { position, candidate: { lat: position.lat + 0.01, lon: position.lon } }), { code: 'CANDIDATE_OUT_OF_RANGE' });
  const spawn = f.cmd('world.spawn', { position, candidate: position });
  assert.throws(() => f.cmd('battle.start', { encounterId: spawn.event.encounterId, monsterId: f.state().team[0], position: { lat: position.lat + 0.001, lon: position.lon } }), { code: 'OUT_OF_RANGE' });
});
test('new phone revokes old token and cannot see or resume the old battle; old phone can reauthenticate', async t => {
  const f = await setup(t), b = start(f);
  const second = await f.game.login({ ...credentials, deviceKey: 'b'.repeat(64) });
  assert.throws(() => f.state(), { code: 'SESSION_EXPIRED' });
  const other = f.game.state(second.token);
  assert.equal(other.activeBattle, null); assert.equal(other.battleOnAnotherDevice, true);
  assert.throws(() => f.cmd('battle.action', { battleId: b.id, round: 0, kind: 'flee' }, randomUUID(), second.token), { code: 'BATTLE_DEVICE' });
  const old = await f.game.login(credentials);
  assert.equal(f.game.state(old.token).activeBattle.id, b.id);
  assert.throws(() => f.game.state(second.token), { code: 'SESSION_EXPIRED' });
});
test('walking XP is deferred until battle ends; buddy multiplier is applied once', async t => {
  const f = await setup(t), initialXp = f.state().monsters[0].xp, b = start(f);
  const after = { lat: position.lat + 100.01 / 111195, lon: position.lon };
  f.cmd('walk.sync', { sequence: 1, points: [position, after] });
  assert.equal(f.state().xp, 0); assert.equal(f.state().walkPending, 1);
  const result = f.cmd('battle.action', { battleId: b.id, round: 0, kind: 'flee' });
  assert.equal(result.state.xp, 10); assert.equal(result.state.monsters[0].xp, initialXp + 30);
  assert.equal(result.state.walkPending, 0);
});
test('walk batches cannot be credited twice even with a fresh command ID', async t => {
  const f = await setup(t), points = [position, { lat: position.lat + 0.01, lon: position.lon }];
  f.cmd('walk.sync', { sequence: 1, points }); const before = f.state();
  assert.throws(() => f.cmd('walk.sync', { sequence: 1, points }), { code: 'WALK_SEQUENCE' });
  assert.equal(f.state().xp, before.xp);
});
test('capture rewards and ball costs apply once on replay; starter is not new species bonus', async t => {
  const f = await setup(t), b = start(f), requestId = randomUUID();
  const payload = { battleId: b.id, round: 0, kind: 'capture', item: 'ITEM_POKE_BALL' };
  const first = f.cmd('battle.action', payload, requestId);
  assert.equal(first.event.outcome, 'capture'); assert.equal(first.state.monsters.length, 2);
  const caught = first.state.monsters[1];
  assert.equal(caught.captureId, 1); assert.equal(caught.caughtWith, 'ITEM_POKE_BALL'); assert.ok(caught.caughtAt > 0);
  assert.equal(first.state.inventory.ITEM_POKE_BALL, 998);
  assert.equal(first.event.reward.playerXp, first.event.reward.monsterXpTotal);
  assert.deepEqual(f.cmd('battle.action', payload, requestId), first);
  assert.equal(f.state().monsters.length, 2);
});
test('reset at Moscow noon ends the battle as flee, preserves costs, allows a new phone to proceed', async t => {
  // Временный флаг fullHealAfterBattle из баланса здесь отключаем: тест проверяет сохранение расходов при сбросе.
  const f = await setup(t, ':memory:', { ...defaultConfig, recovery: { ...defaultConfig.recovery, fullHealAfterBattle: false } }), b = start(f);
  f.cmd('battle.action', { battleId: b.id, round: 0, kind: 'move', move: 'MOVE_GROWL' });
  const second = await f.game.login({ ...credentials, deviceKey: 'b'.repeat(64) });
  f.advance(3600000);
  const state = f.game.state(second.token);
  assert.equal(state.activeBattle, null); assert.equal(state.battleOnAnotherDevice, false);
  assert.equal(state.xp, 0); assert.equal(state.monsters[0].pp.MOVE_GROWL, 39); assert.equal(state.stats.fled, 1);
});
test('server restart preserves battle round, idempotency and session', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'tupiki-test-'));
  const path = join(folder, 'game.sqlite');
  let store = new Store(path);
  t.after(() => {
    store.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(join(folder, `game.sqlite${suffix}`), { force: true });
    rmdirSync(folder);
  });
  let game = new Game(store, { clock: () => Date.parse('2026-11-10T08:00:00Z'), random: () => 0 });
  const auth = await game.register(credentials);
  const cmd = (kind, payload, id = randomUUID()) => game.command(auth.token, { requestId: id, kind, payload });
  cmd('starter.choose', { species: 'SPECIES_BULBASAUR' });
  const spawn = cmd('world.spawn', { position, candidate: position });
  const b = cmd('battle.start', { encounterId: spawn.event.encounterId, monsterId: game.state(auth.token).team[0], position }).state.activeBattle;
  cmd('battle.action', { battleId: b.id, round: 0, kind: 'move', move: 'MOVE_GROWL' });
  store.close(); store = new Store(path); game = new Game(store, { clock: () => Date.parse('2026-11-10T08:00:00Z') });
  assert.equal(game.state(auth.token).activeBattle.round, 1);
  assert.throws(() => cmd('battle.action', { battleId: b.id, round: 0, kind: 'move', move: 'MOVE_GROWL' }), { code: 'ROUND_CONFLICT' });
});
test('audit is append only and excludes walking coordinates', async t => {
  const f = await setup(t);
  f.cmd('walk.sync', { sequence: 1, points: [position] });
  const audit = f.store.db.prepare('SELECT after_state FROM audit ORDER BY id DESC LIMIT 1').get().after_state;
  assert.ok(!audit.includes('walkDevices')); assert.ok(!audit.includes(String(position.lat)));
  assert.throws(() => f.store.db.exec('DELETE FROM audit'), /append only/);
});
test('HTTP routes, JSON validation and protected admin path', async t => {
  const store = new Store(), server = createHttpServer(new Game(store));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); store.close(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${root}/health`)).status, 200);
  assert.equal((await fetch(`${root}/api/state`)).status, 401);
  assert.equal((await fetch(`${root}/admin`)).status, 404);
  assert.equal((await fetch(`${root}/api/command`, { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await fetch(`${root}/api/command`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  const home = await fetch(root); assert.equal(home.status, 200); assert.match(await home.text(), /тестовая площадка/);
});

test('approved supply heals every spin but grants loot only once per hour', async t => {
  const f = await setup(t);
  const initialXp = f.state().xp;
  assert.throws(() => f.cmd('poi.create', { name: 'Неверный тип', description: '', type: 'heal', position }), { code: 'POI_TYPE' });
  const created = f.cmd('poi.create', { name: 'Тестовый покестоп', description: 'У площади', type: 'supply', position, photo: testPhoto });
  assert.equal(created.event.publicId, '00705200000001');
  assert.ok(BigInt(created.event.publicId) >= 99000000000n);
  assert.equal(f.state().xp, initialXp);
  assert.throws(() => f.cmd('poi.spin', { id: created.event.id, position }), { code: 'POI_NOT_FOUND' });
  const admin = await f.game.register({ ...credentials, email: 'admin@tupiki.local', deviceKey: 'c'.repeat(64) });
  f.store.db.prepare("UPDATE players SET role='superadmin' WHERE id=?").run(Number(admin.id));
  const adminCmd = (kind, payload) => f.game.command(admin.token, { kind, payload, requestId: randomUUID() });
  adminCmd('starter.choose', { species: 'SPECIES_BULBASAUR' });
  assert.throws(() => f.cmd('poi.approve', { id: created.event.id }), { code: 'ADMIN_REQUIRED' });
  adminCmd('poi.approve', { id: created.event.id });
  assert.equal(f.state().xp, initialXp + defaultConfig.poiCreation.playerXp);
  const player = f.store.player(2), damaged = JSON.parse(player.state), monster = damaged.monsters[0];
  monster.hp = 0; monster.faintedAt = Date.parse('2026-11-10T08:00:00Z');
  monster.recoveryAt = monster.faintedAt; monster.pp[monster.learned[0]] = 0; monster.status = 'poison';
  f.store.save(player.id, damaged, player.state, 'test.damage', monster.faintedAt);
  const first = f.cmd('poi.spin', { id: created.event.id, position });
  assert.equal(first.event.loot.ITEM_POKE_BALL, 3);
  assert.equal(first.event.loot.ITEM_POTION, 3);
  assert.equal(first.state.monsters[0].hp, first.state.monsters[0].stats.hp);
  assert.equal(first.state.monsters[0].pp[monster.learned[0]], 35);
  assert.equal(first.state.monsters[0].faintedAt, null);
  assert.equal(first.state.monsters[0].status, 'poison');
  const second = f.cmd('poi.spin', { id: created.event.id, position });
  assert.deepEqual(second.event.loot, {});
  assert.equal(second.state.inventory.ITEM_POKE_BALL, first.state.inventory.ITEM_POKE_BALL);
  assert.throws(() => f.cmd('poi.spin', { id: created.event.id, position: { lat: position.lat + 0.001, lon: position.lon } }), { code: 'OUT_OF_RANGE' });
  f.advance(3600000);
  const third = f.cmd('poi.spin', { id: created.event.id, position });
  assert.equal(third.event.loot.ITEM_POKE_BALL, 3);
  assert.equal(third.state.inventory.ITEM_POKE_BALL, first.state.inventory.ITEM_POKE_BALL + 3);
  const server = createHttpServer(f.game);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const approvedPhoto = await fetch(`${root}/poi-photo/${created.event.id}`);
  assert.equal(approvedPhoto.status, 200);
  assert.equal(approvedPhoto.headers.get('content-type'), 'image/png');
  const pending = f.cmd('poi.create', { name: 'Ещё одна заявка', description: '', type: 'supply', position, photo: testPhoto });
  assert.equal(pending.event.publicId, '00705200000002');
  assert.equal((await fetch(`${root}/poi-photo/${pending.event.id}`)).status, 401);
  assert.equal((await fetch(`${root}/poi-photo/${pending.event.id}`, { headers: { Authorization: `Bearer ${f.account.token}` } })).status, 200);
  assert.equal((await fetch(`${root}/poi-photo/${pending.event.id}`, { headers: { Authorization: `Bearer ${admin.token}` } })).status, 200);
  adminCmd('poi.delete', { id: created.event.id });
  assert.equal((await fetch(`${root}/poi-photo/${created.event.id}`)).status, 404);
});

test('player can change nickname from profile with validation', async t => {
  const f = await setup(t);
  const result = f.cmd('profile.rename', { name: '  Новый ник  ' });
  assert.equal(result.state.name, 'Новый ник');
  assert.equal(f.store.player(2).name, 'Новый ник');
  assert.throws(() => f.cmd('profile.rename', { name: '   ' }), { code: 'NAME_INVALID' });
  assert.equal(f.state().name, 'Новый ник');
});
