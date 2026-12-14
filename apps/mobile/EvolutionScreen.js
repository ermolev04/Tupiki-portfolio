import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Accelerometer } from 'expo-sensors';
import { spriteOf } from './battle/sprites.js';
import { audio } from './audio.js';

const h = React.createElement;
export default function EvolutionScreen({ monster, catalog, busy, onEvolve, onCancel }) {
  const [running, setRunning] = useState(false), [error, setError] = useState('');
  const oldOpacity = useRef(new Animated.Value(1)).current, newOpacity = useRef(new Animated.Value(0)).current;
  const flash = useRef(new Animated.Value(0)).current, scale = useRef(new Animated.Value(1)).current;
  const runningRef = useRef(false), cancellingRef = useRef(false), taps = useRef({ count: 0, at: 0 });
  const nextSpecies = monster.pendingEvolution.to;
  const nextName = catalog?.species?.[nextSpecies]?.name_en ?? nextSpecies.replace('SPECIES_', '');
  const cancel = async () => {
    if (cancellingRef.current) return;
    cancellingRef.current = true; runningRef.current = false; setRunning(false);
    try { await onCancel(); } catch (e) { setError(e.message); cancellingRef.current = false; }
  };
  useEffect(() => {
    let streak = 0;
    Accelerometer.setUpdateInterval(100);
    const subscription = Accelerometer.addListener(({ x, y, z }) => {
      const magnitude = Math.sqrt(x * x + y * y + z * z);
      streak = magnitude > 1.75 ? streak + 1 : 0;
      if (streak >= 2) cancel();
    });
    return () => subscription.remove();
  }, []);
  const tap = () => {
    if (!runningRef.current) { start(); return; }
    const now = Date.now();
    taps.current = now - taps.current.at < 1200 ? { count: taps.current.count + 1, at: now } : { count: 1, at: now };
    if (taps.current.count >= 3) cancel();
  };
  const start = () => {
    if (runningRef.current || cancellingRef.current || busy) return;
    setError(''); setRunning(true); runningRef.current = true;
    oldOpacity.setValue(1); newOpacity.setValue(0); flash.setValue(0); scale.setValue(1);
    audio.effect('exp').catch(() => {});
    Animated.sequence([
      Animated.delay(500),
      Animated.parallel([
        Animated.timing(scale, { toValue: 1.18, duration: 700, useNativeDriver: true }),
        Animated.sequence([
          Animated.timing(flash, { toValue: 0.9, duration: 500, useNativeDriver: true }),
          Animated.timing(flash, { toValue: 0.15, duration: 500, useNativeDriver: true }),
        ]),
      ]),
      Animated.parallel([
        Animated.timing(oldOpacity, { toValue: 0, duration: 700, useNativeDriver: true }),
        Animated.timing(newOpacity, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
      Animated.timing(flash, { toValue: 0, duration: 400, useNativeDriver: true }),
    ]).start(async ({ finished }) => {
      if (!finished || !runningRef.current) return;
      runningRef.current = false;
      try { await onEvolve(); } catch (e) { setError(e.message); setRunning(false); }
    });
  };
  return h(Pressable, { style: s.screen, onPress: tap },
    h(Text, { style: s.kicker }, 'НОВАЯ ЭВОЛЮЦИЯ'),
    h(Text, { style: s.title }, running ? `${monster.name} эволюционирует…` : `${monster.name} может эволюционировать`),
    h(View, { style: s.stage },
      h(Animated.Image, { source: spriteOf(monster.species).front, resizeMode: 'contain',
        style: [s.sprite, { opacity: oldOpacity, transform: [{ scale }] }] }),
      h(Animated.Image, { source: spriteOf(nextSpecies).front, resizeMode: 'contain', style: [s.sprite, s.next, { opacity: newOpacity }] }),
      h(Animated.View, { style: [s.flash, { opacity: flash }], pointerEvents: 'none' })),
    h(Text, { style: s.arrow }, '↓'),
    h(Text, { style: s.nextName }, nextName),
    h(Text, { style: s.hint }, running
      ? 'Для отмены встряхните телефон или быстро коснитесь экрана 3 раза.'
      : 'Коснитесь экрана для начала. Встряхните телефон, если не хотите эволюцию.'),
    error ? h(Text, { style: s.error }, error) : null);
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714', alignItems: 'center', justifyContent: 'center', padding: 24 },
  kicker: { color: '#bcdf91', fontSize: 13, letterSpacing: 2, fontWeight: '700' },
  title: { color: '#eef4ed', fontSize: 25, lineHeight: 34, fontWeight: '700', textAlign: 'center', marginTop: 14 },
  stage: { width: 300, height: 300, alignItems: 'center', justifyContent: 'center', marginTop: 25 },
  sprite: { width: 270, height: 270 }, next: { position: 'absolute' }, flash: { ...StyleSheet.absoluteFillObject, backgroundColor: '#f8ffe9', borderRadius: 150 },
  arrow: { color: '#bcdf91', fontSize: 30 }, nextName: { color: '#eef4ed', fontSize: 30, fontWeight: '700' },
  hint: { color: '#b3c6b9', fontSize: 14, lineHeight: 22, textAlign: 'center', marginTop: 18 },
  error: { color: '#f1cc8c', textAlign: 'center', marginTop: 14 },
});
