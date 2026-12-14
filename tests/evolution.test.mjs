import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { catalog } from '../apps/server/catalog.mjs';
import { createMonster, awardMonsterXp } from '../packages/core/rules.mjs';

test('captured high-level Meowth does not evolve until a real level-up and confirmation', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const meowth = createMonster(catalog, 'SPECIES_MEOWTH', 34, 'meowth', 0, () => 0);
  awardMonsterXp(meowth, 0, catalog);
  assert.equal(meowth.species, 'SPECIES_MEOWTH'); assert.equal(meowth.pendingEvolution, undefined);
  const curve = catalog.growth[catalog.species.SPECIES_MEOWTH.growthRate].thresholds;
  meowth.xp = curve[35] - 1;
  awardMonsterXp(meowth, 1, catalog);
  assert.equal(meowth.level, 35); assert.equal(meowth.species, 'SPECIES_MEOWTH');
  assert.equal(meowth.pendingEvolution.to, 'SPECIES_PERSIAN');

  const account = await game.register({ email: 'evolution@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) });
  game.command(account.token, { kind: 'starter.choose', payload: { species: 'SPECIES_BULBASAUR' }, requestId: randomUUID() });
  const player = store.player(Number(account.id)), state = JSON.parse(player.state);
  state.monsters[0] = meowth; state.team = [meowth.id];
  store.save(player.id, state, player.state, 'test.meowth', 0);
  const command = (kind, payload) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  command('evolution.cancel', { monsterId: meowth.id });
  assert.equal(game.state(account.token).monsters[0].species, 'SPECIES_MEOWTH');
  assert.equal(game.state(account.token).monsters[0].pendingEvolution, undefined);
  meowth.pendingEvolution = { to: 'SPECIES_PERSIAN', method: 'EVO_LEVEL', fromLevel: 34 };
  const current = store.player(player.id), restored = JSON.parse(current.state);
  restored.monsters[0] = meowth;
  store.save(player.id, restored, current.state, 'test.pending', 0);
  const accepted = command('evolution.accept', { monsterId: meowth.id });
  assert.equal(accepted.event.species, 'SPECIES_PERSIAN');
  assert.equal(accepted.state.monsters[0].species, 'SPECIES_PERSIAN');
});

test('cancelled level evolution is offered again only on the next level', () => {
  const meowth = createMonster(catalog, 'SPECIES_MEOWTH', 34, 'meowth', 0, () => 0);
  const curve = catalog.growth[catalog.species.SPECIES_MEOWTH.growthRate].thresholds;
  meowth.xp = curve[35] - 1; awardMonsterXp(meowth, 1, catalog);
  delete meowth.pendingEvolution; meowth.evolutionCancelledAtLevel = 35;
  awardMonsterXp(meowth, 0, catalog);
  assert.equal(meowth.pendingEvolution, undefined);
  meowth.xp = curve[36] - 1; awardMonsterXp(meowth, 1, catalog);
  assert.equal(meowth.level, 36); assert.equal(meowth.pendingEvolution.to, 'SPECIES_PERSIAN');
});

test('evolution stone is spent only after confirmation and survives cancellation', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const account = await game.register({ email: 'stone@example.test', password: 'not-a-real-password-123', name: 'Тест', deviceKey: 'a'.repeat(64) });
  game.command(account.token, { kind: 'starter.choose', payload: { species: 'SPECIES_BULBASAUR' }, requestId: randomUUID() });
  const player = store.player(Number(account.id)), state = JSON.parse(player.state);
  const eevee = createMonster(catalog, 'SPECIES_EEVEE', 20, state.monsters[0].id, 0, () => 0);
  state.monsters[0] = eevee; state.inventory.ITEM_FIRE_STONE = 1;
  store.save(player.id, state, player.state, 'test.eevee', 0);
  const command = (kind, payload) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  command('item.use', { item: 'ITEM_FIRE_STONE', monsterId: eevee.id });
  let current = game.state(account.token);
  assert.equal(current.monsters[0].species, 'SPECIES_EEVEE');
  assert.equal(current.monsters[0].pendingEvolution.to, 'SPECIES_FLAREON');
  assert.equal(current.inventory.ITEM_FIRE_STONE, 1);
  command('evolution.cancel', { monsterId: eevee.id });
  assert.equal(game.state(account.token).inventory.ITEM_FIRE_STONE, 1);
  command('item.use', { item: 'ITEM_FIRE_STONE', monsterId: eevee.id });
  command('evolution.accept', { monsterId: eevee.id });
  current = game.state(account.token);
  assert.equal(current.monsters[0].species, 'SPECIES_FLAREON');
  assert.equal(current.inventory.ITEM_FIRE_STONE, 0);
});
