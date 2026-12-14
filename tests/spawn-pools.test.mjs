import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { AdminService } from '../apps/admin/service.mjs';
import { compilePool, weightedEntry, pointInPolygon } from '../packages/core/spawn-pools.mjs';

const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const entry = (species, weight = 1) => ({ species, enabled: true, minLevel: 2, maxLevel: 5, weight });
const pools = (local = [], neutral = [], foreign = []) => ({ local, neutral, foreign });

test('weighted spawn uses weight divided by total weight: roll 14 of 20 selects B', () => {
  const pool = compilePool([entry('A', 10), entry('B', 5), entry('C', 5)]);
  assert.equal(pool.totalWeight, 20);
  assert.equal(weightedEntry(pool, () => 14 / 20).entry.species, 'B');
  assert.equal(weightedEntry(pool, () => 0).entry.species, 'A');
  assert.equal(weightedEntry(pool, () => 0.999).entry.species, 'C');
});

test('zone and global pools select local, neutral and foreign categories at 80/15/5', t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const zoneId = game.spawnPools.saveZone({ name: 'Тестовая зона', priority: 0, enabled: true,
    polygon: [{ lat: 59, lon: 30 }, { lat: 61, lon: 30 }, { lat: 61, lon: 32 }, { lat: 59, lon: 32 }],
    pools: pools([entry('SPECIES_BULBASAUR')], [entry('SPECIES_CHARMANDER')], [entry('SPECIES_SQUIRTLE')]) }, Date.now());
  assert.ok(pointInPolygon({ lat: 60, lon: 31 }, game.spawnPools.exportZone(zoneId).polygon));
  const sequence = [0, 0, 0.85, 0, 0.96, 0];
  const random = () => sequence.shift();
  assert.equal(game.spawnPools.choose({ lat: 60, lon: 31 }, random).entry.species, 'SPECIES_BULBASAUR');
  assert.equal(game.spawnPools.choose({ lat: 60, lon: 31 }, random).entry.species, 'SPECIES_CHARMANDER');
  const foreign = game.spawnPools.choose({ lat: 60, lon: 31 }, random);
  assert.equal(foreign.entry.species, 'SPECIES_SQUIRTLE');
  assert.equal(foreign.scope, zoneId);
  assert.equal(game.spawnPools.choose({ lat: 50, lon: 20 }, () => 0).scope, 'global');
});

test('computer admin has an independent session, creates points/zones and reads audit', async t => {
  const store = new Store(), game = new Game(store);
  t.after(() => store.close());
  const account = await game.register({ email: 'admin@tupiki.local', password: 'admin-tupiki-2026', name: 'Админ', deviceKey: 'a'.repeat(64) });
  store.db.prepare("UPDATE players SET role='superadmin' WHERE id=?").run(Number(account.id));
  const admin = new AdminService(store, game);
  const token = await admin.login('admin@tupiki.local', 'admin-tupiki-2026'), auth = admin.authorize(token);
  assert.ok(game.state(account.token));
  const created = admin.mutate(auth, 'poi.createApproved', { name: 'Компьютерная точка', description: '', type: 'supply',
    position: { lat: 60, lon: 30 }, photo });
  assert.equal(created.status, 'approved');
  admin.mutate(auth, 'zone.save', { name: 'Зона админа', priority: 1, enabled: true,
    polygon: [{ lat: 59, lon: 29 }, { lat: 61, lon: 29 }, { lat: 61, lon: 31 }, { lat: 59, lon: 31 }],
    pools: pools([entry('SPECIES_BULBASAUR', 10)], [entry('SPECIES_CHARMANDER', 5)], [entry('SPECIES_SQUIRTLE', 5)]) });
  const overview = admin.overview(auth);
  assert.equal(overview.poi[0].hasPhoto, true);
  assert.equal(overview.zones.length, 1);
  assert.ok(overview.logs.some(log => log.action === 'admin.zone.save'));
  assert.ok(overview.catalog.length >= 151);
});

test('average team level gates species before weighted selection', () => {
  const pool = compilePool([
    { ...entry('SPECIES_BULBASAUR', 5), minLevel: 2, maxLevel: 8 },
    { ...entry('SPECIES_BUTTERFREE', 10), minLevel: 10, maxLevel: 20 },
  ]);
  assert.equal(weightedEntry(pool, () => 0.99, new Set(), 5).entry.species, 'SPECIES_BULBASAUR');
  assert.equal(weightedEntry(pool, () => 0, new Set(), 12).entry.species, 'SPECIES_BUTTERFREE');
  assert.equal(weightedEntry(pool, () => 0, new Set(), 30), null);
});
