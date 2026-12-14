import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { audio } from './audio.js';

export default function AudioSettings() {
  const [settings, setSettings] = useState({ music: 0.35, sfx: 0.7, muted: false });
  useEffect(() => audio.subscribe(setSettings), []);
  const row = (kind, title) => h(View, { style: s.row },
    h(View, { style: s.labels }, h(Text, { style: s.label }, title), h(Text, { style: s.value }, `${Math.round(settings[kind] * 100)}%`)),
    h(Slider, { style: s.slider, minimumValue: 0, maximumValue: 1, value: settings[kind], disabled: settings.muted,
      minimumTrackTintColor: '#bcdf91', maximumTrackTintColor: '#304638', thumbTintColor: '#eef4ed',
      onValueChange: value => audio.setVolume(kind, value).catch(() => {}) }));
  return h(View, { style: s.block }, h(Text, { style: s.title }, 'Звук'), row('music', 'Музыка'), row('sfx', 'Эффекты'), h(MuteButton));
}
export function MuteButton() {
  const [muted, setMuted] = useState(false);
  useEffect(() => audio.subscribe(state => setMuted(!!state.muted)), []);
  return h(Pressable, { style: s.mute, onPress: () => audio.setMuted(!muted).catch(() => {}), accessibilityRole: 'button' },
    h(Text, { style: s.muteText }, muted ? '🔇 Звук выключен · включить' : '🔊 Выключить звук'));
}
const h = React.createElement;
const s = StyleSheet.create({
  block: { backgroundColor: '#203229', borderRadius: 12, padding: 14, gap: 12 }, title: { color: '#eef4ed', fontSize: 20, fontWeight: '700' },
  row: { gap: 3 }, labels: { flexDirection: 'row', justifyContent: 'space-between' }, label: { color: '#b3c6b9' }, value: { color: '#eef4ed' },
  slider: { width: '100%', height: 36 },
  mute: { backgroundColor: '#2c4438', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  muteText: { color: '#eef4ed', fontSize: 15, fontWeight: '600' },
});
