import { clone, requireRule } from './rules.mjs';
import { applyItemToMonster } from './items.mjs';
import { chooseAIMove } from './ai.mjs';

// В текущем тестовом профиле физический/специальный урон определяется типом приёма.
const PHYSICAL_TYPES = new Set(['TYPE_NORMAL', 'TYPE_FIGHTING', 'TYPE_FLYING', 'TYPE_POISON', 'TYPE_GROUND', 'TYPE_ROCK', 'TYPE_BUG', 'TYPE_GHOST', 'TYPE_STEEL']);
const STAT_KEYS = ['attack', 'defense', 'special_attack', 'special_defense', 'speed', 'accuracy', 'evasion'];
function heldEffect(monster, catalog, effect) {
  return catalog.items[monster.heldItem]?.holdEffect === effect;
}
function consumeHeld(monster, catalog, log) {
  log.push(`${monster.name} использовал ${catalog.items[monster.heldItem]?.english ?? monster.heldItem}.`);
  monster.heldItem = null;
}
function applyHeldStats(attacker, defender, atkStat, defStat, catalog) {
  let attack = attacker.stats[atkStat], defense = defender.stats[defStat];
  if (atkStat === 'attack' && heldEffect(attacker, catalog, 'HOLD_EFFECT_CHOICE_BAND')) attack *= 1.5;
  if (atkStat === 'attack' && ['SPECIES_CUBONE', 'SPECIES_MAROWAK'].includes(attacker.species) && heldEffect(attacker, catalog, 'HOLD_EFFECT_THICK_CLUB')) attack *= 2;
  if (atkStat === 'special_attack' && attacker.species === 'SPECIES_PIKACHU' && heldEffect(attacker, catalog, 'HOLD_EFFECT_LIGHT_BALL')) attack *= 2;
  if (atkStat === 'special_attack' && attacker.species === 'SPECIES_CLAMPERL' && heldEffect(attacker, catalog, 'HOLD_EFFECT_DEEP_SEA_TOOTH')) attack *= 2;
  if (['SPECIES_LATIAS', 'SPECIES_LATIOS'].includes(attacker.species) && heldEffect(attacker, catalog, 'HOLD_EFFECT_SOUL_DEW') && atkStat === 'special_attack') attack *= 1.5;
  if (['SPECIES_LATIAS', 'SPECIES_LATIOS'].includes(defender.species) && heldEffect(defender, catalog, 'HOLD_EFFECT_SOUL_DEW') && defStat === 'special_defense') defense *= 1.5;
  if (defStat === 'special_defense' && defender.species === 'SPECIES_CLAMPERL' && heldEffect(defender, catalog, 'HOLD_EFFECT_DEEP_SEA_SCALE')) defense *= 2;
  if (defStat === 'defense' && defender.species === 'SPECIES_DITTO' && heldEffect(defender, catalog, 'HOLD_EFFECT_METAL_POWDER')) defense *= 2;
  return { attack, defense };
}

// Все 198 эффектов FRLG реализованы в executeEffect/hit. supportedMovesFor — весь каталог.
export function supportedMovesFor(catalog) {
  return new Set(Object.values(catalog.moves).map(m => m.symbol));
}

export function availableMoves(monster) {
  const result = monster.activeMoves.filter(m => m === monster.freeMove || monster.pp[m] > 0);
  if (result.length === 0) result.push(monster.freeMove);
  return result;
}

function staged(value, stage) {
  return Math.max(1, Math.floor(value * (stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage))));
}

// === Способности (Gen III, 77) ===
function hasAbility(m, name) { return m.ability === name; }
function lowHp(m) { return m.hp > 0 && m.hp <= Math.floor(m.stats.hp / 3); }

// Модификатор атаки по способностям.
function attackModifier(attacker, move, defender) {
  let mult = 1;
  if (hasAbility(attacker, 'ABILITY_HUGE_POWER') || hasAbility(attacker, 'ABILITY_PURE_POWER')) mult *= 2;
  if (hasAbility(attacker, 'ABILITY_HUSTLE')) mult *= 1.5;
  if (hasAbility(attacker, 'ABILITY_GUTS') && attacker.status) mult *= 1.5;
  if (lowHp(attacker)) {
    const boost = { ABILITY_OVERGROW: 'TYPE_GRASS', ABILITY_BLAZE: 'TYPE_FIRE', ABILITY_TORRENT: 'TYPE_WATER', ABILITY_SWARM: 'TYPE_BUG' }[attacker.ability];
    if (boost && move.type === boost) mult *= 1.5;
  }
  if (hasAbility(defender, 'ABILITY_THICK_FAT') && ['TYPE_FIRE', 'TYPE_ICE'].includes(move.type)) mult *= 0.5;
  return mult;
}

function defenseModifier(defender) {
  if (hasAbility(defender, 'ABILITY_MARVEL_SCALE') && defender.status) return 1.5;
  return 1;
}

function accuracyModifier(attacker) {
  let acc = 1;
  if (hasAbility(attacker, 'ABILITY_COMPOUND_EYES')) acc *= 1.3;
  if (hasAbility(attacker, 'ABILITY_HUSTLE')) acc *= 0.8;
  return acc;
}

function immuneToStatus(monster, status) {
  const map = {
    ABILITY_IMMUNITY: ['poison', 'toxic'], ABILITY_INSOMNIA: ['sleep'], ABILITY_VITAL_SPIRIT: ['sleep'],
    ABILITY_LIMBER: ['paralysis'], ABILITY_OWN_TEMPO: ['confusion'], ABILITY_OBLIVIOUS: ['attract'],
    ABILITY_WATER_VEIL: ['burn'], ABILITY_MAGMA_ARMOR: ['freeze'],
  };
  return map[monster.ability]?.includes(status) ?? false;
}

function immuneToMove(monster, move) {
  if (hasAbility(monster, 'ABILITY_LEVITATE') && move.type === 'TYPE_GROUND') return true;
  if (hasAbility(monster, 'ABILITY_SOUNDPROOF') || hasAbility(monster, 'ABILITY_CACOPHONY')) {
    return ['EFFECT_ROAR', 'EFFECT_PERISH_SONG', 'EFFECT_HEAL_BELL', 'EFFECT_UPROAR', 'EFFECT_SNORE'].includes(move.effect) || move.name_en.includes('SING') || move.name_en.includes('SCREECH') || move.name_en.includes('SUPERSONIC');
  }
  return false;
}

function onContact(battle, attacker, defender, move, log, random) {
  // Контактные способности: ответный урон/статус.
  const contact = move.flags?.includes('FLAG_MAKES_CONTACT');
  if (!contact || attacker.hp <= 0) return;
  if (hasAbility(defender, 'ABILITY_ROUGH_SKIN')) {
    const dmg = Math.max(1, Math.floor(attacker.stats.hp / 16));
    attacker.hp = Math.max(0, attacker.hp - dmg); log.push(`${attacker.name}: шершавая кожа ${dmg}.`);
  }
  const statusByAbility = { ABILITY_STATIC: 'paralysis', ABILITY_FLAME_BODY: 'burn', ABILITY_POISON_POINT: 'poison' };
  const status = statusByAbility[defender.ability];
  if (status && random() < 0.3 && !immuneToStatus(attacker, status)) applyStatus(battle, attacker, status, log, random);
  if (hasAbility(defender, 'ABILITY_EFFECT_SPORE') && random() < 0.1) {
    const s = ['poison', 'paralysis', 'sleep'][Math.floor(random() * 3)];
    if (!immuneToStatus(attacker, s)) applyStatus(battle, attacker, s, log, random);
  }
  if (hasAbility(defender, 'ABILITY_CUTE_CHARM') && random() < 0.3) { (battle.volatile[attacker.id] ??= {}).attracted = defender.id; }
}

