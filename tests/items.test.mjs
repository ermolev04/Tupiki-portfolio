import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { catalog, config } from '../apps/server/catalog.mjs';
import { createMonster } from '../packages/core/rules.mjs';
import { createBattle, playRound } from '../packages/core/battle.mjs';

test('field medicine heals, revives and restores PP with exactly one item spent', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const account = await game.register({ email: 'items@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) });
  const command = (kind, payload) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  command('starter.choose', { species: 'SPECIES_BULBASAUR' });
  let player = store.player(account.id), state = JSON.parse(player.state);
  state.monsters[0].hp = Math.max(1, state.monsters[0].stats.hp - 30);
  store.save(player.id, state, player.state, 'test.damage', Date.now());
  const healed = command('item.use', { item: 'ITEM_POTION', monsterId: state.monsters[0].id });
  assert.equal(healed.state.monsters[0].hp, healed.state.monsters[0].stats.hp);
  assert.equal(healed.state.inventory.ITEM_POTION, 998);
  assert.throws(() => command('item.use', { item: 'ITEM_POTION', monsterId: state.monsters[0].id }), { code: 'ITEM_NO_EFFECT' });
  assert.equal(game.state(account.token).inventory.ITEM_POTION, 998);
  player = store.player(account.id); state = JSON.parse(player.state);
  state.monsters[0].hp = 0; state.monsters[0].faintedAt = Date.now(); state.inventory.ITEM_ETHER = 1;
  state.monsters[0].pp[state.monsters[0].learned[0]] = 0;
  store.save(player.id, state, player.state, 'test.faint', Date.now());
  const revived = command('item.use', { item: 'ITEM_REVIVE', monsterId: state.monsters[0].id });
  assert.equal(revived.state.monsters[0].hp, Math.floor(revived.state.monsters[0].stats.hp / 2));
  assert.equal(revived.state.monsters[0].faintedAt, null);
  assert.equal(revived.state.inventory.ITEM_REVIVE, 998);
  const move = revived.state.monsters[0].learned[0];
  const ether = command('item.use', { item: 'ITEM_ETHER', monsterId: revived.state.monsters[0].id, move });
  assert.equal(ether.state.monsters[0].pp[move], 10);
  assert.equal(ether.state.inventory.ITEM_ETHER, 0);
});

test('battle medicine spends a turn and one item', () => {
  const me = createMonster(catalog, 'SPECIES_BULBASAUR', 5, 'me', 0, () => 0);
  const wild = createMonster(catalog, 'SPECIES_SQUIRTLE', 5, 'wild', 0, () => 0);
  me.hp -= 10;
  wild.activeMoves = ['MOVE_GROWL']; wild.freeMove = 'MOVE_GROWL';
  const battle = createBattle('battle', 'device', [me], me.id, wild, 0, 100000);
  const result = playRound(battle, { kind: 'item', item: 'ITEM_POTION', monsterId: me.id, round: 0 }, { ITEM_POTION: 1 }, catalog, config, 0, () => 0);
  assert.equal(result.battle.round, 1);
  assert.equal(result.battle.team[0].hp, me.stats.hp);
  assert.equal(result.inventory.ITEM_POTION, 0);
  assert.match(result.battle.log[0], /HP/);
});

test('team and active moves are validated and saved', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const account = await game.register({ email: 'team@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) });
  const command = (kind, payload) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  const starter = command('starter.choose', { species: 'SPECIES_BULBASAUR' }).state.monsters[0];
  const move = starter.learned[0];
  const result = command('moves.set', { id: starter.id, moves: [move] });
  assert.deepEqual(result.state.monsters[0].activeMoves, [move]);
  assert.throws(() => command('moves.set', { id: starter.id, moves: [] }), { code: 'MOVES_INVALID' });
  assert.throws(() => command('team.set', { ids: [] }), { code: 'TEAM_INVALID' });
  assert.deepEqual(command('team.set', { ids: [starter.id] }).state.team, [starter.id]);
});
