import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { catalog, config } from '../apps/server/catalog.mjs';
import { createMonster } from '../packages/core/rules.mjs';
import { createBattle, playRound } from '../packages/core/battle.mjs';

test('held items can be assigned, swapped and removed without inventory loss', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const account = await game.register({ email: 'held@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) });
  const command = (kind, payload = {}) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  const monster = command('starter.choose', { species: 'SPECIES_BULBASAUR' }).state.monsters[0];
  const player = store.player(account.id), state = JSON.parse(player.state);
  state.inventory.ITEM_LEFTOVERS = 1; state.inventory.ITEM_QUICK_CLAW = 1;
  store.save(player.id, state, player.state, 'test.held', Date.now());
  assert.equal(command('item.hold', { item: 'ITEM_LEFTOVERS', monsterId: monster.id }).state.inventory.ITEM_LEFTOVERS, 0);
  const swapped = command('item.hold', { item: 'ITEM_QUICK_CLAW', monsterId: monster.id });
  assert.equal(swapped.state.inventory.ITEM_LEFTOVERS, 1);
  assert.equal(swapped.state.monsters[0].heldItem, 'ITEM_QUICK_CLAW');
  const removed = command('item.unhold', { monsterId: monster.id });
  assert.equal(removed.state.inventory.ITEM_QUICK_CLAW, 1);
  assert.equal(removed.state.monsters[0].heldItem, null);
});

test('type-boosting and end-of-round held items affect actual battle', () => {
  const attack = held => {
    const me = createMonster(catalog, 'SPECIES_BULBASAUR', 20, 'me', 0, () => 0.5);
    const wild = createMonster(catalog, 'SPECIES_SQUIRTLE', 20, 'wild', 0, () => 0.5);
    me.heldItem = held;
    const battle = createBattle('battle', 'device', [me], me.id, wild, 0, 100000);
    const out = playRound(battle, { kind: 'move', move: 'MOVE_VINE_WHIP', round: 0 }, {}, catalog, config, 0, () => 0.5);
    return wild.hp - out.battle.wild.hp;
  };
  assert.ok(attack('ITEM_MIRACLE_SEED') >= attack(null));
  const me = createMonster(catalog, 'SPECIES_BULBASAUR', 20, 'me', 0, () => 0.5);
  const wild = createMonster(catalog, 'SPECIES_SQUIRTLE', 20, 'wild', 0, () => 0.5);
  wild.activeMoves = ['MOVE_GROWL']; wild.freeMove = 'MOVE_GROWL';
  me.hp -= 20; me.heldItem = 'ITEM_LEFTOVERS';
  me.activeMoves = ['MOVE_GROWL']; me.freeMove = 'MOVE_GROWL';
  const battle = createBattle('battle', 'device', [me], me.id, wild, 0, 100000);
  const out = playRound(battle, { kind: 'move', move: 'MOVE_GROWL', round: 0 }, {}, catalog, config, 0, () => 0.5);
  assert.ok(out.battle.team[0].hp > me.hp);
  assert.equal(out.battle.team[0].heldItem, 'ITEM_LEFTOVERS');
  out.battle.team[0].status = 'poison'; out.battle.team[0].heldItem = 'ITEM_PECHA_BERRY';
  const cured = playRound(out.battle, { kind: 'move', move: 'MOVE_GROWL', round: 1 }, {}, catalog, config, 0, () => 0.5);
  assert.equal(cured.battle.team[0].status, null);
  assert.equal(cured.battle.team[0].heldItem, null);
});
