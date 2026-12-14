import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { iconOf } from './battle/icons.js';
import { AnimatedPressable } from './ScreenTransition.js';

export default function CollectionScreen({ monsters, onOpen }) {
  const [sort, setSort] = useState('capture');
  const sorted = [...monsters].sort((a, b) => {
    if (sort === 'level') return b.level - a.level || a.captureId - b.captureId;
    if (sort === 'species') return a.species.localeCompare(b.species) || a.captureId - b.captureId;
    return (b.captureId ?? -1) - (a.captureId ?? -1);
  });
  return h(ScrollView, { style: s.screen, contentContainerStyle: s.content },
    h(Text, { style: s.title }, 'Все покемоны'),
    h(Text, { style: s.count }, `Поймано: ${monsters.length}`),
    h(View, { style: s.sort }, [['capture', 'ID поимки'], ['level', 'Уровень'], ['species', 'Вид']].map(([key, label]) =>
      h(Pressable, { key, style: [s.sortButton, sort === key && s.active], onPress: () => setSort(key) },
        h(Text, { style: [s.sortText, sort === key && s.activeText] }, label)))),
    h(View, { style: s.grid }, sorted.map(monster => h(AnimatedPressable, { key: monster.id, style: s.cell, onPress: () => onOpen(monster.id) },
      h(Image, { source: iconOf(monster.species), style: s.icon }),
      h(Text, { style: s.name, numberOfLines: 1, adjustsFontSizeToFit: true }, monster.name),
      h(Text, { style: s.info }, `Ур. ${monster.level} · XP ${monster.xp}`),
      h(Text, { style: s.hp }, `HP ${monster.hp}/${monster.stats.hp}`),
      h(Text, { style: s.capture }, `Поимка #${monster.captureId ?? '—'}`)))));
}
const h = React.createElement;
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' }, content: { padding: 14 },
  title: { color: '#eef4ed', fontSize: 28, fontWeight: '700' }, count: { color: '#b3c6b9', marginTop: 4 },
  sort: { flexDirection: 'row', gap: 6, marginVertical: 14 }, sortButton: { flex: 1, backgroundColor: '#304638', padding: 10, borderRadius: 8 },
  active: { backgroundColor: '#bcdf91' }, sortText: { color: '#eef4ed', textAlign: 'center', fontSize: 12 }, activeText: { color: '#172415', fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '33.333%', backgroundColor: '#203229', borderWidth: 1, borderColor: '#3a5140', borderRadius: 10, padding: 8, alignItems: 'center', marginBottom: 8 },
  icon: { width: 68, height: 68 }, name: { color: '#eef4ed', fontSize: 13, fontWeight: '700', alignSelf: 'stretch', textAlign: 'center' },
  info: { color: '#b3c6b9', fontSize: 10, marginTop: 3 }, hp: { color: '#b3c6b9', fontSize: 10 }, capture: { color: '#bcdf91', fontSize: 9, marginTop: 3 },
});
