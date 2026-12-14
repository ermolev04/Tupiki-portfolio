import React, { useState } from 'react';
import { Image, View, Text, TextInput, Pressable, ScrollView, StyleSheet } from 'react-native';
import { poiPhotoSource } from './poiPhoto.js';

// Список заявок пользователя (или модератора). Пока не «Принято» — изменить/удалить; «Отклонено» — переотправить.
export default function PoiList({ items, admin = false, baseUrl, token, onEdit, onDelete, onResubmit, onApprove, onReject }) {
  const [filter, setFilter] = useState('all'), [query, setQuery] = useState('');
  const statuses = { pending: 'Новая', approved: 'Одобрена', rejected: 'Отклонена' };
  const filters = [['all', 'Все'], ['pending', 'Новые'], ['approved', 'Одобренные'], ['rejected', 'Отклонённые']];
  const normalized = query.trim().toLowerCase();
  const visible = items.filter(p => (!admin || filter === 'all' || p.status === filter)
    && (!normalized || p.name.toLowerCase().includes(normalized) || p.public_id?.includes(normalized)));
  return h(ScrollView, { contentContainerStyle: s.content, keyboardShouldPersistTaps: 'handled' },
    h(Text, { style: s.title }, admin ? 'Модерация заявок' : 'Мои заявки'),
    h(TextInput, { style: s.search, value: query, onChangeText: setQuery, placeholder: 'Название или ID точки', placeholderTextColor: '#a1b5a9' }),
    admin ? h(View, { style: s.row }, filters.map(([value, label]) => h(Pressable, { key: value, style: [s.filter, filter === value && s.filterActive], onPress: () => setFilter(value) },
      h(Text, { style: [s.filterText, filter === value && s.filterTextActive] }, label)))) : null,
    !visible.length ? h(Text, { style: s.text }, 'Заявки не найдены.') : null,
    ...visible.map(p => h(View, { key: p.id, style: s.card },
      p.hasPhoto ? h(Image, { source: poiPhotoSource(p, baseUrl, token), style: s.photo, resizeMode: 'cover' }) : null,
      h(Text, { style: s.cardTitle }, p.name),
      h(Text, { style: s.id }, `ID ${p.public_id} · ${p.type === 'supply' ? 'Покестоп' : 'Данж'}`),
      h(Text, { style: s.text }, p.description),
      h(Text, { style: s.status }, `Статус: ${statuses[p.status] ?? p.status}`),
      h(View, { style: s.row },
        (admin || p.status !== 'approved') && h(Pressable, { style: s.btn, onPress: () => onEdit(p) }, h(Text, { style: s.btnText }, 'Изменить')),
        !admin && p.status !== 'approved' && h(Pressable, { style: s.btn, onPress: () => onDelete(p) }, h(Text, { style: s.btnText }, 'Удалить')),
        p.status === 'rejected' && h(Pressable, { style: s.btn, onPress: () => onResubmit(p) }, h(Text, { style: s.btnText }, 'Переотправить')),
        admin && p.status === 'pending' && h(Pressable, { style: s.btn, onPress: () => onApprove(p) }, h(Text, { style: s.btnText }, 'Принять')),
        admin && p.status === 'pending' && h(Pressable, { style: s.btn, onPress: () => onReject(p) }, h(Text, { style: s.btnText }, 'Отклонить'))))));
}
const h = React.createElement;
const s = StyleSheet.create({
  content: { padding: 18, gap: 10 }, title: { color: '#eef4ed', fontSize: 26, fontWeight: '700' },
  search: { color: '#eef4ed', backgroundColor: '#0d1714', borderRadius: 8, padding: 12, fontSize: 16, borderWidth: 1, borderColor: '#3a5140' },
  card: { backgroundColor: '#203229', borderWidth: 1, borderColor: '#3a5140', borderRadius: 14, padding: 14, gap: 8 },
  photo: { width: 128, height: 128, borderRadius: 64, alignSelf: 'center', backgroundColor: '#0d1714', borderWidth: 4, borderColor: '#d9edf8' },
  cardTitle: { color: '#eef4ed', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  id: { color: '#bcdf91', fontSize: 12, textAlign: 'center' },
  text: { color: '#b3c6b9', fontSize: 14 },
  status: { color: '#f1cc8c', fontSize: 13 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  filter: { backgroundColor: '#304638', paddingHorizontal: 11, paddingVertical: 9, borderRadius: 8 },
  filterActive: { backgroundColor: '#bcdf91' },
  filterText: { color: '#eef4ed', fontSize: 12 },
  filterTextActive: { color: '#172415', fontWeight: '600' },
  btn: { backgroundColor: '#bcdf91', padding: 10, borderRadius: 8 },
  btnText: { color: '#172415', fontWeight: '600', fontSize: 12 },
});
