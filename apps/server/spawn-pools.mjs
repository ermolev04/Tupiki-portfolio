import { randomUUID } from 'node:crypto';
import { clone, requireRule } from '../../packages/core/rules.mjs';
import { pointInPolygon, validatePools, compilePool, weightedEntry, poolCategories } from '../../packages/core/spawn-pools.mjs';

export class SpawnPools {
  constructor(store, catalog, config) {
    Object.assign(this, { store, catalog, config });
    this.cache = new Map();
    if (!store.db.prepare("SELECT 1 FROM spawn_pools WHERE scope='global'").get()) {
      const entries = config.prototype.wildSpecies.map(species => ({ species, enabled: true,
        minLevel: config.prototype.wildMinLevel, maxLevel: config.prototype.wildMaxLevel, weight: 1 }));
      this.savePools('global', Object.fromEntries(poolCategories.map(category => [category, entries])), Date.now());
    }
  }
  savePools(scope, pools, now) {
    validatePools(pools, this.catalog);
    this.store.db.prepare(`INSERT INTO spawn_pools(scope,pools,updated_at) VALUES(?,?,?)
      ON CONFLICT(scope) DO UPDATE SET pools=excluded.pools,updated_at=excluded.updated_at`)
      .run(scope, JSON.stringify(pools), now);
    this.cache.delete(scope);
  }
  pools(scope) {
    const row = this.store.db.prepare('SELECT * FROM spawn_pools WHERE scope=?').get(scope);
    if (!row) return null;
    if (this.cache.get(scope)?.updatedAt === row.updated_at) return this.cache.get(scope).compiled;
    const raw = JSON.parse(row.pools);
    const compiled = Object.fromEntries(poolCategories.map(category => [category, compilePool(raw[category])]));
    this.cache.set(scope, { updatedAt: row.updated_at, compiled });
    return compiled;
  }
  zones() {
    return this.store.db.prepare('SELECT * FROM spawn_zones ORDER BY priority DESC,name').all()
      .map(zone => ({ ...zone, polygon: JSON.parse(zone.polygon), enabled: Boolean(zone.enabled) }));
  }
  saveZone(data, now) {
    requireRule(typeof data.name === 'string' && data.name.trim().length >= 2 && data.name.length <= 80,
      'ZONE_NAME', 'Название территории от 2 до 80 символов.', 400);
    requireRule(Array.isArray(data.polygon) && data.polygon.length >= 3 && data.polygon.length <= 500
      && data.polygon.every(point => Number.isFinite(point.lat) && Number.isFinite(point.lon)
        && Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180),
    'ZONE_POLYGON', 'Территории нужно минимум три корректные точки.', 400);
    requireRule(Number.isInteger(data.priority) && Math.abs(data.priority) <= 10000, 'ZONE_PRIORITY', 'Некорректный приоритет.', 400);
    validatePools(data.pools, this.catalog);
    const id = data.id ?? randomUUID();
    this.store.db.prepare(`INSERT INTO spawn_zones(id,name,polygon,priority,enabled,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,polygon=excluded.polygon,priority=excluded.priority,
      enabled=excluded.enabled,updated_at=excluded.updated_at`)
      .run(id, data.name.trim(), JSON.stringify(data.polygon), data.priority, data.enabled === false ? 0 : 1, now);
    this.savePools(id, data.pools, now);
    return id;
  }
  deleteZone(id) {
    this.store.db.prepare('DELETE FROM spawn_zones WHERE id=?').run(id);
    this.store.db.prepare('DELETE FROM spawn_pools WHERE scope=?').run(id);
    this.cache.delete(id);
  }
  choose(candidate, random, excludedSpecies = new Set(), levelCenter = null) {
    const zone = this.zones().find(item => item.enabled && pointInPolygon(candidate, item.polygon));
    const scope = zone?.id ?? 'global';
    const roll = random();
    const category = roll < this.config.spawn.poolChances.local ? 'local'
      : roll < this.config.spawn.poolChances.local + this.config.spawn.poolChances.neutral ? 'neutral' : 'foreign';
    let selected = weightedEntry(this.pools(scope)[category], random, excludedSpecies, levelCenter);
    if (!selected && scope !== 'global') selected = weightedEntry(this.pools('global')[category], random, excludedSpecies, levelCenter);
    return selected ? { ...selected, category, scope, zoneId: zone?.id ?? null } : null;
  }
  exportZone(id) {
    const zone = this.store.db.prepare('SELECT * FROM spawn_zones WHERE id=?').get(id);
    if (!zone) return null;
    const pools = this.store.db.prepare('SELECT pools FROM spawn_pools WHERE scope=?').get(id);
    return { ...zone, polygon: JSON.parse(zone.polygon), enabled: Boolean(zone.enabled), pools: pools ? JSON.parse(pools.pools) : null };
  }
  exportGlobal() {
    const row = this.store.db.prepare('SELECT pools FROM spawn_pools WHERE scope=?').get('global');
    return clone(JSON.parse(row.pools));
  }
}
