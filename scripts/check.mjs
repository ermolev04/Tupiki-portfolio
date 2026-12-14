import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { catalog, config } from '../apps/server/catalog.mjs';
import assert from 'node:assert/strict';
function walk(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (['node_modules', '.expo', 'android', 'ios'].includes(entry.name)) continue;
    const name = join(path, entry.name);
    if (entry.isDirectory()) walk(name);
    else if (/\.(mjs|js)$/.test(name)) {
      const result = spawnSync(process.execPath, ['--check', name], { stdio: 'inherit' });
      if (result.status !== 0) process.exit(result.status ?? 1);
    }
  }
}
for (const dir of ['apps', 'packages', 'tests', 'scripts']) walk(dir);
for (const species of [...config.starterSpecies, ...config.prototype.wildSpecies]) assert.ok(catalog.species[species]);
for (const item of Object.keys(config.starterInventory)) assert.ok(catalog.items[item]);
assert.equal(config.battle.maxRounds, 200);
assert.equal(config.spawn.exclusionMetres, 35);
assert.ok(Math.abs(config.spawn.poolChances.local + config.spawn.poolChances.neutral + config.spawn.poolChances.foreign - 1) < 1e-9);
console.log('Syntax and configuration references OK.');