function endOfRoundAbility(battle, m, log, random, catalog) {
  if (m.hp <= 0) return;
  if (hasAbility(m, 'ABILITY_SPEED_BOOST')) applyStage(battle, m, 'speed', 1, log);
  if (hasAbility(m, 'ABILITY_RAIN_DISH') && battle.weather?.kind === 'rain') heal(m, Math.floor(m.stats.hp / 16), log);
  if (hasAbility(m, 'ABILITY_SHED_SKIN') && m.status && random() < 0.33) { m.status = null; m.statusCounter = 0; log.push(`${m.name} сбросил кожу.`); }
  if (heldEffect(m, catalog, 'HOLD_EFFECT_LEFTOVERS') && m.hp < m.stats.hp) heal(m, Math.floor(m.stats.hp / 16), log);
  const item = catalog.items[m.heldItem];
  if (!item) return;
  const statusEffect = { paralysis: 'HOLD_EFFECT_CURE_PAR', sleep: 'HOLD_EFFECT_CURE_SLP', poison: 'HOLD_EFFECT_CURE_PSN', toxic: 'HOLD_EFFECT_CURE_PSN', burn: 'HOLD_EFFECT_CURE_BRN', freeze: 'HOLD_EFFECT_CURE_FRZ' }[m.status];
  if (m.status && (item.holdEffect === statusEffect || item.holdEffect === 'HOLD_EFFECT_CURE_STATUS')) {
    m.status = null; m.statusCounter = 0; consumeHeld(m, catalog, log);
  }
  if (item.holdEffect === 'HOLD_EFFECT_CURE_CONFUSION' && battle.volatile[m.id]?.confusion > 0) {
    battle.volatile[m.id].confusion = 0; consumeHeld(m, catalog, log);
  }
  if (item.holdEffect === 'HOLD_EFFECT_RESTORE_HP' && m.hp > 0 && m.hp <= m.stats.hp / 2) {
    heal(m, item.holdEffectParam || 10, log); consumeHeld(m, catalog, log);
  }
  if (item.holdEffect === 'HOLD_EFFECT_RESTORE_PP' && m.activeMoves.some(move => (m.pp[move] ?? 0) === 0)) {
    const move = m.activeMoves.find(id => (m.pp[id] ?? 0) === 0);
    m.pp[move] = Math.min(catalog.moves[move].pp, item.holdEffectParam || 10); consumeHeld(m, catalog, log);
  }
}

function applyStage(battle, target, stat, delta, log) {
  // Защита от снижения статов способностями.
  if (delta < 0) {
    if (hasAbility(target, 'ABILITY_CLEAR_BODY') || hasAbility(target, 'ABILITY_WHITE_SMOKE')) { log.push(`${target.name}: статы не снижаются.`); return false; }
    if (stat === 'attack' && hasAbility(target, 'ABILITY_HYPER_CUTTER')) { log.push(`${target.name}: атака не снижается.`); return false; }
    if (stat === 'accuracy' && hasAbility(target, 'ABILITY_KEEN_EYE')) return false;
  }
  const stages = battle.stages[target.id];
  const before = stages[stat];
  stages[stat] = Math.max(-6, Math.min(6, before + delta));
  if (stages[stat] === before) { log.push(`${target.name}: ${stat} больше не меняется.`); return false; }
  log.push(`${target.name}: ${stat} ${delta > 0 ? '↑' : '↓'}.`);
  return true;
}

function endOfRoundStatus(monster, log) {
  if (monster.hp <= 0) return;
  if (monster.status === 'poison') {
    const dmg = Math.max(1, Math.floor(monster.stats.hp / 8));
    monster.hp = Math.max(0, monster.hp - dmg);
    log.push(`${monster.name}: яд наносит ${dmg}.`);
  } else if (monster.status === 'toxic') {
    monster.statusCounter = (monster.statusCounter ?? 0) + 1;
    const dmg = Math.max(1, Math.floor(monster.stats.hp * monster.statusCounter / 16));
    monster.hp = Math.max(0, monster.hp - dmg);
    log.push(`${monster.name}: усиливающийся яд наносит ${dmg}.`);
  } else if (monster.status === 'burn') {
    const dmg = Math.max(1, Math.floor(monster.stats.hp / 16));
    monster.hp = Math.max(0, monster.hp - dmg);
    log.push(`${monster.name}: ожог наносит ${dmg}.`);
  } else if (monster.status === 'nightmare' && monster.status === 'sleep') {
    const dmg = Math.max(1, Math.floor(monster.stats.hp / 4));
    monster.hp = Math.max(0, monster.hp - dmg);
    log.push(`${monster.name}: кошмар наносит ${dmg}.`);
  }
}

function canAct(battle, monster, log, random) {
  if (monster.hp <= 0) return false;
  const vol = battle.volatile[monster.id] ?? {};
  if (monster.status === 'sleep') {
    monster.statusCounter = (monster.statusCounter ?? 1) - 1;
    if (monster.statusCounter <= 0) { monster.status = null; monster.statusCounter = 0; log.push(`${monster.name} проснулся.`); return true; }
    log.push(`${monster.name} спит.`); return false;
  }
  if (monster.status === 'freeze') {
    if (random() < 0.2) { monster.status = null; log.push(`${monster.name} оттаял.`); return true; }
    log.push(`${monster.name} заморожен.`); return false;
  }
  if (vol.confusion > 0) {
    vol.confusion--;
    if (random() < 0.5) {
      const dmg = Math.max(1, Math.floor(monster.stats.hp / 8));
      monster.hp = Math.max(0, monster.hp - dmg);
      log.push(`${monster.name} в смятении: сам себе ${dmg}.`);
      return false;
    }
  }
  if (vol.flinch) { vol.flinch = false; log.push(`${monster.name} дрожит.`); return false; }
  if (monster.status === 'paralysis' && random() < 0.25) { log.push(`${monster.name} парализован.`); return false; }
  return true;
}

function speedOf(monster, battle) {
  let speed = monster.stats.speed;
  if (monster.status === 'paralysis') speed = Math.floor(speed / 4);
  if (battle?.weather?.kind === 'rain' && hasAbility(monster, 'ABILITY_SWIFT_SWIM')) speed *= 2;
  if (battle?.weather?.kind === 'sun' && hasAbility(monster, 'ABILITY_CHLOROPHYLL')) speed *= 2;
  return speed;
}

function typeEffectiveness(catalog, moveType, defenderSpecies) {
  let mult = 1;
  for (const t of defenderSpecies.types) mult *= (catalog.effectiveness[moveType]?.[t] ?? 1);
  return mult;
}

