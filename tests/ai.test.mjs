import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../apps/server/catalog.mjs';
import { createMonster } from '../packages/core/rules.mjs';
import { createBattle } from '../packages/core/battle.mjs';
import { chooseAIMove } from '../packages/core/ai.mjs';

function setup(ids, defenderHp = 100) {
  const me = createMonster(catalog, 'SPECIES_BULBASAUR', 30, 'me', 0, () => 0.5);
  const wild = createMonster(catalog, 'SPECIES_SQUIRTLE', 30, 'wild', 0, () => 0.5);
  const battle = createBattle('battle', 'device', [me], me.id, wild, 0, 100000);
  battle.team[0].hp = defenderHp;
  battle.wild.activeMoves = ids;
  for (const id of ids) battle.wild.pp[id] = catalog.moves[id].pp;
  return { battle, me: battle.wild, defender: battle.team[0] };
}

test('AI chooses a finishing move when it can KO', () => {
  const { battle, me, defender } = setup(['MOVE_TACKLE', 'MOVE_GROWL'], 1);
  assert.equal(chooseAIMove(battle, me, defender, catalog, () => 0.5, 'aggressor'), 'MOVE_TACKLE');
});
test('AI does not repeat a status already affecting the target', () => {
  const { battle, me, defender } = setup(['MOVE_TOXIC', 'MOVE_TACKLE']);
  defender.status = 'poison';
  assert.equal(chooseAIMove(battle, me, defender, catalog, () => 0.5, 'controller'), 'MOVE_TACKLE');
});
test('AI does not heal at full HP but tank heals at low HP', () => {
  const full = setup(['MOVE_RECOVER', 'MOVE_TACKLE']);
  assert.equal(chooseAIMove(full.battle, full.me, full.defender, catalog, () => 0.5, 'tank'), 'MOVE_TACKLE');
  const low = setup(['MOVE_RECOVER', 'MOVE_TACKLE']);
  low.me.hp = Math.floor(low.me.stats.hp / 4);
  assert.equal(chooseAIMove(low.battle, low.me, low.defender, catalog, () => 0.5, 'tank'), 'MOVE_RECOVER');
});
test('AI respects configured move pool and does not raise a capped stage', () => {
  const { battle, me, defender } = setup(['MOVE_SWORDS_DANCE', 'MOVE_TACKLE', 'MOVE_GROWL']);
  me.aiMovePool = ['MOVE_GROWL'];
  assert.equal(chooseAIMove(battle, me, defender, catalog, () => 0.5), 'MOVE_GROWL');
  const capped = setup(['MOVE_SWORDS_DANCE', 'MOVE_TACKLE']);
  battle.stages[capped.me.id].attack = 6;
  assert.equal(chooseAIMove(capped.battle, capped.me, capped.defender, catalog, () => 0.5, 'support'), 'MOVE_TACKLE');
});
