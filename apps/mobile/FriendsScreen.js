import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { iconOf } from './battle/icons.js';

const h = React.createElement;
export default function FriendsScreen({ social, monsters = [], busy, onAction }) {
  const [id, setId] = useState(''), [tradeWith, setTradeWith] = useState(null);
  const [ownMonster, setOwnMonster] = useState(null), [requestedMonster, setRequestedMonster] = useState(null);
  const friends = social?.friends ?? [], requests = social?.requests ?? [], trades = social?.trades ?? [];
  const pvp = social?.pvpBattle, tradeFriend = friends.find(friend => friend.id === tradeWith);
  const button = (title, kind, data, reject = false) => h(Pressable, { key: title, style: [s.smallButton, reject && s.reject], disabled: busy,
    onPress: () => onAction(kind, data) }, h(Text, { style: s.buttonText }, title));
  const monsterChoice = (monster, selected, onSelect) => h(Pressable, { key: monster.id, style: [s.monsterChoice, selected === monster.id && s.selected],
    onPress: () => onSelect(monster.id) }, h(Image, { source: iconOf(monster.species), style: s.icon }),
    h(Text, { style: s.choiceText, numberOfLines: 1 }, `${monster.name} · ${monster.level}`));
  return h(ScrollView, { style: s.screen, contentContainerStyle: s.content },
    h(Text, { style: s.title }, 'Друзья'),
    h(View, { style: s.invite }, h(TextInput, { style: s.input, value: id, onChangeText: setId, placeholder: 'ID игрока, например 000004', placeholderTextColor: '#a1b5a9', autoCapitalize: 'none' }),
      h(Pressable, { style: s.button, disabled: busy || !/^\d+$/.test(id), onPress: () => onAction('friend.request', { id: Number(id) }) }, h(Text, { style: s.buttonText }, 'Пригласить'))),
    requests.length ? h(Text, { style: s.section }, 'Заявки в друзья') : null,
    ...requests.map(friend => h(View, { key: friend.id, style: s.card }, h(Text, { style: s.name }, `${friend.name} · #${String(friend.id).padStart(6, '0')}`),
      h(View, { style: s.actions }, button('Принять', 'friend.accept', { id: friend.id }), button('Отклонить', 'friend.reject', { id: friend.id }, true)))),
    pvp?.status === 'incoming' ? h(View, { style: s.card }, h(Text, { style: s.section }, 'Вызов на бой 6×6'),
      h(Text, { style: s.name }, pvp.opponentName), h(View, { style: s.actions },
        button('Принять бой', 'pvp.accept', { battleId: pvp.id }), button('Отклонить', 'pvp.reject', { battleId: pvp.id }, true))) : null,
    pvp?.status === 'outgoing' ? h(View, { style: s.card }, h(Text, { style: s.name }, `Вызов отправлен: ${pvp.opponentName}`),
      h(Text, { style: s.text }, 'Ждём подтверждения.'), button('Отменить вызов', 'pvp.reject', { battleId: pvp.id }, true)) : null,
    trades.filter(offer => offer.status === 'pending').length ? h(Text, { style: s.section }, 'Предложения обмена') : null,
    ...trades.filter(offer => offer.status === 'pending').map(offer => h(View, { key: offer.id, style: s.card },
      h(Text, { style: s.name }, offer.direction === 'incoming' ? `Обмен от ${offer.senderName}` : `Для ${offer.receiverName}`),
      h(Text, { style: s.text }, `${offer.senderMonsterName} ⇄ ${offer.receiverMonsterName}`),
      h(View, { style: s.actions }, offer.direction === 'incoming' ? button('Обменять', 'trade.accept', { id: offer.id }) : null,
        button(offer.direction === 'incoming' ? 'Отклонить' : 'Отменить', 'trade.reject', { id: offer.id }, true)))),
    tradeFriend ? h(View, { style: s.card }, h(Text, { style: s.section }, `Обмен с ${tradeFriend.name}`),
      h(Text, { style: s.text }, 'Вы отдаёте:'),
      h(View, { style: s.choices }, monsters.map(monster => monsterChoice(monster, ownMonster, setOwnMonster))),
      h(Text, { style: s.text }, 'Вы получаете:'),
      h(View, { style: s.choices }, tradeFriend.team.map(monster => monsterChoice(monster, requestedMonster, setRequestedMonster))),
      h(View, { style: s.actions }, h(Pressable, { style: s.smallButton, disabled: busy || !ownMonster || !requestedMonster,
        onPress: async () => { await onAction('trade.offer', { friendId: tradeFriend.id, monsterId: ownMonster, requestedMonsterId: requestedMonster }); setTradeWith(null); } },
        h(Text, { style: s.buttonText }, 'Предложить обмен')), h(Pressable, { style: [s.smallButton, s.reject], onPress: () => setTradeWith(null) }, h(Text, { style: s.buttonText }, 'Отмена')))) : null,
    h(Text, { style: s.section }, 'Мои друзья'),
    !friends.length ? h(Text, { style: s.text }, 'Пока нет друзей. Пригласите игрока по его ID.') : null,
    ...friends.map(friend => h(View, { key: friend.id, style: s.card },
      h(Text, { style: s.name }, `${friend.name} · #${String(friend.id).padStart(6, '0')}`),
      h(Text, { style: s.text }, friend.canSee ? 'Позиция вам доступна' : 'Позиция скрыта'),
      button(friend.sharing ? 'Скрыть мою позицию' : 'Показывать мою позицию', 'friend.share', { id: friend.id, enabled: !friend.sharing }),
      h(View, { style: s.actions }, button('Вызвать на бой 6×6', 'pvp.create', { id: friend.id }),
        h(Pressable, { style: s.smallButton, disabled: busy, onPress: () => { setTradeWith(friend.id); setOwnMonster(monsters[0]?.id ?? null); setRequestedMonster(friend.team[0]?.id ?? null); } },
          h(Text, { style: s.buttonText }, 'Обмен'))),
      button('Удалить друга', 'friend.remove', { id: friend.id }, true))));
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' }, content: { padding: 18, gap: 12 },
  title: { color: '#eef4ed', fontSize: 30, fontWeight: '700' }, section: { color: '#eef4ed', fontSize: 21, fontWeight: '700', marginTop: 8 },
  invite: { flexDirection: 'row', gap: 8 }, input: { flex: 1, color: '#eef4ed', backgroundColor: '#203229', borderRadius: 8, padding: 12, fontSize: 15 },
  card: { backgroundColor: '#203229', borderRadius: 12, padding: 14, gap: 8 }, name: { color: '#eef4ed', fontSize: 17, fontWeight: '600' }, text: { color: '#b3c6b9', fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, button: { backgroundColor: '#bcdf91', padding: 12, borderRadius: 8 },
  smallButton: { backgroundColor: '#bcdf91', padding: 10, borderRadius: 8, alignSelf: 'flex-start' },
  buttonText: { color: '#172415', fontWeight: '600', fontSize: 12 }, reject: { backgroundColor: '#8b5e5e' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, monsterChoice: { width: '31%', alignItems: 'center', backgroundColor: '#18271f', borderRadius: 8, padding: 5, borderWidth: 2, borderColor: 'transparent' },
  selected: { borderColor: '#bcdf91' }, icon: { width: 48, height: 48 }, choiceText: { color: '#eef4ed', fontSize: 10 },
});
