import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { iconOf } from './battle/icons.js';

export default function TeamScreen({ teamIds, monsters, teamSize = 6, busy, onOpen, onReplace, onItem }) {
  const [slot, setSlot] = useState(null), [message, setMessage] = useState('');
  const team = teamIds.map(id => monsters.find(monster => monster.id === id));
  const selected = slot !== null ? team[slot] : null;
  return h(ScrollView, { style: s.screen, contentContainerStyle: s.content },
    h(Text, { style: s.title }, 'Отряд'),
    h(Text, { style: s.hint }, 'Выберите слот, затем покемона ниже — он встанет именно на это место.'),
    h(View, { style: s.slots }, Array.from({ length: teamSize }, (_, index) => {
      const monster = team[index];
      return h(Pressable, { key: index, style: [s.slot, slot === index && s.selected], onPress: () => { setSlot(index); setMessage(''); } },
        monster ? h(Image, { source: iconOf(monster.species), style: s.icon }) : h(Text, { style: s.empty }, '+'),
        h(Text, { style: s.name, numberOfLines: 1 }, monster?.name ?? 'Пусто'),
        h(Text, { style: s.info }, monster ? `Ур. ${monster.level} · HP ${monster.hp}/${monster.stats.hp}` : `Слот ${index + 1}`));
    })),
    slot !== null ? h(View, { style: s.actions },
      selected ? h(Pressable, { style: s.action, onPress: () => onOpen(selected.id) }, h(Text, { style: s.actionText }, 'Атаки и карточка')) : null,
      selected ? h(Pressable, { style: s.action, onPress: () => onItem(selected.id) }, h(Text, { style: s.actionText }, 'Использовать предмет')) : null) : null,
    slot !== null ? h(Text, { style: s.hint }, `Замена слота ${slot + 1}:`) : null,
    slot !== null ? monsters.filter(monster => monster.id !== selected?.id).map(monster => h(Pressable, { key: monster.id, disabled: busy,
      style: s.choice, onPress: async () => {
        try { await onReplace(slot, monster.id); setSlot(null); }
        catch (error) { setMessage(error.message); }
      } },
      h(Image, { source: iconOf(monster.species), style: s.choiceIcon }),
      h(Text, { style: s.choiceText }, `${monster.name} · ур. ${monster.level}\nHP ${monster.hp}/${monster.stats.hp}${teamIds.includes(monster.id) ? ' · уже в отряде' : ''}`))) : null,
    message ? h(Text, { style: s.message }, message) : null);
}
const h = React.createElement;
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' }, content: { padding: 18, gap: 10 },
  title: { color: '#eef4ed', fontSize: 28, fontWeight: '700' }, hint: { color: '#b3c6b9', fontSize: 14, lineHeight: 21, marginTop: 8 },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  slot: { width: '31.8%', backgroundColor: '#203229', borderRadius: 12, borderWidth: 2, borderColor: '#3a5140', padding: 8, alignItems: 'center' },
  selected: { borderColor: '#bcdf91' }, icon: { width: 62, height: 62 }, empty: { color: '#bcdf91', fontSize: 40, height: 62 },
  name: { color: '#eef4ed', fontSize: 12, fontWeight: '600' }, info: { color: '#b3c6b9', fontSize: 9, textAlign: 'center', marginTop: 3 },
  actions: { flexDirection: 'row', gap: 8 }, action: { flex: 1, backgroundColor: '#bcdf91', borderRadius: 8, padding: 12 }, actionText: { color: '#172415', textAlign: 'center', fontWeight: '700', fontSize: 12 },
  choice: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#203229', borderRadius: 10, padding: 10, marginVertical: 4 },
  choiceIcon: { width: 48, height: 48, marginRight: 12 }, choiceText: { color: '#eef4ed', fontSize: 14, lineHeight: 20 },
  message: { color: '#f1cc8c', fontSize: 14 },
});
