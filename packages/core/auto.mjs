import { clone, requireRule } from './rules.mjs';
import { playRound } from './battle.mjs';
import { chooseAIMove } from './ai.mjs';

export function simulateAutoBattle(input, inventory, catalog, config, random = Math.random) {
  requireRule(!input.dungeon, 'AUTO_DUNGEON', 'В данжах автобой недоступен.', 400);
  let battle = clone(input), bag = clone(inventory);
  while (!battle.outcome && battle.round < config.battle.maxRounds) {
    const active = battle.team.find(monster => monster.id === battle.activeId);
    let action;
    if (active.hp === 0) {
      const replacement = battle.team.find(monster => monster.hp > 0);
      if (!replacement) { battle.outcome = 'defeat'; break; }
      action = { kind: 'switch', monsterId: replacement.id };
    } else {
      const move = chooseAIMove(battle, active, battle.wild, catalog, random, 'balanced');
      action = { kind: 'move', move };
    }
    const played = playRound(battle, { ...action, round: battle.round }, bag, catalog, config, Date.now(), random);
    battle = played.battle; bag = played.inventory;
  }
  requireRule(['victory', 'defeat', 'draw'].includes(battle.outcome), 'AUTO_INCOMPLETE', 'Автобой не завершён.', 409);
  return { battle, inventory: bag };
}