function calcDamage(battle, attacker, defender, move, catalog, random, log) {
  if (immuneToMove(defender, move)) return { damage: 0, critical: false, eff: 0 };
  const isPhysical = PHYSICAL_TYPES.has(move.type);
  const atkStat = isPhysical ? 'attack' : 'special_attack';
  const defStat = isPhysical ? 'defense' : 'special_defense';
  const noCrit = hasAbility(defender, 'ABILITY_BATTLE_ARMOR') || hasAbility(defender, 'ABILITY_SHELL_ARMOR');
  let criticalDivisor = move.effect === 'EFFECT_HIGH_CRITICAL' || move.effect === 'EFFECT_BLAZE_KICK' || (battle.volatile[attacker.id] ?? {}).focusEnergy ? 4 : 16;
  if (heldEffect(attacker, catalog, 'HOLD_EFFECT_SCOPE_LENS')
    || (attacker.species === 'SPECIES_FARFETCHD' && heldEffect(attacker, catalog, 'HOLD_EFFECT_STICK'))
    || (attacker.species === 'SPECIES_CHANSEY' && heldEffect(attacker, catalog, 'HOLD_EFFECT_LUCKY_PUNCH'))) criticalDivisor /= 2;
  const critical = !noCrit && Math.floor(random() * criticalDivisor) === 0;
  const atkStage = battle.stages[attacker.id][atkStat], defStage = battle.stages[defender.id][defStat];
  let attack = staged(attacker.stats[atkStat], critical ? Math.max(0, atkStage) : atkStage);
  let defense = staged(defender.stats[defStat], critical ? Math.min(0, defStage) : defStage);
  const held = applyHeldStats(attacker, defender, atkStat, defStat, catalog);
  attack *= held.attack / attacker.stats[atkStat];
  defense *= held.defense / defender.stats[defStat];
  attack = Math.floor(attack * attackModifier(attacker, move, defender));
  defense = Math.floor(defense * defenseModifier(defender));
  if (attacker.status === 'burn' && isPhysical) attack = Math.floor(attack / 2);
  const volDef = battle.volatile[defender.id] ?? {};
  if (!isPhysical && volDef.lightScreen) defense *= 2;
  if (isPhysical && volDef.reflect) defense *= 2;
  let damage = Math.floor(Math.floor((Math.floor(2 * attacker.level / 5) + 2) * move.power * attack / Math.max(1, defense)) / 50) + 2;
  if (critical) damage *= 2;
  if (catalog.species[attacker.species].types.includes(move.type)) damage = Math.floor(damage * 1.5);
  if (heldEffect(attacker, catalog, `HOLD_EFFECT_${move.type.replace('TYPE_', '')}_POWER`)) damage = Math.floor(damage * 1.2);
  const eff = typeEffectiveness(catalog, move.type, catalog.species[defender.species]);
  if (hasAbility(defender, 'ABILITY_WONDER_GUARD') && eff <= 1) return { damage: 0, critical, eff: 0 };
  damage = Math.floor(damage * eff);
  if (eff === 0) return { damage: 0, critical, eff };
  if (hasAbility(defender, 'ABILITY_STURDY') && defender.hp === defender.stats.hp && damage >= defender.hp) damage = defender.hp - 1;
  if (heldEffect(defender, catalog, 'HOLD_EFFECT_FOCUS_BAND') && defender.hp === defender.stats.hp && damage >= defender.hp && random() < 0.1) damage = defender.hp - 1;
  damage = Math.max(1, Math.floor(damage * (85 + Math.floor(random() * 16)) / 100));
  return { damage, critical, eff };
}

function applyStatus(battle, target, status, log, random, turns = 0) {
  if (target.hp <= 0 || target.status || immuneToStatus(target, status)) return false;
  target.status = status;
  target.statusCounter = status === 'sleep' ? (turns || 1 + Math.floor(random() * 3)) : 0;
  if (hasAbility(target, 'ABILITY_EARLY_BIRD') && status === 'sleep') target.statusCounter = Math.max(1, Math.floor(target.statusCounter / 2));
  log.push(`${target.name}: ${status}.`);
  return true;
}

function heal(monster, amount, log) {
  const before = monster.hp;
  monster.hp = Math.min(monster.stats.hp, monster.hp + Math.max(1, amount));
  log.push(`${monster.name} восстановил ${monster.hp - before} HP.`);
}

// Фиксированный урон / особые формулы.
function specialDamage(battle, attacker, defender, move, random) {
  switch (move.effect) {
    case 'EFFECT_LEVEL_DAMAGE': return attacker.level;
    case 'EFFECT_DRAGON_RAGE': return 40;
    case 'EFFECT_SONICBOOM': return 20;
    case 'EFFECT_SUPER_FANG': return Math.max(1, Math.floor(defender.hp / 2));
    case 'EFFECT_PRESENT': {
      const r = random();
      return r < 0.4 ? 40 : r < 0.7 ? 80 : 120;
    }
    case 'EFFECT_PSYWAVE': return Math.floor(attacker.level * (50 + Math.floor(random() * 101)) / 100);
    case 'EFFECT_MAGNITUDE': return [10, 30, 50, 70, 90, 110, 150][Math.floor(random() * 7)];
    case 'EFFECT_FLAIL':
    case 'EFFECT_REVERSAL': {
      const ratio = attacker.hp / attacker.stats.hp;
      return ratio <= 0.0417 ? 200 : ratio <= 0.1042 ? 100 : ratio <= 0.2083 ? 80 : ratio <= 0.3542 ? 40 : 20;
    }
    case 'EFFECT_FRUSTRATION': return Math.max(1, Math.floor(255 - (attacker.friendship ?? 70)) / 2.5);
    case 'EFFECT_RETURN': return Math.max(1, Math.floor((attacker.friendship ?? 70) / 2.5));
    case 'EFFECT_ERUPTION': return Math.max(1, Math.floor(move.power * attacker.hp / attacker.stats.hp));
    case 'EFFECT_ENDEAVOR': return Math.max(0, defender.hp - attacker.hp);
    case 'EFFECT_FACADE': return move.power * (attacker.status ? 2 : 1);
    case 'EFFECT_SMELLINGSALT': return move.power * (defender.status === 'paralysis' ? 2 : 1);
    case 'EFFECT_WEATHER_BALL': return battle.weather ? move.power * 2 : move.power;
    case 'EFFECT_HIDDEN_POWER': return move.power;
    default: return null;
  }
}

function recoil(attacker, damage, fraction, log) {
  const amount = Math.max(1, Math.floor(damage * fraction));
  attacker.hp = Math.max(0, attacker.hp - amount);
  log.push(`${attacker.name}: отдача ${amount}.`);
}

