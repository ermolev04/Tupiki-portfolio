import React, { useMemo, useRef, useState } from 'react';
import { Animated, Image, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { poiPhotoSource } from './poiPhoto.js';
import { iconOf } from './battle/icons.js';

export default function PoiScreen({ poi, busy, admin = false, baseUrl, token, onBack, onSpin, onEnter, onEdit, onDelete }) {
  const rotation = useRef(new Animated.Value(0)).current;
  const [message, setMessage] = useState('');
  const responder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 8,
    onPanResponderMove: (_, gesture) => rotation.setValue(Math.max(-160, Math.min(160, gesture.dx))),
    onPanResponderRelease: async (_, gesture) => {
      Animated.spring(rotation, { toValue: 0, useNativeDriver: true }).start();
      if (Math.abs(gesture.dx) < 70 || busy) return;
      try {
        const result = await onSpin();
        const loot = Object.entries(result.event.loot ?? {});
        setMessage(`Коллекция полностью восстановлена.${loot.length
          ? `\nПолучено: ${loot.map(([item, amount]) => `${item.replace('ITEM_', '').replaceAll('_', ' ')} ×${amount}`).join(', ')}`
          : '\nНовый лут будет доступен после перезарядки.'}`);
      } catch (error) { setMessage(error.message); }
    },
    onPanResponderTerminate: () => Animated.spring(rotation, { toValue: 0, useNativeDriver: true }).start(),
  }), [busy, onSpin, rotation]);
  const lootReady = !poi.nextLootAt || poi.nextLootAt <= Date.now();
  const dungeon = poi.dungeon, locked = dungeon?.lockedUntil > Date.now();
  return h(ScrollView, { style: s.screen, contentContainerStyle: s.scroll },
    poi.hasPhoto ? h(Image, { source: poiPhotoSource(poi, baseUrl, token), style: s.photo, resizeMode: 'cover' }) : null,
    h(Text, { style: s.title }, poi.name),
    h(Text, { style: s.type }, `ID ${poi.public_id} · ${poi.type === 'supply' ? 'Точка снабжения' : 'Данж'}`),
    h(Text, { style: s.description }, poi.description),
    poi.type === 'supply' ? h(View, { style: s.content },
      h(Animated.View, { ...responder.panHandlers, style: [s.disc, !lootReady && s.discCooldown, {
        transform: [{ perspective: 700 }, { rotateY: rotation.interpolate({ inputRange: [-160, 0, 160], outputRange: ['-180deg', '0deg', '180deg'] }) }],
      }] },
        h(View, { style: s.discRing }, h(View, { style: s.discCenter }))),
      h(Text, { style: s.hint }, busy ? 'Проверяем позицию…' : 'Проведите пальцем по диску в сторону'),
      h(Text, { style: s.cooldown }, lootReady ? 'Лут доступен · лечение всегда доступно' : 'Лут перезаряжается · лечение доступно'),
      message ? h(Text, { style: s.message }, message) : null)
      : dungeon ? h(View, { style: s.bossCard },
        h(Image, { source: iconOf(dungeon.species), style: s.bossIcon }),
        h(Text, { style: s.bossName }, dungeon.name),
        h(Text, { style: s.description }, `Минимальный уровень: ${dungeon.minLevel} · усиление ×${dungeon.statMultiplier}`),
        h(Text, { style: s.rewards }, `Возможные награды:\n${dungeon.rewards.map(item => `${item.name} ×${item.min}${item.max !== item.min ? `–${item.max}` : ''}`).join('\n')}`),
        h(Text, { style: s.cooldown }, locked ? 'Данж пройден. Новый вход — после 12:00 МСК.' : 'Босс сменится на следующего в 12:00 МСК.'),
        h(Pressable, { style: [s.enter, (busy || locked) && s.enterDisabled], disabled: busy || locked,
          onPress: async () => { try { await onEnter(); } catch (error) { setMessage(error.message); } } },
          h(Text, { style: s.backText }, busy ? 'Подготовка боя…' : 'Войти в данж')),
        message ? h(Text, { style: s.message }, message) : null)
        : h(Text, { style: s.message }, 'Администратор ещё не настроил боссов этого данжа.'),
    admin ? h(View, { style: s.adminRow },
      h(Pressable, { style: s.adminButton, onPress: onEdit }, h(Text, { style: s.backText }, 'Изменить')),
      h(Pressable, { style: [s.adminButton, s.deleteButton], onPress: onDelete }, h(Text, { style: s.backText }, 'Удалить'))) : null,
    h(Pressable, { style: s.back, onPress: onBack }, h(Text, { style: s.backText }, 'Назад к карте')));
}
const h = React.createElement;
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' },
  scroll: { alignItems: 'center', padding: 24 },
  photo: { width: 168, height: 168, borderRadius: 84, backgroundColor: '#203229', borderWidth: 6, borderColor: '#d9edf8', marginTop: 12 },
  title: { color: '#eef4ed', fontSize: 28, fontWeight: '700', textAlign: 'center', marginTop: 16 },
  type: { color: '#bcdf91', fontSize: 13, marginTop: 8 },
  description: { color: '#b3c6b9', fontSize: 16, lineHeight: 23, textAlign: 'center', marginTop: 12 },
  content: { alignItems: 'center', justifyContent: 'center', marginTop: 24 },
  disc: { width: 200, height: 200, borderRadius: 100, backgroundColor: '#4b9fe1', borderWidth: 8, borderColor: '#d9edf8', alignItems: 'center', justifyContent: 'center' },
  discCooldown: { backgroundColor: '#8b78bd' },
  discRing: { width: 106, height: 106, borderRadius: 53, borderWidth: 14, borderColor: '#eef4ed', alignItems: 'center', justifyContent: 'center' },
  discCenter: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#eef4ed' },
  hint: { color: '#eef4ed', fontSize: 16, marginTop: 20, textAlign: 'center' },
  cooldown: { color: '#b3c6b9', fontSize: 14, marginTop: 10, textAlign: 'center' },
  message: { color: '#f1cc8c', fontSize: 15, lineHeight: 23, textAlign: 'center', margin: 20 },
  bossCard: { alignSelf: 'stretch', alignItems: 'center', backgroundColor: '#203229', borderRadius: 14, borderWidth: 1, borderColor: '#3a5140', padding: 18, marginTop: 22 },
  bossIcon: { width: 112, height: 112 },
  bossName: { color: '#eef4ed', fontSize: 24, fontWeight: '700', marginTop: 8 },
  rewards: { color: '#f1cc8c', fontSize: 15, lineHeight: 24, textAlign: 'center', marginTop: 18 },
  enter: { backgroundColor: '#bcdf91', padding: 15, borderRadius: 9, alignSelf: 'stretch', marginTop: 18 },
  enterDisabled: { opacity: 0.45 },
  adminRow: { flexDirection: 'row', gap: 10, alignSelf: 'stretch', marginBottom: 10, marginTop: 18 },
  adminButton: { flex: 1, backgroundColor: '#bcdf91', padding: 15, borderRadius: 9 },
  deleteButton: { backgroundColor: '#d98282' },
  back: { backgroundColor: '#bcdf91', padding: 15, borderRadius: 9, alignSelf: 'stretch' },
  backText: { color: '#172415', textAlign: 'center', fontWeight: '600' },
});
