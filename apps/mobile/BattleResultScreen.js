import React, { useEffect, useRef } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { iconOf } from './battle/icons.js';

const outcomes = { victory: 'Победа!', capture: 'Покемон пойман!', defeat: 'Поражение', flee: 'Вы сбежали', draw: 'Ничья' };
export default function BattleResultScreen({ battle, outcome, reward, onClose }) {
  const opacity = useRef(new Animated.Value(0)).current, scale = useRef(new Animated.Value(0.85)).current;
  useEffect(() => { Animated.parallel([Animated.timing(opacity, { toValue: 1, duration: 250, useNativeDriver: true }),
    Animated.spring(scale, { toValue: 1, useNativeDriver: true })]).start(); }, []);
  return h(View, { style: s.screen }, h(Animated.View, { style: [s.card, { opacity, transform: [{ scale }] }] },
    h(Image, { source: iconOf(battle?.wild.species), style: s.icon }),
    h(Text, { style: s.title }, outcomes[outcome] ?? 'Бой завершён'),
    reward?.playerXp ? h(Text, { style: s.text }, `Опыт игрока: +${reward.playerXp}`) : null,
    reward?.loot ? h(Text, { style: s.text }, `Награда: ${reward.loot.item.replace('ITEM_', '')} ×${reward.loot.amount}`) : null,
    h(Pressable, { style: s.button, onPress: onClose }, h(Text, { style: s.buttonText }, 'Продолжить'))));
}
const h = React.createElement;
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#203229', borderRadius: 20, borderWidth: 2, borderColor: '#bcdf91', padding: 28, alignItems: 'center', alignSelf: 'stretch' },
  icon: { width: 128, height: 128 }, title: { color: '#eef4ed', fontSize: 32, fontWeight: '700', textAlign: 'center', marginTop: 14 },
  text: { color: '#b3c6b9', fontSize: 17, marginTop: 12 }, button: { backgroundColor: '#bcdf91', borderRadius: 10, padding: 15, alignSelf: 'stretch', marginTop: 24 },
  buttonText: { color: '#172415', textAlign: 'center', fontWeight: '700' },
});
