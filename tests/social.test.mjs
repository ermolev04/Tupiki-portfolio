import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { catalog, config as defaultConfig } from '../apps/server/catalog.mjs';
import { createMonster, evolveMonster } from '../packages/core/rules.mjs';
import { createPvpBattle, playRound } from '../packages/core/battle.mjs';

async function setup(t, fullHealAfterBattle = false) {
  let now = Date.parse('2026-11-10T08:00:00Z');
  const store = new Store(), game = new Game(store, { clock: () => now, random: () => 0,
    config: { ...defaultConfig, recovery: { ...defaultConfig.recovery, fullHealAfterBattle } } });
  t.after(() => store.close());
  const players = [];
  for (const [index, name] of ['A', 'B', 'C'].entries()) {
    const account = await game.register({ email: `${name.toLowerCase()}@example.test`, password: 'not-a-real-password-123', name,
      deviceKey: String.fromCharCode(97 + index).repeat(64) });
    const command = (kind, payload = {}) => game.command(account.token, { kind, payload, requestId: randomUUID() });
    command('starter.choose', { species: index === 1 ? 'SPECIES_SQUIRTLE' : 'SPECIES_BULBASAUR' });
    players.push({ account, command, id: Number(account.id) });
  }
  const befriend = (a, b) => {
    players[a].command('friend.request', { id: players[b].id });
    players[b].command('friend.accept', { id: players[a].id });
  };
  const add = (index, species, level = 5) => {
    const player = store.player(players[index].id), state = JSON.parse(player.state);
    const monster = createMonster(catalog, species, level, randomUUID(), now, () => 0);
    monster.captureId = state.nextCaptureId++;
    monster.caughtAt = now; monster.caughtWith = 'ITEM_POKE_BALL';
    state.monsters.push(monster); state.team.push(monster.id);
    store.save(player.id, state, player.state, 'test.add', now);
    return monster;
  };
  return { store, game, players, befriend, add, advance: ms => now += ms, now: () => now };
}

test('location sharing is independent for each friend and expires after five minutes', async t => {
  const f = await setup(t);
  f.befriend(0, 1); f.befriend(0, 2);
  f.players[0].command('friend.share', { id: f.players[1].id, enabled: true });
  f.players[0].command('friend.share', { id: f.players[2].id, enabled: true });
  f.players[0].command('location.update', { position: { lat: 60, lon: 30 } });
  assert.equal(f.game.state(f.players[1].account.token).social.friends[0].canSee, true);
  f.players[0].command('friend.share', { id: f.players[1].id, enabled: false });
  const forB = f.game.state(f.players[1].account.token).social.friends[0];
  const forC = f.game.state(f.players[2].account.token).social.friends[0];
  assert.equal(forB.canSee, false); assert.equal(forB.lat, null);
  assert.equal(forC.canSee, true); assert.equal(forC.lat, 60);
  f.advance(300001);
  assert.equal(f.game.state(f.players[2].account.token).social.friends[0].canSee, false);
});

test('PvP resolves simultaneous rounds, replaces KO and finishes only with the whole team', async t => {
  const f = await setup(t); f.befriend(0, 1);
  f.add(0, 'SPECIES_BULBASAUR', 100); f.add(1, 'SPECIES_SQUIRTLE', 5);
  const a = f.players[0].command, b = f.players[1].command;
  a('pvp.create', { id: f.players[1].id });
  assert.equal(b('pvp.accept', {}).state.social.pvpBattle.status, 'active');
  const battleId = f.game.state(f.players[0].account.token).social.pvpBattle.id;
  const row = f.store.db.prepare('SELECT state FROM pvp_battles WHERE id=?').get(battleId);
  const pvp = JSON.parse(row.state);
  pvp.battle.opponentTeam.forEach(monster => { monster.hp = 1; });
  pvp.battle.team.forEach(monster => { monster.activeMoves = ['MOVE_VINE_WHIP']; monster.freeMove = 'MOVE_VINE_WHIP'; });
  pvp.battle.opponentTeam.forEach(monster => { monster.activeMoves = ['MOVE_GROWL']; monster.freeMove = 'MOVE_GROWL'; });
  f.store.db.prepare('UPDATE pvp_battles SET state=? WHERE id=?').run(JSON.stringify(pvp), battleId);
  let viewA = f.game.state(f.players[0].account.token).social.pvpBattle;
  let viewB = f.game.state(f.players[1].account.token).social.pvpBattle;
  assert.equal(viewA.battle.team.length, 2); assert.equal(viewB.battle.team.length, 2);
  assert.notEqual(viewA.battle.activeId, viewB.battle.activeId);
  a('pvp.action', { battleId, round: 0, kind: 'move', move: 'MOVE_VINE_WHIP' });
  viewA = f.game.state(f.players[0].account.token).social.pvpBattle;
  viewB = f.game.state(f.players[1].account.token).social.pvpBattle;
  assert.equal(viewA.waitingForOpponent, true); assert.equal(viewB.waitingForOpponent, false);
  assert.equal('pendingActions' in viewB, false);
  b('pvp.action', { battleId, round: 0, kind: 'move', move: 'MOVE_GROWL' });
  assert.equal(f.game.state(f.players[0].account.token).social.pvpBattle.battle.round, 1);
  assert.equal(f.game.state(f.players[0].account.token).social.pvpBattle.battle.wild.hp, 0);
  assert.equal(f.game.state(f.players[0].account.token).social.pvpResult, null);
  viewB = f.game.state(f.players[1].account.token).social.pvpBattle;
  b('pvp.action', { battleId, round: 1, kind: 'switch', monsterId: viewB.battle.team.find(monster => monster.hp > 0).id });
  a('pvp.action', { battleId, round: 1, kind: 'move', move: 'MOVE_VINE_WHIP' });
  viewB = f.game.state(f.players[1].account.token).social.pvpBattle;
  assert.equal(viewB.battle.round, 1); assert.equal(viewB.battle.wild.hp > 0, true);
  b('pvp.action', { battleId, round: 1, kind: 'move', move: 'MOVE_GROWL' });
  a('pvp.action', { battleId, round: 1, kind: 'move', move: 'MOVE_VINE_WHIP' });
  const finalA = f.game.state(f.players[0].account.token), finalB = f.game.state(f.players[1].account.token);
  assert.equal(finalA.social.pvpResult.outcome, 'victory'); assert.equal(finalB.social.pvpResult.outcome, 'defeat');
  assert.equal(finalA.pvpBattleId, null); assert.equal(finalB.pvpBattleId, null);
  assert.equal(finalA.social.pvpBattle, null); assert.equal(finalB.social.pvpBattle, null);
});