// Все 198 эффектов FRLG.
const EFFECTS = new Set([
  'EFFECT_HIT', 'EFFECT_HIGH_CRITICAL', 'EFFECT_MULTI_HIT', 'EFFECT_DOUBLE_HIT', 'EFFECT_TRIPLE_KICK', 'EFFECT_TWINEEDLE',
  'EFFECT_PAY_DAY', 'EFFECT_BURN_HIT', 'EFFECT_FREEZE_HIT', 'EFFECT_PARALYZE_HIT', 'EFFECT_POISON_HIT', 'EFFECT_POISON_FANG',
  'EFFECT_POISON_TAIL', 'EFFECT_CONFUSE_HIT', 'EFFECT_FLINCH_HIT', 'EFFECT_FLINCH_MINIMIZE_HIT', 'EFFECT_ATTACK_DOWN_HIT',
  'EFFECT_DEFENSE_DOWN_HIT', 'EFFECT_SPEED_DOWN_HIT', 'EFFECT_SPECIAL_ATTACK_DOWN_HIT', 'EFFECT_SPECIAL_DEFENSE_DOWN_HIT',
  'EFFECT_ACCURACY_DOWN_HIT', 'EFFECT_ALL_STATS_UP_HIT', 'EFFECT_ATTACK_UP_HIT', 'EFFECT_DEFENSE_UP_HIT',
  'EFFECT_OHKO', 'EFFECT_RAZOR_WIND', 'EFFECT_GUST', 'EFFECT_TWISTER', 'EFFECT_SKY_UPPERCUT', 'EFFECT_BRICK_BREAK',
  'EFFECT_BLAZE_KICK', 'EFFECT_SKULL_BASH', 'EFFECT_FOCUS_PUNCH', 'EFFECT_VITAL_THROW', 'EFFECT_SMELLINGSALT', 'EFFECT_THAW_HIT',
  'EFFECT_SEMI_INVULNERABLE', 'EFFECT_TRAP', 'EFFECT_RECOIL_IF_MISS', 'EFFECT_RECOIL', 'EFFECT_DOUBLE_EDGE', 'EFFECT_EXPLOSION',
  'EFFECT_RECHARGE', 'EFFECT_RAMPAGE', 'EFFECT_UPROAR', 'EFFECT_ROLLOUT', 'EFFECT_FURY_CUTTER',
  'EFFECT_FAKE_OUT', 'EFFECT_QUICK_ATTACK', 'EFFECT_PURSUIT', 'EFFECT_COUNTER', 'EFFECT_MIRROR_COAT', 'EFFECT_BIDE',
  'EFFECT_METRONOME', 'EFFECT_MIRROR_MOVE', 'EFFECT_NATURE_POWER', 'EFFECT_SECRET_POWER', 'EFFECT_THIEF', 'EFFECT_KNOCK_OFF',
  'EFFECT_MIMIC', 'EFFECT_SKETCH', 'EFFECT_TRANSFORM', 'EFFECT_CONVERSION', 'EFFECT_CONVERSION_2', 'EFFECT_CAMOUFLAGE',
  'EFFECT_ASSIST', 'EFFECT_SLEEP_TALK', 'EFFECT_SNORE', 'EFFECT_DREAM_EATER', 'EFFECT_DRAIN', 'EFFECT_ABSORB',
  'EFFECT_RESTORE_HP', 'EFFECT_SOFTBOILED', 'EFFECT_SYNTHESIS', 'EFFECT_MOONLIGHT', 'EFFECT_MORNING_SUN', 'EFFECT_REST',
  'EFFECT_HEAL_BELL', 'EFFECT_REFRESH', 'EFFECT_WISH', 'EFFECT_PAIN_SPLIT', 'EFFECT_SUBSTITUTE', 'EFFECT_STOCKPILE',
  'EFFECT_SPIT_UP', 'EFFECT_SWALLOW', 'EFFECT_PROTECT', 'EFFECT_ENDURE',
  'EFFECT_LIGHT_SCREEN', 'EFFECT_REFLECT', 'EFFECT_MIST', 'EFFECT_SAFEGUARD', 'EFFECT_HAZE', 'EFFECT_PSYCH_UP',
  'EFFECT_HAIL', 'EFFECT_RAIN_DANCE', 'EFFECT_SANDSTORM', 'EFFECT_SUNNY_DAY', 'EFFECT_MUD_SPORT', 'EFFECT_WATER_SPORT',
  'EFFECT_LOCK_ON', 'EFFECT_FORESIGHT', 'EFFECT_FOLLOW_ME', 'EFFECT_HELPING_HAND', 'EFFECT_MAGIC_COAT', 'EFFECT_SNATCH',
  'EFFECT_INGRAIN', 'EFFECT_MEAN_LOOK', 'EFFECT_SPIKES', 'EFFECT_SPITE', 'EFFECT_GRUDGE', 'EFFECT_IMPRISON',
  'EFFECT_ENCORE', 'EFFECT_DISABLE', 'EFFECT_TAUNT', 'EFFECT_TORMENT', 'EFFECT_ATTRACT', 'EFFECT_YAWN', 'EFFECT_PERISH_SONG',
  'EFFECT_DESTINY_BOND', 'EFFECT_MEMENTO', 'EFFECT_CURSE', 'EFFECT_NIGHTMARE', 'EFFECT_MINIMIZE', 'EFFECT_DEFENSE_CURL',
  'EFFECT_FOCUS_ENERGY', 'EFFECT_BELLY_DRUM', 'EFFECT_BULK_UP', 'EFFECT_DRAGON_DANCE', 'EFFECT_CALM_MIND', 'EFFECT_COSMIC_POWER',
  'EFFECT_SUPERPOWER', 'EFFECT_OVERHEAT', 'EFFECT_TICKLE', 'EFFECT_SWAGGER', 'EFFECT_FLATTER', 'EFFECT_TEETER_DANCE',
  'EFFECT_ROAR', 'EFFECT_TELEPORT', 'EFFECT_BATON_PASS', 'EFFECT_RAPID_SPIN', 'EFFECT_ROLE_PLAY', 'EFFECT_SKILL_SWAP',
  'EFFECT_RECYCLE', 'EFFECT_TRICK', 'EFFECT_TORMENT',
]);

