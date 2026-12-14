import { requireRule, createMonster, clone } from './rules.mjs';
import { aiProfiles } from './ai.mjs';

export function dungeonDay(now) {
  return Math.floor((now - 9 * 3600000) / 86400000);
}

export function dungeonBossFor(config, now) {
  const day = dungeonDay(now);
  const index = ((day % config.bosses.length) + config.bosses.length) % config.bosses.length;
  return { boss: config.bosses[index], index, day };
}

export function validateDungeonConfig(config, catalog) {
  requireRule(config && Array.isArray(config.bosses) && config.bosses.length >= 1 && config.bosses.length <= 50,
    'DUNGEON_BOSSES', 'Добавьте от 1 до 50 боссов.', 400);
  for (const boss of config.bosses) {
    requireRule(catalog.species[boss.species], 'DUNGEON_SPECIES', 'Неизвестный босс.', 400);
    requireRule(Number.isInteger(boss.minLevel) && boss.minLevel >= 1 && boss.minLevel <= 100,
      'DUNGEON_LEVEL', 'Минимальный уровень босса — от 1 до 100.', 400);
    requireRule(Number.isFinite(boss.statMultiplier) && boss.statMultiplier >= 1 && boss.statMultiplier <= 20,
      'DUNGEON_MULTIPLIER', 'Коэффициент усиления — от 1 до 20.', 400);
    requireRule(boss.aiProfile === undefined || aiProfiles[boss.aiProfile], 'DUNGEON_AI', 'Неизвестный профиль поведения босса.', 400);
    requireRule(Array.isArray(boss.loot) && boss.loot.length >= 1 && boss.loot.length <= 50,
      'DUNGEON_LOOT', 'У каждого босса должен быть хотя бы один возможный предмет.', 400);
    for (const item of boss.loot) {
      requireRule(catalog.items[item.item], 'DUNGEON_ITEM', 'Неизвестный предмет в наградах.', 400);
      requireRule(Number.isInteger(item.min) && Number.isInteger(item.max) && item.min >= 1 && item.max >= item.min && item.max <= 999,
        'DUNGEON_ITEM_AMOUNT', 'Некорректное количество награды.', 400);
      requireRule(Number.isFinite(item.weight) && item.weight > 0 && item.weight <= 1_000_000,
        'DUNGEON_ITEM_WEIGHT', 'Вес награды должен быть больше нуля.', 400);
    }
    requireRule(Array.isArray(boss.movePool ?? []) && (boss.movePool ?? []).every(move => catalog.moves[move]),
      'DUNGEON_MOVES', 'Неизвестный приём в будущем пулле босса.', 400);
  }
}

function seededRandom(text) {
  let seed = 2166136261;
  for (let i = 0; i < text.length; i++) { seed ^= text.charCodeAt(i); seed = Math.imul(seed, 16777619); }
  return () => {
    seed += 0x6D2B79F5;
    let value = seed;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

export function buildDungeonBoss(catalog, poiId, config, now, id) {
  const selected = dungeonBossFor(config, now);
  const random = seededRandom(`${poiId}:${selected.day}:${selected.index}`);
  const base = createMonster(catalog, selected.boss.species, selected.boss.minLevel, id, now, random);
  const battle = clone(base);
  for (const stat of Object.keys(battle.stats)) battle.stats[stat] = Math.max(1, Math.round(battle.stats[stat] * selected.boss.statMultiplier));
  battle.hp = battle.stats.hp;
  return { ...selected, base, battle };
}

export function rollDungeonLoot(boss, random) {
  const total = boss.loot.reduce((sum, item) => sum + item.weight, 0);
  let roll = random() * total;
  let selected = boss.loot.at(-1);
  for (const item of boss.loot) { roll -= item.weight; if (roll < 0) { selected = item; break; } }
  return { item: selected.item, amount: selected.min + Math.floor(random() * (selected.max - selected.min + 1)) };
}