test('surrender by player B settles both players and blocks no later commands', async t => {
  const f = await setup(t); f.befriend(0, 1);
  const a = f.players[0].command, b = f.players[1].command;
  a('pvp.create', { id: f.players[1].id }); b('pvp.accept', {});
  b('pvp.action', { round: 0, kind: 'flee' });
  assert.equal(f.game.state(f.players[0].account.token).social.pvpResult.outcome, 'victory');
  assert.equal(f.game.state(f.players[1].account.token).social.pvpResult.outcome, 'defeat');
  assert.equal(f.game.state(f.players[0].account.token).pvpBattleId, null);
  assert.doesNotThrow(() => a('team.set', { ids: f.game.state(f.players[0].account.token).team }));
});

test('PvP spends each player inventory independently', () => {
  const a = createMonster(catalog, 'SPECIES_BULBASAUR', 5, 'a', 0, () => 0);
  const b = createMonster(catalog, 'SPECIES_SQUIRTLE', 5, 'b', 0, () => 0);
  a.activeMoves = ['MOVE_GROWL']; a.freeMove = 'MOVE_GROWL';
  b.activeMoves = ['MOVE_GROWL']; b.freeMove = 'MOVE_GROWL';
  a.hp -= 5; b.hp -= 5;
  const battle = createPvpBattle('pvp', [a], a.id, [b], b.id, 0);
  const result = playRound(battle, { round: 0, kind: 'item', item: 'ITEM_POTION', monsterId: a.id }, { ITEM_POTION: 1 },
    catalog, defaultConfig, 0, () => 0, { round: 0, kind: 'item', item: 'ITEM_POTION', monsterId: b.id }, { ITEM_POTION: 2 });
  assert.equal(result.inventory.ITEM_POTION, 0); assert.equal(result.enemyInventory.ITEM_POTION, 1);
  assert.equal(result.battle.team[0].hp, a.stats.hp); assert.equal(result.battle.opponentTeam[0].hp, b.stats.hp);
});

test('trade atomically swaps both monsters, preserves stats and evolves Kadabra', async t => {
  const f = await setup(t); f.befriend(0, 1);
  const kadabra = f.add(0, 'SPECIES_KADABRA', 30), squirtle = f.add(1, 'SPECIES_SQUIRTLE', 12);
  kadabra.heldItem = 'ITEM_QUICK_CLAW';
  const row = f.store.player(f.players[0].id), state = JSON.parse(row.state);
  state.monsters.find(monster => monster.id === kadabra.id).heldItem = 'ITEM_QUICK_CLAW';
  f.store.save(row.id, state, row.state, 'test.held', f.now());
  const offered = f.players[0].command('trade.offer', { friendId: f.players[1].id, monsterId: kadabra.id, requestedMonsterId: squirtle.id });
  const accepted = f.players[1].command('trade.accept', { id: offered.event.id });
  const stateA = f.game.state(f.players[0].account.token), stateB = f.game.state(f.players[1].account.token);
  assert.equal(accepted.event.evolution, 'SPECIES_ALAKAZAM');
  assert.equal(stateA.monsters.some(monster => monster.id === squirtle.id && monster.species === 'SPECIES_SQUIRTLE'), true);
  assert.equal(stateB.monsters.some(monster => monster.id === kadabra.id && monster.species === 'SPECIES_ALAKAZAM'), true);
  const evolved = stateB.monsters.find(monster => monster.id === kadabra.id);
  assert.deepEqual(evolved.iv, kadabra.iv); assert.equal(evolved.heldItem, 'ITEM_QUICK_CLAW');
  assert.equal(evolved.caughtWith, 'TRADE'); assert.equal(evolved.originalTrainerId, f.players[0].id);
  assert.equal(evolved.tradeHistory[0].previousCaptureId, kadabra.captureId);
  assert.equal(stateA.monsters.some(monster => monster.id === kadabra.id), false);
  assert.equal(stateB.monsters.some(monster => monster.id === squirtle.id), false);
});

test('trade-item evolution requires the held item and Everstone prevents it', () => {
  const poliwhirl = createMonster(catalog, 'SPECIES_POLIWHIRL', 30, 'p', 0, () => 0);
  assert.equal(evolveMonster(poliwhirl, catalog, 0, true), false);
  poliwhirl.heldItem = 'ITEM_KINGS_ROCK';
  assert.equal(evolveMonster(poliwhirl, catalog, 0, true), true);
  assert.equal(poliwhirl.species, 'SPECIES_POLITOED');
  const kadabra = createMonster(catalog, 'SPECIES_KADABRA', 30, 'k', 0, () => 0);
  kadabra.heldItem = 'ITEM_EVERSTONE';
  assert.equal(evolveMonster(kadabra, catalog, 0, true), false);
});
