import { requireRule } from './rules.mjs';

export const poolCategories = ['local', 'neutral', 'foreign'];

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.lat > point.lat) !== (b.lat > point.lat)
      && point.lon < (b.lon - a.lon) * (point.lat - a.lat) / (b.lat - a.lat) + a.lon) inside = !inside;
  }
  return inside;
}

export function validatePools(pools, catalog) {
  requireRule(pools && typeof pools === 'object', 'POOL_INVALID', 'Некорректный пулл.', 400);
  for (const category of poolCategories) {
    requireRule(Array.isArray(pools[category]) && pools[category].length <= 500, 'POOL_INVALID', 'Некорректная категория пулла.', 400);
    for (const entry of pools[category]) {
      requireRule(catalog.species[entry.species], 'POOL_SPECIES', 'Неизвестный вид в пулле.', 400);
      requireRule(Number.isInteger(entry.minLevel) && Number.isInteger(entry.maxLevel)
        && entry.minLevel >= 1 && entry.maxLevel <= 100 && entry.minLevel <= entry.maxLevel,
      'POOL_LEVELS', 'Уровни пулла должны быть от 1 до 100, минимум не выше максимума.', 400);
      requireRule(Number.isFinite(entry.weight) && entry.weight > 0 && entry.weight <= 1_000_000,
        'POOL_WEIGHT', 'Вес должен быть больше нуля.', 400);
      requireRule(typeof entry.enabled === 'boolean', 'POOL_ENABLED', 'Некорректный переключатель вида.', 400);
    }
  }
}

export function compilePool(entries) {
  const compiled = entries.filter(entry => entry.enabled).map(entry => ({ ...entry }));
  return { entries: compiled, totalWeight: compiled.reduce((sum, entry) => sum + entry.weight, 0) };
}

export function weightedEntry(pool, random, excludedSpecies = new Set(), levelCenter = null) {
  const entries = pool.entries.filter(entry => !excludedSpecies.has(entry.species)
    && (levelCenter === null || (levelCenter >= entry.minLevel && levelCenter <= entry.maxLevel)));
  const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (!entries.length || totalWeight <= 0) return null;
  let roll = random() * totalWeight;
  for (const entry of entries) {
    roll -= entry.weight;
    if (roll < 0) return { entry, totalWeight };
  }
  return { entry: entries.at(-1), totalWeight };
}