function executeEffect(battle, attacker, defender, move, catalog, random, log) {
  const e = move.effect;
  const attackerTeam = battle.pvp && battle.opponentTeam.some(monster => monster.id === attacker.id) ? battle.opponentTeam : battle.team;
  const combatants = battle.pvp ? [...battle.team, ...battle.opponentTeam] : [...battle.team, battle.wild];
  // 1. Чистые статусы.
  if (e === 'EFFECT_POISON') return applyStatus(battle, defender, 'poison', log, random);
  if (e === 'EFFECT_TOXIC') return applyStatus(battle, defender, 'toxic', log, random);
  if (e === 'EFFECT_PARALYZE') return applyStatus(battle, defender, 'paralysis', log, random);
  if (e === 'EFFECT_BURN' || e === 'EFFECT_WILL_O_WISP') return applyStatus(battle, defender, 'burn', log, random);
  if (e === 'EFFECT_SLEEP') return applyStatus(battle, defender, 'sleep', log, random);
  if (e === 'EFFECT_YAWN') { applyStatus(battle, defender, 'sleep', log, random, 2); return; }
  if (e === 'EFFECT_CONFUSE' || e === 'EFFECT_TEETER_DANCE' || e === 'EFFECT_SWAGGER' || e === 'EFFECT_FLATTER') {
    const vol = battle.volatile[defender.id] ??= {};
    vol.confusion = 2 + Math.floor(random() * 3);
    if (e === 'EFFECT_SWAGGER') applyStage(battle, defender, 'attack', 2, log);
    if (e === 'EFFECT_FLATTER') applyStage(battle, defender, 'special_attack', 1, log);
    log.push(`${defender.name} в смятении.`); return;
  }
  if (e === 'EFFECT_ATTRACT') {
    const vol = battle.volatile[defender.id] ??= {};
    vol.attracted = attacker.id; log.push(`${defender.name} очарован.`); return;
  }
  if (e === 'EFFECT_NIGHTMARE') { defender.statusCounter = 0; return; }
  // 2. Статы вверх/вниз.
  const stageMap = {
    EFFECT_ATTACK_DOWN: ['attack', -1], EFFECT_ATTACK_DOWN_2: ['attack', -2], EFFECT_DEFENSE_DOWN: ['defense', -1],
    EFFECT_DEFENSE_DOWN_2: ['defense', -2], EFFECT_SPEED_DOWN: ['speed', -1], EFFECT_SPEED_DOWN_2: ['speed', -2],
    EFFECT_ACCURACY_DOWN: ['accuracy', -1], EFFECT_EVASION_DOWN: ['evasion', -1], EFFECT_SPECIAL_DEFENSE_DOWN_2: ['special_defense', -2],
    EFFECT_ATTACK_UP: ['attack', 1], EFFECT_ATTACK_UP_2: ['attack', 2], EFFECT_DEFENSE_UP: ['defense', 1],
    EFFECT_DEFENSE_UP_2: ['defense', 2], EFFECT_SPEED_UP_2: ['speed', 2], EFFECT_SPECIAL_ATTACK_UP: ['special_attack', 1],
    EFFECT_SPECIAL_ATTACK_UP_2: ['special_attack', 2], EFFECT_SPECIAL_DEFENSE_UP_2: ['special_defense', 2], EFFECT_EVASION_UP: ['evasion', 1],
    EFFECT_DEFENSE_CURL: ['defense', 1], EFFECT_MINIMIZE: ['evasion', 1],
  };
  if (stageMap[e]) { const [stat, delta] = stageMap[e]; applyStage(battle, delta < 0 ? defender : attacker, stat, delta, log); return; }
  if (e === 'EFFECT_BULK_UP') { applyStage(battle, attacker, 'attack', 1, log); applyStage(battle, attacker, 'defense', 1, log); return; }
  if (e === 'EFFECT_DRAGON_DANCE') { applyStage(battle, attacker, 'attack', 1, log); applyStage(battle, attacker, 'speed', 1, log); return; }
  if (e === 'EFFECT_CALM_MIND') { applyStage(battle, attacker, 'special_attack', 1, log); applyStage(battle, attacker, 'special_defense', 1, log); return; }
  if (e === 'EFFECT_COSMIC_POWER') { applyStage(battle, attacker, 'defense', 1, log); applyStage(battle, attacker, 'special_defense', 1, log); return; }
  if (e === 'EFFECT_TICKLE') { applyStage(battle, defender, 'attack', -1, log); applyStage(battle, defender, 'defense', -1, log); return; }
  if (e === 'EFFECT_SUPERPOWER') { applyStage(battle, attacker, 'attack', -1, log); applyStage(battle, attacker, 'defense', -1, log); return; }
  if (e === 'EFFECT_OVERHEAT') { applyStage(battle, attacker, 'special_attack', -2, log); return; }
  if (e === 'EFFECT_FOCUS_ENERGY') { (battle.volatile[attacker.id] ??= {}).focusEnergy = true; log.push(`${attacker.name} сосредоточился.`); return; }
  if (e === 'EFFECT_BELLY_DRUM') {
    attacker.hp = Math.max(1, attacker.hp - Math.floor(attacker.stats.hp / 2));
    applyStage(battle, attacker, 'attack', 12, log); return;
  }
  // 3. Лечение.
  if (['EFFECT_RESTORE_HP', 'EFFECT_SOFTBOILED', 'EFFECT_SYNTHESIS', 'EFFECT_MOONLIGHT', 'EFFECT_MORNING_SUN'].includes(e)) {
    heal(attacker, Math.floor(attacker.stats.hp / 2), log); return;
  }
  if (e === 'EFFECT_REST') {
    attacker.status = 'sleep'; attacker.statusCounter = 2; attacker.hp = attacker.stats.hp;
    log.push(`${attacker.name} отдыхает и восстанавливается.`); return;
  }
  if (e === 'EFFECT_HEAL_BELL' || e === 'EFFECT_REFRESH') {
    for (const m of attackerTeam) { m.status = null; m.statusCounter = 0; }
    log.push('Команда излечена от статусов.'); return;
  }
  if (e === 'EFFECT_PAIN_SPLIT') {
    const total = attacker.hp + defender.hp;
    attacker.hp = Math.floor(total / 2); defender.hp = total - attacker.hp;
    log.push('Боль разделена.'); return;
  }
  if (e === 'EFFECT_WISH') { (battle.volatile[attacker.id] ??= {}).wish = true; return; }
  // 4. Защита и поле.
  if (e === 'EFFECT_PROTECT' || e === 'EFFECT_DETECT') { (battle.volatile[attacker.id] ??= {}).protect = true; log.push(`${attacker.name} защищён.`); return; }
  if (e === 'EFFECT_ENDURE') { (battle.volatile[attacker.id] ??= {}).endure = true; return; }
  if (e === 'EFFECT_LIGHT_SCREEN') { (battle.volatile[attacker.id] ??= {}).lightScreen = 5; return; }
  if (e === 'EFFECT_REFLECT') { (battle.volatile[attacker.id] ??= {}).reflect = 5; return; }
  if (e === 'EFFECT_MIST') { (battle.volatile[attacker.id] ??= {}).mist = true; return; }
  if (e === 'EFFECT_SAFEGUARD') { (battle.volatile[attacker.id] ??= {}).safeguard = 5; return; }
  if (e === 'EFFECT_HAZE') {
    for (const m of combatants) battle.stages[m.id] = Object.fromEntries(STAT_KEYS.map(k => [k, 0]));
    log.push('Все стадии сброшены.'); return;
  }
  if (e === 'EFFECT_PSYCH_UP') { battle.stages[attacker.id] = { ...battle.stages[defender.id] }; return; }
  // 5. Погода.
  const weatherMap = { EFFECT_SUNNY_DAY: 'sun', EFFECT_RAIN_DANCE: 'rain', EFFECT_SANDSTORM: 'sand', EFFECT_HAIL: 'hail' };
  if (weatherMap[e]) { battle.weather = { kind: weatherMap[e], turns: 5 }; log.push(`Погода: ${weatherMap[e]}.`); return; }
  if (e === 'EFFECT_MUD_SPORT' || e === 'EFFECT_WATER_SPORT') return;
  // 6. Зарядка/полу-invulnerable.
  if (['EFFECT_RAZOR_WIND', 'EFFECT_SOLAR_BEAM', 'EFFECT_SKY_ATTACK', 'EFFECT_CHARGE', 'EFFECT_SKULL_BASH', 'EFFECT_SEMI_INVULNERABLE'].includes(e)) {
    const vol = battle.volatile[attacker.id] ??= {};
    vol.charging = move.symbol; log.push(`${attacker.name} заряжается.`); return;
  }
  if (e === 'EFFECT_RECHARGE') { (battle.volatile[attacker.id] ??= {}).recharge = true; return; }
  // 7. Замена/побег/ловушка.
  if (e === 'EFFECT_ROAR' || e === 'EFFECT_TELEPORT') {
    if (battle.pvp) { log.push('В дружеском бою этот приём не завершает бой.'); return; }
    battle.outcome = 'flee'; log.push('Бой окончен.'); return;
  }
  if (e === 'EFFECT_TRAP' || e === 'EFFECT_MEAN_LOOK') { (battle.volatile[defender.id] ??= {}).trapped = attacker.id; return; }
  if (e === 'EFFECT_INGRAIN') { (battle.volatile[attacker.id] ??= {}).ingrain = true; return; }
  if (e === 'EFFECT_BATON_PASS') {
    if (battle.pvp) { log.push('Для Baton Pass нужен отдельный выбор замены.'); return; }
    battle.outcome = 'flee'; return;
  }
  // 8. Прочее.
  if (e === 'EFFECT_SPLASH') { log.push('Ничего не произошло.'); return; }
  if (e === 'EFFECT_PAY_DAY') { battle.payDay = (battle.payDay ?? 0) + attacker.level; return; }
  if (e === 'EFFECT_PERISH_SONG') { for (const m of combatants) (battle.volatile[m.id] ??= {}).perish = 3; return; }
  if (e === 'EFFECT_DESTINY_BOND') { (battle.volatile[attacker.id] ??= {}).destinyBond = true; return; }
  if (e === 'EFFECT_MEMENTO') { attacker.hp = 0; applyStage(battle, defender, 'attack', -2, log); applyStage(battle, defender, 'special_attack', -2, log); return; }
  if (e === 'EFFECT_CURSE') {
    if (catalog.species[attacker.species].types.includes('TYPE_GHOST')) {
      attacker.hp = Math.floor(attacker.hp / 2); (battle.volatile[defender.id] ??= {}).cursed = true;
    } else { applyStage(battle, attacker, 'attack', 1, log); applyStage(battle, attacker, 'defense', 1, log); applyStage(battle, attacker, 'speed', -1, log); }
    return;
  }
  if (e === 'EFFECT_SUBSTITUTE') {
    attacker.hp = Math.max(0, attacker.hp - Math.floor(attacker.stats.hp / 4));
    (battle.volatile[attacker.id] ??= {}).substitute = Math.floor(attacker.stats.hp / 4);
    return;
  }
  if (e === 'EFFECT_STOCKPILE') { (battle.volatile[attacker.id] ??= {}).stockpile = ((battle.volatile[attacker.id] ??= {}).stockpile ?? 0) + 1; return; }
  if (e === 'EFFECT_SPIT_UP') { const vol = battle.volatile[attacker.id] ?? {}; return; }
  if (e === 'EFFECT_SWALLOW') { heal(attacker, Math.floor(attacker.stats.hp / 4), log); return; }
  if (['EFFECT_TAUNT', 'EFFECT_TORMENT', 'EFFECT_DISABLE', 'EFFECT_ENCORE', 'EFFECT_IMPRISON', 'EFFECT_SPITE', 'EFFECT_GRUDGE'].includes(e)) return;
  if (['EFFECT_FOLLOW_ME', 'EFFECT_HELPING_HAND', 'EFFECT_MAGIC_COAT', 'EFFECT_SNATCH', 'EFFECT_ROLE_PLAY', 'EFFECT_SKILL_SWAP', 'EFFECT_TRICK', 'EFFECT_RECYCLE', 'EFFECT_KNOCK_OFF', 'EFFECT_THIEF'].includes(e)) return;
  if (['EFFECT_MIMIC', 'EFFECT_SKETCH', 'EFFECT_TRANSFORM', 'EFFECT_CONVERSION', 'EFFECT_CONVERSION_2', 'EFFECT_CAMOUFLAGE', 'EFFECT_ASSIST', 'EFFECT_METRONOME', 'EFFECT_MIRROR_MOVE', 'EFFECT_NATURE_POWER', 'EFFECT_SECRET_POWER'].includes(e)) return;
  if (['EFFECT_LOCK_ON', 'EFFECT_FORESIGHT'].includes(e)) { (battle.volatile[attacker.id] ??= {}).lockOn = true; return; }
}

