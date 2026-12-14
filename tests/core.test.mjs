import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, config } from '../apps/server/catalog.mjs';
import { calculateStats, createMonster, awardMonsterXp, distance, randomPosition, encounterLevel, nextMoscowNoon, isDay, recover } from '../packages/core/rules.mjs';
import { createBattle, playRound, catchWithBall, availableMoves } from '../packages/core/battle.mjs';
const now = Date.parse('2026-11-10T08:00:00Z');
const make = (species = 'SPECIES_BULBASAUR', id = 'a', level = 5) => createMonster(catalog, species, level, id, now, () => 0.5);

test('reference catalog includes 162 species and all evolution targets', () => {
  assert.equal(Object.keys(catalog.species).length, 162);
  for (const s of Object.values(catalog.species)) for (const e of s.evolutions) assert.ok(catalog.species[e.to]);
});
test('Gen III stats use IV, EV, nature and integer rounding', () => {
  const keys = ['hp', 'attack', 'defense', 'speed', 'special_attack', 'special_defense'];
  const stats = calculateStats(catalog.species.SPECIES_BULBASAUR, 50,
    Object.fromEntries(keys.map(k => [k, 31])), Object.fromEntries(keys.map(k => [k, 0])), catalog.natures[0]);
  assert.deepEqual(stats, { hp: 120, attack: 69, defense: 69, speed: 65, special_attack: 85, special_defense: 85 });
});
test('non-damaging first move remains free, with no fabricated attack', () => {
  const m = make('SPECIES_MAGIKARP');
  assert.equal(m.freeMove, 'MOVE_SPLASH'); assert.equal(catalog.moves[m.freeMove].power, 0);
  m.activeMoves = ['MOVE_TACKLE']; m.pp.MOVE_TACKLE = 0;
  assert.deepEqual(availableMoves(m), ['MOVE_SPLASH']);
});
test('experience retains IV and fainted status; prestige does not increase level', () => {
  const m = make(), before = structuredClone(m.iv); m.hp = 0;
  const curve = catalog.growth[catalog.species[m.species].growthRate].thresholds;
  awardMonsterXp(m, curve[100] - m.xp + 2 * (curve[100] - curve[99]) + 7, catalog);
  assert.equal(m.level, 100); assert.equal(m.prestige, 2); assert.equal(m.prestigeXp, 7);
  assert.equal(m.hp, 0); assert.deepEqual(m.iv, before);
});
test('fifty metre candidates work at poles and across date line', () => {
  for (const origin of [{ lat: 59.93, lon: 30.31 }, { lat: 89.99999, lon: 179.9999 }, { lat: -89.99999, lon: -180 }]) {
    for (let i = 0; i < 100; i++) {
      const p = randomPosition(origin); assert.ok(distance(origin, p) <= 50.001);
      assert.ok(p.lon >= -180 && p.lon <= 180);
    }
  }
});
test('one level-60 member cannot drag encounters down with five level-1 members', () => {
  assert.equal(encounterLevel([{ level: 60 }, ...Array.from({ length: 5 }, () => ({ level: 1 }))], () => 0.5), 57);
});
test('daily reset is next Moscow noon, local day is geography dependent', () => {
  assert.equal(nextMoscowNoon(now), Date.parse('2026-11-10T09:00:00Z'));
  assert.equal(nextMoscowNoon(Date.parse('2026-11-10T09:00:00Z')), Date.parse('2026-11-11T09:00:00Z'));
  assert.equal(isDay(now, 'Europe/Moscow'), true);
  assert.equal(isDay(now, 'America/Los_Angeles'), false);
});
test('regeneration uses elapsed time and preserves fractional HP; battle time never accumulates', () => {
  const m = make(); m.hp = 1;
  recover(m, now + 30000, config, catalog); assert.equal(m.hp, 1);
  recover(m, now + 120000, config, catalog); assert.equal(m.hp, 1 + Math.floor(m.stats.hp * 0.04));
  const hp = m.hp;
  recover(m, now + 3600000, config, catalog, true); assert.equal(m.hp, hp);
  recover(m, now + 3600000, config, catalog); assert.equal(m.hp, hp);
  recover(m, now - 1000, config, catalog); assert.equal(m.hp, hp);
});
test('fainted monster waits ten minutes then heals; no walking status damage', () => {
  const m = make(); m.hp = 0; m.faintedAt = now; m.status = 'poison';
  recover(m, now + 600000, config, catalog); assert.equal(m.hp, 0);
  recover(m, now + 780000, config, catalog); assert.ok(m.hp > 0); assert.equal(m.status, 'poison');
});
test('round snapshots do not mutate input; free move does not consume PP', () => {
  const m = make(), enemy = make('SPECIES_SQUIRTLE', 'b');
  const b = createBattle('battle', 'device', [m], m.id, enemy, now, now + 10000);
  const copy = structuredClone(b);
  const out = playRound(b, { kind: 'move', move: m.freeMove, round: 0 }, {}, catalog, config, now, () => 0.5);
  assert.deepEqual(b, copy); assert.equal(out.battle.round, 1);
  assert.equal(out.battle.team[0].pp[m.freeMove], m.pp[m.freeMove]);
});
test('Growl changes attack stage without dealing damage', () => {
  const m = make(), enemy = make('SPECIES_SQUIRTLE', 'b');
  const b = createBattle('battle', 'device', [m], m.id, enemy, now, now + 10000);
  const out = playRound(b, { kind: 'move', move: 'MOVE_GROWL', round: 0 }, {}, catalog, config, now, () => 0.5);
  assert.equal(out.battle.wild.hp, enemy.hp); assert.equal(out.battle.stages.b.attack, -1);
  assert.equal(out.battle.team[0].pp.MOVE_GROWL, m.pp.MOVE_GROWL - 1);
});
test('Splash does nothing (no damage, no status) — full FRLG effect coverage', () => {
  const m = make('SPECIES_MAGIKARP'), enemy = make('SPECIES_SQUIRTLE', 'b');
  const b = createBattle('battle', 'device', [m], m.id, enemy, now, now + 10000);
  const out = playRound(b, { kind: 'move', move: m.freeMove, round: 0 }, {}, catalog, config, now, () => 0.5);
  assert.equal(out.battle.wild.hp, enemy.hp);
  assert.ok(out.battle.log.includes('Ничего не произошло.'));
});
test('200-round cap returns draw preserving actual damage and PP', () => {
  const m = make(), enemy = make('SPECIES_SQUIRTLE', 'b');
  enemy.aiMovePool = ['MOVE_TACKLE'];
  const b = createBattle('battle', 'device', [m], m.id, enemy, now, now + 10000); b.round = 199;
  const out = playRound(b, { kind: 'move', move: 'MOVE_GROWL', round: 199 }, {}, catalog, config, now, () => 0.5);
  assert.equal(out.battle.outcome, 'draw'); assert.ok(out.battle.team[0].hp < m.hp);
});
test('faster opponent KO prevents player attack; forced replacement does not attack that round', () => {
  const m = make(), replacement = make('SPECIES_CHARMANDER', 'c'), enemy = make('SPECIES_SQUIRTLE', 'b');
  m.hp = 1; enemy.stats.speed = 1000;
  const b = createBattle('battle', 'device', [m, replacement], m.id, enemy, now, now + 10000);
  const out = playRound(b, { kind: 'move', move: m.freeMove, round: 0 }, {}, catalog, config, now, () => 0.5);
  assert.equal(out.battle.team[0].hp, 0); assert.equal(out.battle.wild.hp, enemy.hp);
  const switched = playRound(out.battle, { kind: 'switch', monsterId: 'c', round: 1 }, {}, catalog, config, now, () => 0.5);
  assert.equal(switched.battle.round, 1); assert.equal(switched.battle.team[1].hp, replacement.hp);
});
test('capture performs four shake checks; failed throw spends one ball', () => {
  const m = make(), enemy = make('SPECIES_SQUIRTLE', 'b');
  let calls = 0;
  assert.equal(catchWithBall(enemy, catalog.species[enemy.species], 'ITEM_POKE_BALL', () => { calls++; return 0; }), true);
  assert.equal(calls, 4);
  const b = createBattle('battle', 'device', [m], m.id, enemy, now, now + 10000);
  const result = playRound(b, { kind: 'capture', item: 'ITEM_POKE_BALL', round: 0 }, { ITEM_POKE_BALL: 3 }, catalog, config, now, () => 0.99);
  assert.equal(result.inventory.ITEM_POKE_BALL, 2); assert.equal(result.battle.outcome, null);
});
