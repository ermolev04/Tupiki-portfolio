import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { dungeonBossFor, buildDungeonBoss } from '../packages/core/dungeons.mjs';
import { catalog } from '../apps/server/catalog.mjs';
import { nextMoscowNoon } from '../packages/core/rules.mjs';

const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const position = { lat: 59.9386, lon: 30.3141 };

test('dungeon cycles bosses at Moscow noon and keeps daily generated characteristics stable', () => {
  const now = Date.parse('2026-11-10T08:00:00Z');
  const config = { bosses: [
    { species: 'SPECIES_BULBASAUR', minLevel: 5, statMultiplier: 1.5, movePool: ['MOVE_SCRATCH'], loot: [{ item: 'ITEM_POKE_BALL', min: 1, max: 3, weight: 1 }] },
    { species: 'SPECIES_CHARMANDER', minLevel: 10, statMultiplier: 2, movePool: [], loot: [{ item: 'ITEM_POTION', min: 1, max: 1, weight: 1 }] },
  ] };
  assert.equal(dungeonBossFor(config, now).index, 0);
  assert.equal(dungeonBossFor(config, now + 3600000).index, 1);
  assert.equal(dungeonBossFor(config, now + 86400000).index, 1);
  assert.equal(dungeonBossFor(config, now + 172800000).index, 0);
  const first = buildDungeonBoss(catalog, 'dungeon', config, now, 'a');
  const second = buildDungeonBoss(catalog, 'dungeon', config, now, 'b');
  assert.deepEqual(first.base.iv, second.base.iv);
  assert.equal(first.base.nature, second.base.nature);
  assert.equal(first.battle.stats.attack, Math.round(first.base.stats.attack * 1.5));
});

test('dungeon victory grants loot and locks until noon; capture removes boss multiplier', async t => {
  let now = Date.parse('2026-11-10T08:00:00Z');
  const store = new Store(), game = new Game(store, { clock: () => now, random: () => 0 });
  t.after(() => store.close());
  const account = await game.register({ email: 'admin@tupiki.local', password: 'admin-tupiki-2026', name: 'Админ', deviceKey: 'a'.repeat(64) });
  store.db.prepare("UPDATE players SET role='superadmin' WHERE id=?").run(Number(account.id));
  const command = (kind, payload = {}) => game.command(account.token, { kind, payload, requestId: randomUUID() });
  command('starter.choose', { species: 'SPECIES_BULBASAUR' });
  const created = command('poi.create', { name: 'Тестовый данж', description: '', type: 'dungeon', position, photo });
  const config = { bosses: [
    { species: 'SPECIES_BULBASAUR', minLevel: 5, statMultiplier: 1.5, movePool: [], loot: [{ item: 'ITEM_POKE_BALL', min: 2, max: 2, weight: 1 }] },
    { species: 'SPECIES_CHARMANDER', minLevel: 10, statMultiplier: 2, movePool: [], loot: [{ item: 'ITEM_POTION', min: 1, max: 1, weight: 1 }] },
  ] };
  game.saveDungeonConfig(created.event.id, config, now);
  command('poi.approve', { id: created.event.id });
  assert.equal(game.state(account.token).poi[0].dungeon.name, 'BULBASAUR');
  const entered = command('dungeon.enter', { id: created.event.id, position, monsterId: game.state(account.token).team[0] });
  const battle = entered.state.activeBattle;
  assert.equal(battle.wild.stats.attack, Math.round(battle.dungeon.baseWild.stats.attack * 1.5));
  const player = store.player(account.id), winning = JSON.parse(player.state);
  winning.activeBattle.outcome = 'victory';
  const beforeBalls = winning.inventory.ITEM_POKE_BALL;
  const reward = game.finishBattle(winning, now);
  assert.deepEqual(reward.loot, { item: 'ITEM_POKE_BALL', amount: 2 });
  assert.equal(winning.inventory.ITEM_POKE_BALL, beforeBalls + 2);
  assert.equal(winning.dungeonLocks[created.event.id], nextMoscowNoon(now));
  store.save(player.id, winning, player.state, 'test.dungeon.victory', now);
  assert.throws(() => command('dungeon.enter', { id: created.event.id, position, monsterId: winning.team[0] }), { code: 'DUNGEON_LOCKED' });
  now += 3600000;
  assert.equal(game.state(account.token).poi[0].dungeon.name, 'CHARMANDER');
  const second = command('dungeon.enter', { id: created.event.id, position, monsterId: winning.team[0] }).state.activeBattle;
  const capturing = JSON.parse(store.player(account.id).state);
  capturing.activeBattle.outcome = 'capture';
  const boostedAttack = capturing.activeBattle.wild.stats.attack;
  game.finishBattle(capturing, now);
  const caught = capturing.monsters.at(-1);
  assert.equal(caught.species, 'SPECIES_CHARMANDER');
  assert.equal(caught.stats.attack, second.dungeon.baseWild.stats.attack);
  assert.ok(boostedAttack > caught.stats.attack);
  assert.equal(capturing.inventory.ITEM_POTION, 1000);
});
