import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { iconOf } from './battle/icons.js';
import { hasItemEffect } from '../../packages/core/items.mjs';

const singlePp = new Set(['ITEM_ETHER', 'ITEM_MAX_ETHER', 'ITEM_LEPPA_BERRY']);
export default function ItemScreen({ item = null, inventory, catalog, monsters, initialMonsterId = null, mode = 'use', busy, onUse, onUnhold, onBack }) {
  const [itemId, setItemId] = useState(item), [monsterId, setMonsterId] = useState(initialMonsterId);
  const [move, setMove] = useState(null), [message, setMessage] = useState('');
  const selected = monsters.find(monster => monster.id === monsterId), meta = catalog?.items?.[itemId];
  const usableItems = Object.keys(inventory ?? {}).filter(id => inventory[id] > 0 && (mode === 'hold'
    ? catalog?.items?.[id]?.holdEffect && catalog.items[id].holdEffect !== 'HOLD_EFFECT_NONE'
    : hasItemEffect(id) || id === 'PROJECT_LINK_STONE' || catalog?.items?.[id]?.fieldUseFunc === 'FieldUseFunc_EvoItem'));
  return h(ScrollView, { style: s.screen, contentContainerStyle: s.content },
    h(Text, { style: s.title }, meta?.english ?? (itemId ? itemId.replace('ITEM_', '').replace('PROJECT_', '') : mode === 'hold' ? 'Удерживаемые предметы' : 'Выбор предмета')),
    itemId ? h(Text, { style: s.count }, `В наличии: ${inventory[itemId] ?? 0}`) : null,
    !itemId ? usableItems.map(id => h(Pressable, { key: id, style: s.itemChoice, onPress: () => { setItemId(id); setMove(null); } },
      h(Text, { style: s.monsterText }, `${catalog?.items?.[id]?.english ?? id} · ×${inventory[id]}`))) : null,
    itemId ? h(Text, { style: s.hint }, initialMonsterId ? `Для: ${selected?.name ?? 'покемон'}` : 'Выберите покемона') : null,
    itemId && !initialMonsterId ? monsters.map(monster => h(Pressable, { key: monster.id, style: [s.monster, monsterId === monster.id && s.selected], onPress: () => { setMonsterId(monster.id); setMove(null); } },
      h(Image, { source: iconOf(monster.species), style: s.icon }),
      h(Text, { style: s.monsterText }, `${monster.name} · ур. ${monster.level}\nHP ${monster.hp}/${monster.stats.hp}${monster.status ? ` · ${monster.status}` : ''}`))) : null,
    selected && singlePp.has(itemId) && mode === 'use' ? h(View, null, h(Text, { style: s.hint }, 'Выберите приём'),
      ...selected.learned.map(id => h(Pressable, { key: id, style: [s.move, move === id && s.selected], onPress: () => setMove(id) },
        h(Text, { style: s.moveText }, `${catalog?.moves?.[id]?.name_en ?? id} · PP ${selected.pp[id]}/${catalog?.moves?.[id]?.pp ?? '?'}`)))) : null,
    itemId ? h(Pressable, { style: [s.use, (busy || !selected || (singlePp.has(itemId) && !move && mode === 'use')) && s.disabled],
      disabled: busy || !selected || (singlePp.has(itemId) && !move && mode === 'use'), onPress: async () => {
        try { const result = await onUse({ item: itemId, monsterId, move }); setMessage(result.event.message ?? (mode === 'hold' ? 'Предмет назначен.' : 'Предмет применён.')); }
        catch (error) { setMessage(error.message); }
      } }, h(Text, { style: s.useText }, mode === 'hold' ? 'Дать удерживать' : 'Применить')) : null,
    mode === 'hold' && selected?.heldItem ? h(Pressable, { style: s.unhold, disabled: busy, onPress: async () => {
      try { await onUnhold({ monsterId: selected.id }); setMessage('Предмет снят и возвращён в сумку.'); } catch (error) { setMessage(error.message); }
    } }, h(Text, { style: s.backText }, `Снять ${catalog?.items?.[selected.heldItem]?.english ?? selected.heldItem}`)) : null,
    message ? h(Text, { style: s.message }, message) : null,
    h(Pressable, { style: s.back, onPress: onBack }, h(Text, { style: s.backText }, 'Назад')));
}
const h = React.createElement;
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' }, content: { padding: 20, gap: 10 },
  title: { color: '#eef4ed', fontSize: 28, fontWeight: '700' }, count: { color: '#bcdf91', fontSize: 16 },
  hint: { color: '#b3c6b9', fontSize: 15, marginTop: 12 },
  itemChoice: { backgroundColor: '#203229', borderRadius: 10, padding: 14, borderWidth: 1, borderColor: '#3a5140' },
  monster: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#203229', borderRadius: 12, padding: 12, borderWidth: 2, borderColor: '#3a5140' },
  selected: { borderColor: '#bcdf91' }, icon: { width: 56, height: 56, marginRight: 12 }, monsterText: { color: '#eef4ed', fontSize: 16, lineHeight: 23 },
  move: { backgroundColor: '#203229', borderRadius: 8, padding: 12, marginVertical: 4, borderWidth: 2, borderColor: '#3a5140' }, moveText: { color: '#eef4ed' },
  use: { backgroundColor: '#bcdf91', padding: 15, borderRadius: 9, marginTop: 16 }, useText: { color: '#172415', textAlign: 'center', fontWeight: '700' },
  disabled: { opacity: 0.45 }, message: { color: '#f1cc8c', fontSize: 15, lineHeight: 23 },
  unhold: { backgroundColor: '#8b5e5e', padding: 14, borderRadius: 9 },
  back: { backgroundColor: '#304638', padding: 15, borderRadius: 9 }, backText: { color: '#eef4ed', textAlign: 'center' },
});
