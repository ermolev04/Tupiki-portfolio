import { availableMoves } from './battle.mjs';

export const aiProfiles = {
  balanced: { damage: 1, ko: 1.5, status: 1, stages: 1, heal: 1, risk: 1, accuracy: 1 },
  aggressor: { damage: 1.4, ko: 2, status: 0.6, stages: 0.8, heal: 0.6, risk: 1.2, accuracy: 1 },
  controller: { damage: 0.8, ko: 1.2, status: 1.8, stages: 1.3, heal: 0.8, risk: 0.8, accuracy: 1.1 },
  tank: { damage: 0.75, ko: 1, status: 1, stages: 1.2, heal: 2, risk: 0.5, accuracy: 1 },
  gambler: { damage: 1.3, ko: 1.4, status: 1, stages: 1, heal: 0.7, risk: 2, accuracy: 0.65 },
  support: { damage: 0.85, ko: 1.2, status: 1.3, stages: 1.5, heal: 1.3, risk: 0.8, accuracy: 1 },
};
const statusEffects = { EFFECT_POISON: ['poison', 35], EFFECT_TOXIC: ['toxic', 45], EFFECT_PARALYZE: ['paralysis', 45], EFFECT_BURN: ['burn', 40], EFFECT_SLEEP: ['sleep', 55], EFFECT_WILL_O_WISP: ['burn', 40], EFFECT_YAWN: ['sleep', 55] };
const stageEffects = {
  EFFECT_ATTACK_UP: ['attack', 1], EFFECT_DEFENSE_UP: ['defense', 1], EFFECT_SPEED_UP: ['speed', 1], EFFECT_SPECIAL_ATTACK_UP: ['special_attack', 1], EFFECT_SPECIAL_DEFENSE_UP: ['special_defense', 1],
  EFFECT_ATTACK_DOWN: ['attack', -1], EFFECT_DEFENSE_DOWN: ['defense', -1], EFFECT_SPEED_DOWN: ['speed', -1], EFFECT_SPECIAL_ATTACK_DOWN: ['special_attack', -1], EFFECT_SPECIAL_DEFENSE_DOWN: ['special_defense', -1],
};
function stageMultiplier(stage) { return stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage); }
export function expectedDamage(attacker, defender, move, battle, catalog) {
  const physical = ['TYPE_NORMAL', 'TYPE_FIGHTING', 'TYPE_FLYING', 'TYPE_POISON', 'TYPE_GROUND', 'TYPE_ROCK', 'TYPE_BUG', 'TYPE_GHOST', 'TYPE_STEEL'].includes(move.type);
  const attackStat = physical ? 'attack' : 'special_attack', defenseStat = physical ? 'defense' : 'special_defense';
  const attack = attacker.stats[attackStat] * stageMultiplier(battle.stages[attacker.id][attackStat]);
  const defense = Math.max(1, defender.stats[defenseStat] * stageMultiplier(battle.stages[defender.id][defenseStat]));
  const effectiveness = catalog.species[defender.species].types.reduce((total, type) => total * (catalog.effectiveness[move.type]?.[type] ?? 1), 1);
  if (!effectiveness) return 0;
  const stab = catalog.species[attacker.species].types.includes(move.type) ? 1.5 : 1;
  return Math.max(1, Math.floor((Math.floor(2 * attacker.level / 5) + 2) * move.power * attack / defense / 50) + 2) * stab * effectiveness;
}
export function chooseAIMove(battle, attacker, defender, catalog, random = Math.random, profileName = 'balanced') {
  const profile = aiProfiles[profileName] ?? aiProfiles.balanced;
  const available = availableMoves(attacker);
  const allowed = Array.isArray(attacker.aiMovePool) && attacker.aiMovePool.length ? available.filter(move => attacker.aiMovePool.includes(move)) : available;
  let best = null;
  for (const id of allowed) {
    const move = catalog.moves[id];
    const accuracy = move.accuracy > 0 ? move.accuracy / 100 : 1;
    let damage = move.power > 0 ? expectedDamage(attacker, defender, move, battle, catalog) : 0;
    let score = damage * profile.damage * accuracy;
    if (damage >= defender.hp && damage > 0) score += 1000 + damage * profile.ko;
    if (move.power > 0 && damage === 0) score = 0;
    if (statusEffects[move.effect]) {
      const [status, value] = statusEffects[move.effect];
      score += defender.status ? 0 : value * profile.status * accuracy;
    }
    if (stageEffects[move.effect]) {
      const [stat, delta] = stageEffects[move.effect], stage = battle.stages[attacker.id][stat] ?? 0;
      if ((delta > 0 && stage < 6) || (delta < 0 && stage > -6)) score += 30 * profile.stages * accuracy;
    }
    if (move.effect === 'EFFECT_RESTORE_HP') score += (attacker.stats.hp - attacker.hp) * profile.heal * accuracy;
    if (['EFFECT_RECOIL', 'EFFECT_DOUBLE_EDGE'].includes(move.effect)) score -= damage / 4 * profile.risk;
    if (move.effect === 'EFFECT_EXPLOSION') score -= attacker.stats.hp * profile.risk * 0.8;
    if (move.effect === 'EFFECT_RECOVER' || move.effect === 'EFFECT_SOFTBOILED') score += (attacker.stats.hp - attacker.hp) * profile.heal * accuracy;
    score *= 0.95 + random() * 0.1;
    if (!best || score > best.score) best = { id, score };
  }
  return best?.id ?? attacker.freeMove;
}