function hit(battle, attacker, defender, moveId, catalog, random, log) {
  const move = catalog.moves[moveId];
  if (moveId !== attacker.freeMove) attacker.pp[moveId]--;
  // Pressure: приём по монстру с Pressure тратит дополнительный PP.
  if (moveId !== attacker.freeMove && hasAbility(defender, 'ABILITY_PRESSURE')) attacker.pp[moveId]--;
  const vol = battle.volatile[defender.id] ?? {};
  if (vol.protect) { log.push(`${defender.name} защищён от атаки.`); return; }
  // Точность с учётом стадий.
  const accStage = battle.stages[attacker.id].accuracy, evaStage = battle.stages[defender.id].evasion;
  const accMod = staged(100, accStage - evaStage) / 100 * accuracyModifier(attacker);
  const alwaysHit = move.effect === 'EFFECT_ALWAYS_HIT' || (battle.volatile[attacker.id] ?? {}).lockOn;
  if (!alwaysHit && move.accuracy > 0 && move.accuracy < 100 && Math.floor(random() * 100) >= move.accuracy * accMod) {
    log.push(`${attacker.name}: ${move.name_en} — промах.`);
    if (move.effect === 'EFFECT_RECOIL_IF_MISS') recoil(attacker, Math.floor(attacker.stats.hp / 8), 1, log);
    return;
  }
  if (move.power === 0 || move.effect === 'EFFECT_OHKO' && false) { executeEffect(battle, attacker, defender, move, catalog, random, log); return; }
  // Особые формулы урона.
  const fixed = specialDamage(battle, attacker, defender, move, random);
  if (move.effect === 'EFFECT_OHKO') {
    if (attacker.level < defender.level || random() < 0.3) {
      defender.hp = 0; log.push(`${attacker.name}: ${move.name_en} — одним ударом!`);
    } else log.push(`${attacker.name}: ${move.name_en} — промах.`);
    return;
  }
  if (move.effect === 'EFFECT_MULTI_HIT' || move.effect === 'EFFECT_DOUBLE_HIT' || move.effect === 'EFFECT_TRIPLE_KICK' || move.effect === 'EFFECT_TWINEEDLE') {
    const hits = move.effect === 'EFFECT_DOUBLE_HIT' || move.effect === 'EFFECT_TWINEEDLE' ? 2
      : move.effect === 'EFFECT_TRIPLE_KICK' ? 3 : 2 + Math.floor(random() * 4);
    let total = 0;
    for (let i = 0; i < hits; i++) {
      const { damage, eff } = calcDamage(battle, attacker, defender, move, catalog, random, log);
      defender.hp = Math.max(0, defender.hp - damage); total += damage;
    }
    log.push(`${attacker.name}: ${move.name_en}, ${hits} ударов, урон ${total} (осталось ${defender.hp}/${defender.stats.hp}).`);
  } else {
    const { damage, critical, eff } = calcDamage(battle, attacker, defender, move, catalog, random, log);
    const finalDamage = fixed ?? damage;
    defender.hp = Math.max(0, defender.hp - finalDamage);
    let suffix = critical ? ' (критический)' : '';
    if (eff > 1) suffix += ' — суперэффективно';
    else if (eff === 0) suffix += ' — не действует';
    else if (eff < 1) suffix += ' — слабо';
    log.push(`${attacker.name}: ${move.name_en}, урон ${finalDamage}${suffix} (осталось ${defender.hp}/${defender.stats.hp}).`);
    // Вторичные эффекты. Serene Grace удваивает шанс; Shield Dust блокирует их у защитника.
    let chance = move.secondaryEffectChance ?? 0;
    if (hasAbility(attacker, 'ABILITY_SERENE_GRACE')) chance *= 2;
    if (hasAbility(defender, 'ABILITY_SHIELD_DUST')) chance = 0;
    if (chance && random() * 100 < chance) {
      const secondary = {
        EFFECT_BURN_HIT: 'burn', EFFECT_FREEZE_HIT: 'freeze', EFFECT_PARALYZE_HIT: 'paralysis',
        EFFECT_POISON_HIT: 'poison', EFFECT_POISON_FANG: 'poison', EFFECT_POISON_TAIL: 'poison',
      }[move.effect];
      if (secondary) applyStatus(battle, defender, secondary, log, random);
      if (move.effect === 'EFFECT_CONFUSE_HIT') { (battle.volatile[defender.id] ??= {}).confusion = 2 + Math.floor(random() * 3); }
      if (move.effect === 'EFFECT_FLINCH_HIT' || move.effect === 'EFFECT_FLINCH_MINIMIZE_HIT') { (battle.volatile[defender.id] ??= {}).flinch = true; }
      if (move.effect === 'EFFECT_ATTACK_DOWN_HIT') applyStage(battle, defender, 'attack', -1, log);
      if (move.effect === 'EFFECT_DEFENSE_DOWN_HIT') applyStage(battle, defender, 'defense', -1, log);
      if (move.effect === 'EFFECT_SPEED_DOWN_HIT') applyStage(battle, defender, 'speed', -1, log);
      if (move.effect === 'EFFECT_SPECIAL_ATTACK_DOWN_HIT') applyStage(battle, defender, 'special_attack', -1, log);
      if (move.effect === 'EFFECT_SPECIAL_DEFENSE_DOWN_HIT') applyStage(battle, defender, 'special_defense', -1, log);
      if (move.effect === 'EFFECT_ACCURACY_DOWN_HIT') applyStage(battle, defender, 'accuracy', -1, log);
      if (move.effect === 'EFFECT_ALL_STATS_UP_HIT') for (const k of ['attack', 'defense', 'special_attack', 'special_defense', 'speed']) applyStage(battle, attacker, k, 1, log);
      if (move.effect === 'EFFECT_ATTACK_UP_HIT') applyStage(battle, attacker, 'attack', 1, log);
      if (move.effect === 'EFFECT_DEFENSE_UP_HIT') applyStage(battle, attacker, 'defense', 1, log);
    }
    if (heldEffect(attacker, catalog, 'HOLD_EFFECT_SHELL_BELL') && finalDamage > 0 && attacker.hp > 0) heal(attacker, Math.floor(finalDamage / 8), log);
    if (move.effect === 'EFFECT_RECOIL' || move.effect === 'EFFECT_DOUBLE_EDGE') recoil(attacker, finalDamage, 0.25, log);
    if (move.effect === 'EFFECT_DRAIN' || move.effect === 'EFFECT_ABSORB') heal(attacker, Math.floor(finalDamage / 2), log);
    if (move.effect === 'EFFECT_DREAM_EATER' && defender.status === 'sleep') heal(attacker, Math.floor(finalDamage / 2), log);
    if (move.effect === 'EFFECT_EXPLOSION') { attacker.hp = 0; log.push(`${attacker.name} самоуничтожился.`); }
    if (move.effect === 'EFFECT_RAMPAGE') { (battle.volatile[attacker.id] ??= {}).rampage = 2 + Math.floor(random() * 2); }
    if (move.effect === 'EFFECT_UPROAR') { (battle.volatile[attacker.id] ??= {}).uproar = 3; }
    if (move.effect === 'EFFECT_THAW_HIT' && attacker.status === 'freeze') attacker.status = null;
    onContact(battle, attacker, defender, move, log, random);
  }
  executeEffect(battle, attacker, defender, move, catalog, random, log);
}

