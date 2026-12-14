import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { catalog } from '../apps/server/catalog.mjs';
import { simulateAutoBattle } from '../packages/core/auto.mjs';

test('auto battle uses local rounds, spends no balls and receives 0.8 XP', async t => {
  let now = Date.parse('2026-11-10T08:00:00Z');
  const store = new Store(), game = new Game(store, { clock: () => now, random: () => 0 });
  t.after(() => store.close());
  const account = await game.register({ email: 'auto@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) });
  const command = (kind, payload = {}) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  command('starter.choose', { species: 'SPECIES_BULBASAUR' });
  const player = store.player(account.id), state = JSON.parse(player.state);
  state.level = 10;
  store.save(player.id, state, player.state, 'test.auto.level', now);
  const spawned = command('world.spawn', { position: { lat: 60, lon: 30 }, candidate: { lat: 60, lon: 30 } });
  const leveled = JSON.parse(store.player(account.id).state);
  leveled.monsters[0].level = 50;
  store.save(player.id, leveled, store.player(account.id).state, 'test.auto.monster', now);
  const battle = command('battle.start', { position: { lat: 60, lon: 30 }, encounterId: spawned.event.encounterId,
    monsterId: leveled.monsters[0].id }).state.activeBattle;
  const beforeBalls = battle.team[0].pp;
  const result = simulateAutoBattle(battle, game.state(account.token).inventory, catalog, game.config, () => 0);
  assert.ok(['victory', 'defeat', 'draw'].includes(result.battle.outcome));
  assert.notEqual(result.battle.outcome, 'capture');
  assert.equal(result.inventory.ITEM_POKE_BALL, 999);
  assert.ok(result.battle.round <= 200);
  const completed = command('battle.autoComplete', { battleId: battle.id, battle: result.battle });
  const expected = Math.floor(Math.floor(catalog.species[battle.wild.species].expYield * battle.wild.level / 7) * 0.8);
  assert.equal(completed.event.reward.monsterXpTotal, expected);
  assert.equal(completed.state.activeBattle, null);
  assert.deepEqual(beforeBalls, battle.team[0].pp);
});
