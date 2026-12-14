import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../apps/server/catalog.mjs';
import { randomNatureMultipliers, calculateStats, createMonster } from '../packages/core/rules.mjs';

test('nature multipliers are persistent per monster, continuous to three decimals and affect real stats', () => {
  const values = [0, 0.005, 0.25, 0.5, 199 / 201];
  const multipliers = randomNatureMultipliers(() => values.shift());
  assert.deepEqual(multipliers, { attack: 0.9, defense: 0.901, speed: 0.95, special_attack: 1, special_defense: 1.099 });
  const species = catalog.species.SPECIES_BULBASAUR;
  const nature = catalog.natures[0];
  const iv = Object.fromEntries(['hp', 'attack', 'defense', 'speed', 'special_attack', 'special_defense'].map(key => [key, 31]));
  const ev = Object.fromEntries(Object.keys(iv).map(key => [key, 0]));
  const normal = calculateStats(species, 50, iv, ev, nature);
  const changed = calculateStats(species, 50, iv, ev, nature, multipliers);
  assert.ok(changed.attack < normal.attack);
  assert.ok(changed.special_defense > normal.special_defense);
  assert.equal(changed.hp, normal.hp);
  const monster = createMonster(catalog, 'SPECIES_BULBASAUR', 5, 'test', 0, () => 0.5);
  assert.equal(monster.natureMultipliers.attack, 1);
  assert.equal(monster.stats.attack, calculateStats(species, 5, monster.iv, monster.ev, nature, monster.natureMultipliers).attack);
});