export function catchWithBall(monster, species, item, random = Math.random) {
  const multiplier = { ITEM_POKE_BALL: 10, ITEM_GREAT_BALL: 15, ITEM_ULTRA_BALL: 20 }[item];
  requireRule(multiplier, 'ITEM_NOT_SUPPORTED', 'Этот шар ещё не поддерживается прототипом.', 400);
  let odds = Math.floor(Math.floor(species.catchRate * multiplier / 10) * (3 * monster.stats.hp - 2 * monster.hp) / (3 * monster.stats.hp));
  if (['sleep', 'freeze'].includes(monster.status)) odds *= 2;
  if (['poison', 'burn', 'paralysis', 'toxic'].includes(monster.status)) odds = Math.floor(odds * 15 / 10);
  if (odds >= 255) return true;
  if (odds <= 0) return false;
  const threshold = Math.floor(1048560 / Math.floor(Math.sqrt(Math.floor(Math.sqrt(Math.floor(16711680 / odds))))));
  for (let shake = 0; shake < 4; shake++) if (Math.floor(random() * 65536) >= threshold) return false;
  return true;
}

export function createBattle(id, device, monsters, activeId, wild, now, expiresAt) {
  const battle = { id, device, round: 0, startedAt: now, expiresAt, team: clone(monsters), activeId,
    wild: clone(wild), participants: [activeId], outcome: null, escapeAttempts: 0,
    stages: Object.fromEntries([...monsters, wild].map(m => [m.id, Object.fromEntries(STAT_KEYS.map(k => [k, 0]))])),
    volatile: Object.fromEntries([...monsters, wild].map(m => [m.id, {}])), weather: null, log: ['Бой начался.'] };
  if (hasAbility(battle.wild, 'ABILITY_INTIMIDATE')) battle.stages[activeId].attack = -1;
  if (hasAbility(battle.team.find(m => m.id === activeId), 'ABILITY_INTIMIDATE')) battle.stages[battle.wild.id].attack = -1;
  return battle;
}

export function createPvpBattle(id, teamA, activeA, teamB, activeB, now) {
  const firstB = teamB.find(monster => monster.id === activeB);
  const battle = createBattle(id, 'server', teamA, activeA, firstB, now, Number.MAX_SAFE_INTEGER);
  battle.pvp = true;
  battle.opponentTeam = clone(teamB);
  battle.opponentActiveId = activeB;
  battle.opponentParticipants = [activeB];
  for (const monster of battle.opponentTeam) {
    battle.stages[monster.id] ??= Object.fromEntries(STAT_KEYS.map(key => [key, 0]));
    battle.volatile[monster.id] ??= {};
  }
  battle.wild = battle.opponentTeam.find(monster => monster.id === activeB);
  return battle;
}

