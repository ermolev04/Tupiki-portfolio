import { requireRule } from './rules.mjs';

const hpItems = {
  ITEM_POTION: 20, ITEM_SUPER_POTION: 50, ITEM_HYPER_POTION: 200,
  ITEM_FRESH_WATER: 30, ITEM_SODA_POP: 60, ITEM_LEMONADE: 70, ITEM_MOOMOO_MILK: 100,
  ITEM_BERRY_JUICE: 20, ITEM_ORAN_BERRY: 10, ITEM_SITRUS_BERRY: 30,
};
const statusItems = {
  ITEM_ANTIDOTE: ['poison', 'toxic'], ITEM_PECHA_BERRY: ['poison', 'toxic'],
  ITEM_PARLYZ_HEAL: ['paralysis'], ITEM_CHERI_BERRY: ['paralysis'],
  ITEM_AWAKENING: ['sleep'], ITEM_CHESTO_BERRY: ['sleep'],
  ITEM_BURN_HEAL: ['burn'], ITEM_RAWST_BERRY: ['burn'],
  ITEM_ICE_HEAL: ['freeze'], ITEM_ASPEAR_BERRY: ['freeze'],
};
const allStatusItems = ['ITEM_FULL_HEAL', 'ITEM_LAVA_COOKIE'];
const singlePpItems = { ITEM_ETHER: 10, ITEM_MAX_ETHER: 255, ITEM_LEPPA_BERRY: 10 };
const allPpItems = { ITEM_ELIXIR: 10, ITEM_MAX_ELIXIR: 255 };
const fullHpItems = ['ITEM_MAX_POTION'];

export function hasItemEffect(item) {
  return item in hpItems || item in statusItems || item in singlePpItems || item in allPpItems
    || allStatusItems.includes(item) || fullHpItems.includes(item) || ['ITEM_FULL_RESTORE', 'ITEM_REVIVE', 'ITEM_MAX_REVIVE'].includes(item);
}

export function applyItemToMonster(item, monster, catalog, now, move = null) {
  requireRule(hasItemEffect(item), 'ITEM_NOT_SUPPORTED', 'Этот предмет нельзя применить к покемону.', 400);
  if (item === 'ITEM_REVIVE' || item === 'ITEM_MAX_REVIVE') {
    requireRule(monster.hp === 0, 'ITEM_NO_EFFECT', 'Этот покемон не нуждается в воскрешении.', 400);
    monster.hp = item === 'ITEM_REVIVE' ? Math.max(1, Math.floor(monster.stats.hp / 2)) : monster.stats.hp;
    monster.faintedAt = null; monster.recoveryAt = now; monster.hpCarry = 0;
    return `${monster.name}: воскрешение, HP ${monster.hp}/${monster.stats.hp}.`;
  }
  requireRule(monster.hp > 0, 'ITEM_FAINTED', 'Сначала используйте предмет воскрешения.', 400);
  if (item === 'ITEM_FULL_RESTORE') {
    requireRule(monster.hp < monster.stats.hp || monster.status, 'ITEM_NO_EFFECT', 'Предмет не даст эффекта.', 400);
    monster.hp = monster.stats.hp; monster.status = null; monster.statusCounter = 0;
    return `${monster.name}: HP и состояние полностью восстановлены.`;
  }
  if (item in hpItems || fullHpItems.includes(item)) {
    requireRule(monster.hp < monster.stats.hp, 'ITEM_NO_EFFECT', 'HP уже полные.', 400);
    monster.hp = Math.min(monster.stats.hp, monster.hp + (fullHpItems.includes(item) ? monster.stats.hp : hpItems[item]));
    return `${monster.name}: HP ${monster.hp}/${monster.stats.hp}.`;
  }
  if (item in statusItems || allStatusItems.includes(item)) {
    requireRule(monster.status && (!(item in statusItems) || statusItems[item].includes(monster.status)),
      'ITEM_NO_EFFECT', 'Этот предмет не снимает текущее состояние.', 400);
    const old = monster.status; monster.status = null; monster.statusCounter = 0;
    return `${monster.name}: состояние ${old} снято.`;
  }
  if (item in singlePpItems) {
    requireRule(monster.learned.includes(move), 'ITEM_MOVE_REQUIRED', 'Выберите изученный приём.', 400);
    const max = catalog.moves[move].pp;
    requireRule(monster.pp[move] < max, 'ITEM_NO_EFFECT', 'PP этого приёма уже полные.', 400);
    monster.pp[move] = Math.min(max, monster.pp[move] + singlePpItems[item]);
    return `${monster.name}: PP ${move} восстановлены до ${monster.pp[move]}/${max}.`;
  }
  if (item in allPpItems) {
    const targets = monster.learned.filter(id => monster.pp[id] < catalog.moves[id].pp);
    requireRule(targets.length, 'ITEM_NO_EFFECT', 'PP всех приёмов уже полные.', 400);
    for (const id of targets) monster.pp[id] = Math.min(catalog.moves[id].pp, monster.pp[id] + allPpItems[item]);
    return `${monster.name}: PP всех приёмов восстановлены.`;
  }
  throw new Error('Unreachable item effect');
}
