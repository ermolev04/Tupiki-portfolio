import React, { useState } from 'react';
import { Image, View, Text, TextInput, Pressable, ScrollView, StyleSheet } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import MapScreen from './MapScreen.js';
import { poiPhotoSource } from './poiPhoto.js';

// Форма заявки на точку снабжения/данж: название, описание, тип, координата на карте, фото.
export default function PoiForm({ position, initial = null, baseUrl, token, onCreate, busy }) {
  const [name, setName] = useState(initial?.name ?? ''), [description, setDescription] = useState(initial?.description ?? ''), [type, setType] = useState(initial?.type ?? 'supply');
  const [photo, setPhoto] = useState(null), [coord, setCoord] = useState(initial ? { lat: initial.lat, lon: initial.lon } : null);
  const [pickMap, setPickMap] = useState(false);
  const types = [['supply', 'Покестоп'], ['dungeon', 'Данж']];
  const preview = photo ? { uri: photo } : initial?.hasPhoto ? poiPhotoSource(initial, baseUrl, token) : null;
  async function pickPhoto() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.5 });
    const asset = r.assets?.[0];
    if (!r.canceled && asset) setPhoto(`data:${asset.mimeType ?? 'image/jpeg'};base64,${asset.base64}`);
  }
  return h(ScrollView, { contentContainerStyle: s.content },
    h(Text, { style: s.title }, initial ? 'Изменить заявку' : 'Новая точка'),
    initial?.public_id ? h(Text, { style: s.id }, `ID ${initial.public_id}`) : null,
    pickMap ? h(View, { style: s.map }, h(MapScreen, { position: coord ?? position, encounters: [], onMapClick: p => { setCoord(p); setPickMap(false); } })) : null,
    preview ? h(Image, { source: preview, style: s.photo, resizeMode: 'cover' }) : null,
    h(TextInput, { style: s.input, value: name, onChangeText: setName, placeholder: 'Название', placeholderTextColor: '#a1b5a9', maxLength: 80 }),
    h(TextInput, { style: s.input, value: description, onChangeText: setDescription, placeholder: 'Описание', placeholderTextColor: '#a1b5a9', maxLength: 500, multiline: true }),
    h(View, { style: s.row }, types.map(([k, label]) => h(Pressable, { key: k, style: [s.typeBtn, type === k && s.typeActive], onPress: () => setType(k) }, h(Text, { style: s.typeText }, label)))),
    h(Pressable, { style: s.button, onPress: () => setPickMap(true) }, h(Text, { style: s.buttonText }, coord ? `Позиция: ${coord.lat.toFixed(5)}, ${coord.lon.toFixed(5)}` : 'Выбрать позицию на карте')),
    h(Pressable, { style: s.button, onPress: pickPhoto }, h(Text, { style: s.buttonText }, preview ? 'Заменить фото' : 'Прикрепить фото')),
    h(Pressable, { style: s.button, disabled: busy || !name.trim() || !coord, onPress: () => onCreate({ id: initial?.id, name, description, type, position: coord, photo }) },
      h(Text, { style: s.buttonText }, initial ? 'Сохранить изменения' : 'Создать заявку')));
}
const h = React.createElement;
const s = StyleSheet.create({
  content: { padding: 18, gap: 10 }, title: { color: '#eef4ed', fontSize: 26, fontWeight: '700' },
  id: { color: '#bcdf91', fontSize: 13 },
  map: { height: 360 },
  photo: { width: 160, height: 160, borderRadius: 80, alignSelf: 'center', backgroundColor: '#0d1714', borderWidth: 5, borderColor: '#d9edf8' },
  input: { color: '#eef4ed', backgroundColor: '#0d1714', borderRadius: 8, padding: 12, fontSize: 16, borderWidth: 1, borderColor: '#3a5140' },
  row: { flexDirection: 'row', gap: 8 },
  typeBtn: { flex: 1, backgroundColor: '#203229', padding: 10, borderRadius: 8, alignItems: 'center' },
  typeActive: { backgroundColor: '#bcdf91' },
  typeText: { color: '#eef4ed', fontSize: 13 },
  button: { backgroundColor: '#bcdf91', padding: 14, borderRadius: 9, marginVertical: 3 },
  buttonText: { color: '#172415', textAlign: 'center', fontWeight: '600' },
});