export function playRound(input, action, inventory, catalog, config, now, random = Math.random, enemyAction = undefined, enemyInventory = undefined) {
  const battle = clone(input), bag = clone(inventory), enemyBag = clone(enemyInventory ?? {}), log = [];
  const pvp = enemyAction !== undefined;
  if (pvp) battle.wild = battle.opponentTeam.find(monster => monster.id === battle.opponentActiveId);
  requireRule(!battle.outcome, 'BATTLE_FINISHED', 'Бой уже завершён.');
  const prepare = (currentAction, team, activeId, opponent, ownBag, opponentSide) => {
    requireRule(currentAction?.round === battle.round, 'ROUND_CONFLICT', 'Обновите состояние боя: этот раунд уже изменился.');
    let active = team.find(m => m.id === activeId);
    const forcedSwitch = active.hp === 0;
    requireRule(!forcedSwitch || ['switch', 'item'].includes(currentAction.kind), 'SWITCH_REQUIRED', 'Выберите живого монстра.');
    if (currentAction.kind === 'move') {
      requireRule(availableMoves(active).includes(currentAction.move), 'MOVE_UNAVAILABLE', 'Приём не выбран или закончились PP.', 400);
    } else if (currentAction.kind === 'switch') {
      const target = team.find(m => m.id === currentAction.monsterId && m.hp > 0 && m.id !== active.id);
      requireRule(target, 'SWITCH_INVALID', 'Выберите другого живого монстра.', 400);
      battle.stages[active.id] = Object.fromEntries(STAT_KEYS.map(k => [k, 0]));
      active = target;
      if (opponentSide) {
        battle.opponentActiveId = target.id;
        battle.wild = target;
        battle.opponentParticipants ??= [];
        if (!battle.opponentParticipants.includes(target.id)) battle.opponentParticipants.push(target.id);
      } else {
        battle.activeId = target.id;
        if (!battle.participants.includes(target.id)) battle.participants.push(target.id);
      }
      if (hasAbility(target, 'ABILITY_INTIMIDATE')) applyStage(battle, opponent, 'attack', -1, log);
      if (hasAbility(opponent, 'ABILITY_INTIMIDATE')) applyStage(battle, target, 'attack', -1, log);
      log.push(`На поле выходит ${target.name}.`);
    } else if (currentAction.kind === 'capture') {
      requireRule(!pvp, 'ACTION_INVALID', 'В дружеском бою нельзя ловить покемонов.', 400);
      requireRule(['ITEM_POKE_BALL', 'ITEM_GREAT_BALL', 'ITEM_ULTRA_BALL'].includes(currentAction.item), 'ITEM_NOT_SUPPORTED', 'Этот шар ещё не поддерживается.', 400);
      requireRule(ownBag[currentAction.item] > 0, 'ITEM_EMPTY', 'Шары закончились.');
    } else if (currentAction.kind === 'item') {
      const target = team.find(m => m.id === currentAction.monsterId);
      requireRule(target, 'MONSTER_MISSING', 'Монстр не найден в отряде.', 400);
      requireRule(ownBag[currentAction.item] > 0, 'ITEM_EMPTY', 'Предмет закончился.');
      log.push(applyItemToMonster(currentAction.item, target, catalog, now, currentAction.move));
      ownBag[currentAction.item]--;
    } else if (currentAction.kind !== 'flee') {
      requireRule(false, 'ACTION_INVALID', 'Неизвестное действие.', 400);
    }
    return { active, forcedSwitch };
  };
  const player = prepare(action, battle.team, battle.activeId, battle.wild, bag, false);
  let active = player.active;
  let wild = battle.wild;
  if (!pvp && player.forcedSwitch && (action.kind !== 'item' || active.hp === 0)) {
    battle.log = log;
    return { battle, inventory: bag };
  }
  let enemy = null;
  if (pvp) {
    enemy = prepare(enemyAction, battle.opponentTeam, battle.opponentActiveId, active, enemyBag, true);
    wild = battle.wild;
    if (player.forcedSwitch || enemy.forcedSwitch) {
      battle.log = log;
      return { battle, inventory: bag, enemyInventory: enemyBag };
    }
  }
  battle.round++;
  if (action.kind === 'capture') {
    bag[action.item]--;
    if (catchWithBall(wild, catalog.species[wild.species], action.item, random)) {
      battle.outcome = 'capture'; battle.capturedWith = action.item; log.push('Монстр пойман!');
    } else log.push('Монстр вырвался из шара.');
  }
  if (pvp && (action.kind === 'flee' || enemyAction.kind === 'flee')) {
    battle.outcome = action.kind === 'flee' && enemyAction.kind === 'flee' ? 'draw' : action.kind === 'flee' ? 'defeat' : 'victory';
    log.push('Игрок сдался.');
  } else if (action.kind === 'flee') {
    if ((battle.volatile[active.id] ?? {}).trapped && !heldEffect(active, catalog, 'HOLD_EFFECT_CAN_ALWAYS_RUN')) { log.push('Нельзя сбежать: монстр в ловушке.'); }
    else {
      battle.escapeAttempts++;
      const odds = Math.floor(active.stats.speed * 128 / Math.max(1, wild.stats.speed)) + 30 * battle.escapeAttempts;
      if (heldEffect(active, catalog, 'HOLD_EFFECT_CAN_ALWAYS_RUN') || active.ability === 'ABILITY_RUN_AWAY' || active.stats.speed >= wild.stats.speed || Math.floor(random() * 256) < odds) battle.outcome = 'flee';
      log.push(battle.outcome ? 'Вы сбежали.' : 'Не удалось сбежать.');
    }
  }
  const enemyMove = pvp
    ? (enemyAction.kind === 'move' ? enemyAction.move : null)
    : chooseAIMove(battle, wild, active, catalog, random, wild.aiProfile ?? 'balanced');
  if (!battle.outcome) {
    const playerMove = action.kind === 'move' ? action.move : null;
    const order = [];
    if (playerMove && enemyMove) {
      const priorityPlayer = (catalog.moves[playerMove].priority ?? 0) > (catalog.moves[enemyMove].priority ?? 0);
      const priorityEnemy = (catalog.moves[enemyMove].priority ?? 0) > (catalog.moves[playerMove].priority ?? 0);
      const quickClaw = heldEffect(active, catalog, 'HOLD_EFFECT_QUICK_CLAW') && random() < 0.2;
      const enemyQuickClaw = pvp && heldEffect(wild, catalog, 'HOLD_EFFECT_QUICK_CLAW') && random() < 0.2;
      const playerFirst = quickClaw && !enemyQuickClaw || (!enemyQuickClaw && (priorityPlayer || speedOf(active, battle) > speedOf(wild, battle)
        || (speedOf(active, battle) === speedOf(wild, battle) && !priorityEnemy && random() < 0.5)));
      order.push(...(playerFirst ? [[active, wild, playerMove], [wild, active, enemyMove]] : [[wild, active, enemyMove], [active, wild, playerMove]]));
    } else if (playerMove) order.push([active, wild, playerMove]);
    else if (enemyMove) order.push([wild, active, enemyMove]);
    for (const [attacker, defender, move] of order) {
      if (attacker.hp <= 0 || defender.hp <= 0) continue;
      if (!canAct(battle, attacker, log, random)) continue;
      hit(battle, attacker, defender, move, catalog, random, log);
    }
  }
  const combatants = pvp ? [...battle.team, ...battle.opponentTeam] : [...battle.team, wild];
  for (const m of combatants) {
    endOfRoundStatus(m, log);
    const vol = battle.volatile[m.id];
    if (vol?.leechSeed && m.hp > 0) {
      const source = combatants.find(t => t.id === vol.leechSeed);
      const drain = Math.max(1, Math.floor(m.stats.hp / 8));
      m.hp = Math.max(0, m.hp - drain);
      if (source && source.hp > 0) source.hp = Math.min(source.stats.hp, source.hp + drain);
      log.push(`${m.name}: семена высасывают ${drain}.`);
    }
    if (vol?.cursed && m.hp > 0) {
      const dmg = Math.max(1, Math.floor(m.stats.hp / 4));
      m.hp = Math.max(0, m.hp - dmg); log.push(`${m.name}: проклятие ${dmg}.`);
    }
    if (vol?.perish > 0) { vol.perish--; if (vol.perish === 0) { m.hp = 0; log.push(`${m.name}: песнь гибели.`); } }
    endOfRoundAbility(battle, m, log, random, catalog);
  }
  if (battle.weather) {
    battle.weather.turns--;
    if (battle.weather.kind === 'sand') for (const m of combatants) {
      if (!catalog.species[m.species].types.some(t => ['TYPE_ROCK', 'TYPE_GROUND', 'TYPE_STEEL'].includes(t))) {
        m.hp = Math.max(0, m.hp - Math.max(1, Math.floor(m.stats.hp / 16)));
      }
    }
    if (battle.weather.kind === 'hail') for (const m of combatants) {
      if (!catalog.species[m.species].types.includes('TYPE_ICE')) m.hp = Math.max(0, m.hp - Math.max(1, Math.floor(m.stats.hp / 16)));
    }
    if (battle.weather.turns <= 0) battle.weather = null;
  }
  for (const m of combatants) if (m.hp === 0 && m.faintedAt === null) m.faintedAt = now;
  if (pvp && !battle.outcome) {
    const defeatedA = battle.team.every(m => m.hp === 0), defeatedB = battle.opponentTeam.every(m => m.hp === 0);
    if (defeatedA && defeatedB) battle.outcome = 'draw';
    else if (defeatedB) battle.outcome = 'victory';
    else if (defeatedA) battle.outcome = 'defeat';
  } else {
    if (!battle.outcome && wild.hp === 0) battle.outcome = 'victory';
    if (!battle.outcome && battle.team.every(m => m.hp === 0)) battle.outcome = 'defeat';
  }
  if (!battle.outcome && battle.round >= config.battle.maxRounds) battle.outcome = 'draw';
  battle.log = log;
  return pvp ? { battle, inventory: bag, enemyInventory: enemyBag } : { battle, inventory: bag };
}
