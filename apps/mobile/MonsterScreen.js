import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { iconOf } from './battle/icons.js';

const statNames = { hp: 'HP', attack: 'Атака', defense: 'Защита', speed: 'Скорость', special_attack: 'Спец. атака', special_defense: 'Спец. защита' };
function natureColor(percent) {
  if (percent === 100) return '#f0f0e8';
  const amount = Math.min(1, Math.abs(percent - 100) / 10);
  const target = percent > 100 ? [70, 210, 110] : [230, 90, 90];
  const base = [240, 240, 232];
  const rgb = base.map((value, index) => Math.round(value + (target[index] - value) * amount));
  return `rgb(${rgb.join(',')})`;
}
export default function MonsterScreen({ monster, catalog, busy, isBuddy = false, onBuddy, onMoves, onItem, onHeld, onBack }) {
  const [moves, setMoves] = useState([...monster.activeMoves]), [message, setMessage] = useState('');
  const nature = catalog?.natures?.find(item => item.symbol === monster.nature);
  const multipliers = Object.fromEntries(Object.keys(nature?.multipliers_percent ?? {}).map(key => [key,
    monster.natureMultipliers?.[key] ?? nature.multipliers_percent[key] / 100]));
  const changed = JSON.stringify(moves) !== JSON.stringify(monster.activeMoves);
  function toggleMove(id) {
    setMessage('');
    if (moves.includes(id)) setMoves(moves.filter(move => move !== id));
    else if (moves.length < 4) setMoves([...moves, id]);
    else setMessage('Активными могут быть только четыре приёма.');
  }
  return h(ScrollView, { style: s.screen, contentContainerStyle: s.content },
    h(View, { style: [s.block, s.header] }, h(Image, { source: iconOf(monster.species), style: s.icon }),
      h(View, { style: s.headerText }, h(Text, { style: s.title }, monster.name),
        h(Text, { style: s.accent }, `${monster.species.replace('SPECIES_', '')} · уровень ${monster.level}`),
        h(Text, { style: s.text }, `HP ${monster.hp}/${monster.stats.hp} · XP ${monster.xp}`))),
    h(View, { style: s.block }, h(Text, { style: s.section }, 'Информация'),
      h(Text, { style: s.text }, `Номер поимки: #${monster.captureId ?? '—'}`),
      h(Text, { style: s.text }, `Когда: ${monster.caughtAt ? new Date(monster.caughtAt).toLocaleString('ru-RU') : 'неизвестно'}`),
      h(Text, { style: s.text }, `Чем: ${monster.caughtWith === 'STARTER' ? 'Стартовый выбор' : catalog?.items?.[monster.caughtWith]?.english ?? 'неизвестно'}`),
      h(Text, { style: s.text }, `Способность: ${monster.ability.replace('ABILITY_', '')}`),
      h(Text, { style: s.text }, `Состояние: ${monster.status ?? 'нет'}`),
      h(Text, { style: s.text }, `Удерживает: ${catalog?.items?.[monster.heldItem]?.english ?? 'ничего'}`)),
    h(View, { style: s.block }, h(Text, { style: s.section }, 'Параметры'),
      ...Object.keys(statNames).map(key => h(View, { key, style: s.stat },
        h(Text, { style: s.statName }, statNames[key]),
        h(Text, { style: s.statValue }, `${monster.stats[key]}${key === 'hp' ? ` (${monster.hp})` : ''}`),
        h(Text, { style: s.statDetail }, `IV ${monster.iv[key]} · EV ${monster.ev[key]}`)))),
    h(View, { style: s.block }, h(Text, { style: s.section }, 'Характер'),
      h(Text, { style: s.text }, nature?.name_en ?? monster.nature.replace('NATURE_', '')),
      ...Object.entries(multipliers).map(([key, value]) => h(View, { key, style: s.natureRow },
        h(Text, { style: s.statName }, statNames[key]),
        h(View, { style: s.natureTrack }, Array.from({ length: 21 }, (_, index) => h(View, { key: index,
          style: [s.natureSegment, { backgroundColor: natureColor(90 + index), opacity: index === Math.round(value * 100 - 90) ? 1 : 0.28 }] }))),
        h(Text, { style: [s.natureValue, { color: natureColor(value * 100) }] }, `×${value.toFixed(3)}`)))),
    h(View, { style: s.block }, h(Text, { style: s.section }, 'Навыки'),
      h(Text, { style: s.text }, 'Нажмите на навык, чтобы включить или убрать его из активной четвёрки.'),
      ...monster.learned.map(id => {
        const active = moves.includes(id), meta = catalog?.moves?.[id];
        return h(Pressable, { key: id, style: [s.move, active && s.active], onPress: () => toggleMove(id) },
          h(Text, { style: s.moveName }, `${active ? '✓ ' : ''}${meta?.name_en ?? id}`),
          h(Text, { style: s.moveInfo }, `${meta?.type?.replace('TYPE_', '') ?? ''} · сила ${meta?.power ?? 0} · точность ${meta?.accuracy ?? '—'} · PP ${monster.pp[id] ?? 0}/${meta?.pp ?? '?'}`),
          h(Text, { style: s.moveDescription }, meta?.description_en ?? 'Описание недоступно.'),
          id === monster.freeMove ? h(Text, { style: s.accent }, 'Базовый приём без расхода PP') : null);
      }),
      changed ? h(Pressable, { style: s.button, disabled: busy || moves.length < 1, onPress: async () => {
        try { await onMoves(moves); setMessage('Активные приёмы сохранены.'); } catch (error) { setMessage(error.message); }
      } }, h(Text, { style: s.buttonText }, 'Сохранить активные навыки')) : null),
    h(Pressable, { style: s.button, disabled: busy || isBuddy, onPress: async () => {
      try { await onBuddy(); setMessage('Бадди назначен.'); } catch (error) { setMessage(error.message); }
    } }, h(Text, { style: s.buttonText }, isBuddy ? 'Это ваш бадди' : 'Сделать бадди')),
    h(Pressable, { style: s.button, disabled: busy, onPress: onHeld }, h(Text, { style: s.buttonText }, 'Удерживаемый предмет')),
    h(Pressable, { style: s.button, disabled: busy, onPress: onItem }, h(Text, { style: s.buttonText }, 'Использовать предмет на этого покемона')),
    message ? h(Text, { style: s.message }, message) : null,
    h(Pressable, { style: s.back, onPress: onBack }, h(Text, { style: s.backText }, 'Назад')));
}
const h = React.createElement;
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' }, content: { padding: 16, gap: 12 },
  block: { backgroundColor: '#203229', borderWidth: 1, borderColor: '#3a5140', borderRadius: 14, padding: 15, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center' }, icon: { width: 100, height: 100 }, headerText: { flex: 1, gap: 5 },
  title: { color: '#eef4ed', fontSize: 27, fontWeight: '700' }, accent: { color: '#bcdf91', fontSize: 13 },
  text: { color: '#b3c6b9', fontSize: 14, lineHeight: 21 }, section: { color: '#eef4ed', fontSize: 21, fontWeight: '700', marginBottom: 4 },
  stat: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 }, statName: { color: '#b3c6b9', flex: 1, fontSize: 13 },
  statValue: { color: '#eef4ed', width: 80, textAlign: 'right', fontWeight: '700' }, statDetail: { color: '#8fa99a', width: 105, textAlign: 'right', fontSize: 12 },
  natureRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 4 },
  natureTrack: { flexDirection: 'row', flex: 1, height: 8, gap: 1 }, natureSegment: { flex: 1, borderRadius: 1 },
  natureValue: { width: 42, textAlign: 'right', fontWeight: '700', fontSize: 12 },
  move: { backgroundColor: '#17271f', borderRadius: 10, padding: 12, borderWidth: 2, borderColor: '#3a5140', marginVertical: 4 }, active: { borderColor: '#bcdf91' },
  moveName: { color: '#eef4ed', fontSize: 16, fontWeight: '600' }, moveInfo: { color: '#bcdf91', marginTop: 4, fontSize: 12 },
  moveDescription: { color: '#b3c6b9', marginTop: 7, lineHeight: 20 },
  button: { backgroundColor: '#bcdf91', padding: 14, borderRadius: 9, marginTop: 8 }, buttonText: { color: '#172415', textAlign: 'center', fontWeight: '700' },
  message: { color: '#f1cc8c', fontSize: 15 }, back: { backgroundColor: '#304638', padding: 15, borderRadius: 9, marginBottom: 12 }, backText: { color: '#eef4ed', textAlign: 'center' },
});
