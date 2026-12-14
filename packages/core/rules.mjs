export class GameError extends Error {
  constructor(code, message, status = 409) { super(message); this.code = code; this.status = status; }
}
export function requireRule(condition, code, message, status) {
  if (!condition) throw new GameError(code, message, status);
}
// State is a JSON document; avoid a structuredClone dependency in Hermes.
export const clone = value => JSON.parse(JSON.stringify(value));
export function validPosition(p) {
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}
export function distance(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
// Uniform area distribution, including at the poles and across the date line.
export function randomPosition(origin, radius = 50, random = Math.random) {
  const angle = random() * 2 * Math.PI, arc = Math.sqrt(random()) * radius / 6371000;
  const lat1 = origin.lat * Math.PI / 180, lon1 = origin.lon * Math.PI / 180;
  const lat = Math.asin(Math.sin(lat1) * Math.cos(arc) + Math.cos(lat1) * Math.sin(arc) * Math.cos(angle));
  const lon = lon1 + Math.atan2(Math.sin(angle) * Math.sin(arc) * Math.cos(lat1), Math.cos(arc) - Math.sin(lat1) * Math.sin(lat));
  return { lat: lat * 180 / Math.PI, lon: ((lon * 180 / Math.PI + 540) % 360) - 180 };
}
export function nextMoscowNoon(now) {
  // Moscow is UTC+3; the daily reset is 09:00 UTC, unrelated to local day/night.
  const d = new Date(now); d.setUTCHours(9, 0, 0, 0);
  return d.getTime() > now ? d.getTime() : d.getTime() + 86400000;
}
export function isDay(now, timeZone) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour >= 6 && hour < 18;
}
export function encounterCenter(team) {
  requireRule(team.length > 0, 'TEAM_EMPTY', 'Сначала выберите стартового монстра.');
  const levels = team.map(m => m.level);
  return Math.max(levels.reduce((a, b) => a + b, 0) / levels.length, Math.max(...levels) - 3);
}
export function encounterLevel(team, random = Math.random) {
  const center = encounterCenter(team);
  const offsets = [-3, -2, -2, -1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3];
  return Math.max(1, Math.min(100, Math.round(center) + offsets[Math.floor(random() * offsets.length)]));
}
const statsMap = { hp: 'baseHP', attack: 'baseAttack', defense: 'baseDefense', speed: 'baseSpeed', special_attack: 'baseSpAttack', special_defense: 'baseSpDefense' };
export const statNames = Object.keys(statsMap);
export function randomNatureMultipliers(random = Math.random) {
  return Object.fromEntries(statNames.filter(key => key !== 'hp').map(key => [key, (900 + Math.floor(random() * 201)) / 1000]));
}
export function calculateStats(species, level, iv, ev, nature, natureMultipliers = null) {
  return Object.fromEntries(statNames.map(key => {
    const base = Math.floor((2 * species[statsMap[key]] + iv[key] + Math.floor(ev[key] / 4)) * level / 100);
    const multiplier = natureMultipliers?.[key] ?? nature.multipliers_percent[key] / 100;
    const value = key === 'hp' ? (species.symbol === 'SPECIES_SHEDINJA' ? 1 : base + level + 10)
      : Math.floor((base + 5) * multiplier);
    return [key, value];
  }));
}
export function createMonster(catalog, speciesId, level, id, now, random = Math.random) {
  const species = catalog.species[speciesId];
  requireRule(species && Number.isInteger(level) && level >= 1 && level <= 100, 'MONSTER_INVALID', 'Некорректный вид или уровень.', 400);
  const iv = Object.fromEntries(statNames.map(key => [key, Math.floor(random() * 32)]));
  const ev = Object.fromEntries(statNames.map(key => [key, 0]));
  const nature = catalog.natures[Math.floor(random() * catalog.natures.length)];
  const natureMultipliers = randomNatureMultipliers(random);
  const learned = [...new Set(species.level_up_moves.filter(m => m.level <= level).map(m => m.move))];
  const stats = calculateStats(species, level, iv, ev, nature, natureMultipliers);
  return { id, species: speciesId, name: species.name_en, level, xp: catalog.growth[species.growthRate].thresholds[level],
    prestige: 0, prestigeXp: 0, iv, ev, nature: nature.symbol, natureMultipliers, stats, hp: stats.hp, status: null,
    ability: species.abilities[Math.floor(random() * species.abilities.length)], learned, activeMoves: learned.slice(-4),
    pp: Object.fromEntries(learned.map(move => [move, catalog.moves[move].pp])),
    freeMove: species.level_up_moves[0].move, recoveryAt: now, hpCarry: 0, ppCarry: 0, faintedAt: null };
}
export function evolveMonster(monster, catalog, now = Date.now(), traded = false, requested = null) {
  if (catalog.items[monster.heldItem]?.holdEffect === 'HOLD_EFFECT_PREVENT_EVOLVE') return false;
  const day = isDay(now, 'Europe/Moscow');
  const target = requested
    ? catalog.species[monster.species].evolutions.find(e => e.to === requested.to && e.method === requested.method && e.target_in_catalog)
    : catalog.species[monster.species].evolutions.find(e =>
      (e.method === 'EVO_LEVEL' && monster.level >= e.parameter && e.target_in_catalog)
      || (traded && e.method === 'EVO_TRADE' && e.target_in_catalog)
      || (traded && e.method === 'EVO_TRADE_ITEM' && monster.heldItem === e.parameter && e.target_in_catalog)
      || (e.method === 'EVO_FRIENDSHIP_DAY' && (monster.friendship ?? 70) >= 160 && day && e.target_in_catalog)
      || (e.method === 'EVO_FRIENDSHIP_NIGHT' && (monster.friendship ?? 70) >= 160 && !day && e.target_in_catalog));
  if (!target) return false;
  const next = catalog.species[target.to];
  monster.species = target.to; monster.name = next.name_en;
  const oldMax = monster.stats.hp;
  monster.stats = calculateStats(next, monster.level, monster.iv, monster.ev, catalog.natures.find(n => n.symbol === monster.nature), monster.natureMultipliers);
  if (monster.hp > 0) monster.hp += monster.stats.hp - oldMax;
  for (const { level, move } of next.level_up_moves) {
    if (level <= monster.level && !monster.learned.includes(move)) {
      monster.learned.push(move); monster.pp[move] = catalog.moves[move].pp;
    }
  }
  monster.activeMoves = monster.learned.slice(-4);
  monster.freeMove = next.level_up_moves[0].move;
  delete monster.pendingEvolution;
  delete monster.evolutionCancelledAtLevel;
  return true;
}
export function awardMonsterXp(monster, amount, catalog) {
  requireRule(Number.isSafeInteger(amount) && amount >= 0, 'XP_INVALID', 'Некорректный опыт.', 400);
  const oldLevel = monster.level;
  const s = catalog.species[monster.species], curve = catalog.growth[s.growthRate].thresholds;
  const oldMax = monster.stats.hp;
  const overflow = Math.max(0, monster.xp + amount - curve[100]);
  monster.xp = Math.min(curve[100], monster.xp + amount);
  while (monster.level < 100 && monster.xp >= curve[monster.level + 1]) monster.level++;
  const price = curve[100] - curve[99];
  monster.prestigeXp += overflow;
  monster.prestige += Math.floor(monster.prestigeXp / price);
  monster.prestigeXp %= price;
  monster.stats = calculateStats(s, monster.level, monster.iv, monster.ev, catalog.natures.find(n => n.symbol === monster.nature), monster.natureMultipliers);
  if (monster.hp > 0) monster.hp += monster.stats.hp - oldMax;
  for (const { level, move } of s.level_up_moves) {
    if (level <= monster.level && !monster.learned.includes(move)) {
      monster.learned.push(move); monster.pp[move] = catalog.moves[move].pp;
      // Новые изученные приёмы попадают в активные (последние 4), иначе они невидимы в бою.
      monster.activeMoves = monster.learned.slice(-4);
    }
  }
  if (monster.level > oldLevel && !monster.pendingEvolution && catalog.items[monster.heldItem]?.holdEffect !== 'HOLD_EFFECT_PREVENT_EVOLVE') {
    const day = isDay(Date.now(), 'Europe/Moscow');
    const target = s.evolutions.find(e =>
      (e.method === 'EVO_LEVEL' && monster.level >= e.parameter && e.target_in_catalog)
      || (e.method === 'EVO_FRIENDSHIP_DAY' && (monster.friendship ?? 70) >= 160 && day && e.target_in_catalog)
      || (e.method === 'EVO_FRIENDSHIP_NIGHT' && (monster.friendship ?? 70) >= 160 && !day && e.target_in_catalog));
    if (target) monster.pendingEvolution = { to: target.to, method: target.method, fromLevel: oldLevel };
  }
}
export function awardPlayerXp(state, amount, config) {
  state.xp += amount;
  const p = config.playerProgression;
  let threshold = 0, level = 1;
  while (level < config.playerLevelCap) {
    threshold += p.base + p.linear * level + p.quadratic * level * level;
    if (state.xp < threshold) break;
    level++;
  }
  state.level = level;
}
export function recover(monster, now, config, catalog, frozen = false) {
  if (now <= monster.recoveryAt) return;
  const previous = monster.recoveryAt;
  monster.recoveryAt = now;
  if (frozen) return;
  const start = monster.hp === 0 ? Math.max(previous, (monster.faintedAt ?? previous) + config.recovery.reviveDelaySeconds * 1000) : previous;
  const minutes = Math.max(0, now - start) / 60000;
  monster.hpCarry += minutes * monster.stats.hp * config.recovery.hpFractionPerMinute;
  const gained = Math.floor(monster.hpCarry);
  monster.hp = Math.min(monster.stats.hp, monster.hp + gained);
  monster.hpCarry -= gained;
  if (monster.hp === monster.stats.hp) monster.hpCarry = 0;
  if (monster.hp > 0) monster.faintedAt = null;
  monster.ppCarry += (now - previous) / (config.recovery.secondsPerPp * 1000);
  const pp = Math.floor(monster.ppCarry); monster.ppCarry -= pp;
  for (const move of monster.learned) monster.pp[move] = Math.min(catalog.moves[move].pp, monster.pp[move] + pp);
}
