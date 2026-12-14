import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, AppState, Alert } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import { GameClient } from '../../packages/client/client.mjs';
import { randomPosition, distance } from '../../packages/core/rules.mjs';
import BattleScreen from './battle/BattleScreen.js';
import MapScreen from './MapScreen.js';
import PoiForm from './PoiForm.js';
import PoiList from './PoiList.js';
import PoiScreen from './PoiScreen.js';
import ItemScreen from './ItemScreen.js';
import MonsterScreen from './MonsterScreen.js';
import CollectionScreen from './CollectionScreen.js';
import TeamScreen from './TeamScreen.js';
import { hasItemEffect } from '../../packages/core/items.mjs';
import { checkForUpdate } from './updates.js';
import * as Application from 'expo-application';
import { audio } from './audio.js';
import AudioSettings, { MuteButton } from './AudioSettings.js';
import BattleResultScreen from './BattleResultScreen.js';
import FriendsScreen from './FriendsScreen.js';
import EvolutionScreen from './EvolutionScreen.js';
import ScreenTransition from './ScreenTransition.js';

const h = React.createElement;
const baseUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://127.0.0.1:18080';
const playerVersion = Application.nativeApplicationVersion ?? 'dev';
const playerBuild = Application.nativeBuildVersion ?? '—';
const client = new GameClient({ baseUrl,
  secrets: { get: key => SecureStore.getItemAsync(key), set: (key, value) => SecureStore.setItemAsync(key, value), remove: key => SecureStore.deleteItemAsync(key) },
  storage: { get: key => Storage.getItemAsync(key), set: (key, value) => Storage.setItemAsync(key, value), remove: key => Storage.removeItemAsync(key) },
  randomId: () => Crypto.randomUUID(),
  randomDeviceKey: () => [...Crypto.getRandomBytes(32)].map(x => x.toString(16).padStart(2, '0')).join('')
});
export default function App() {
  return h(SafeAreaProvider, null, h(AppInner));
}
function AppInner() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState(null), [catalog, setCatalog] = useState(null);
  const [message, setMessage] = useState('Подключаемся…'), [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [name, setName] = useState('Исследователь');
  const [authMode, setAuthMode] = useState('login'), [nameDraft, setNameDraft] = useState(null);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [position, setPosition] = useState(null), [journal, setJournal] = useState([]);
  const [tab, setTab] = useState('map'); // map | profile | bag | create | poi | admin
  const [selectedPoiId, setSelectedPoiId] = useState(null), [editingPoi, setEditingPoi] = useState(null);
  const [selectedItem, setSelectedItem] = useState(null), [selectedMonsterId, setSelectedMonsterId] = useState(null);
  const [showItems, setShowItems] = useState(false), [itemTargetId, setItemTargetId] = useState(null), [itemMode, setItemMode] = useState('use');
  const [battleResult, setBattleResult] = useState(null), [roundFx, setRoundFx] = useState(null);
  const walk = useRef({ seq: 0, buffer: [], lastSent: null });
  const lock = useRef(false), latest = useRef({}), seenPvpResults = useRef(new Set());
  latest.current = { state, position };
  async function run(fn) {
    setBusy(true); setMessage('');
    try { await fn(); }
    catch (e) { setMessage(e.message); if (e.status === 401) { await client.logout(); setState(null); } }
    finally { setBusy(false); }
  }
  async function apply(kind, payload) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage('');
    try {
      // Если прежняя операция не дошла до сервера — сначала догоняем её (idempotent по requestId),
      // иначе новые команды блокируются «Сначала повторите отправку».
      if (await client.pendingCommand()) setState((await client.retry()).state);
      const previousBattle = state?.activeBattle;
      const result = await client.command(kind, payload); setState(result.state);
      if (['battle.action', 'battle.autoComplete', 'pvp.action'].includes(kind) && Array.isArray(result.event?.log) && result.event.log.length) {
        setRoundFx({ battleId: previousBattle?.id ?? data.battleId ?? null, round: result.event.round ?? null,
          log: result.event.log, outcome: result.event.outcome ?? null,
          finalBattle: result.event.finalBattle ?? null, reward: result.event.reward ?? null });
        if (result.event.outcome && ['victory', 'capture'].includes(result.event.outcome)) audio.effect('exp').catch(() => {});
      }
      setJournal(old => [...(result.event.log ?? []), ...(result.event.outcome ? [`Исход: ${result.event.outcome}`] : []), ...old].slice(0, 12));
      return result;
    } catch (e) {
      // Повтор прогулки с тем же sequence — сервер уже принял пакет, пропускаем молча.
      if (e.code === 'WALK_SEQUENCE') return;
      setMessage(e.message);
      if (e.status === 401) { await client.logout(); setState(null); }
      throw e;
    } finally { lock.current = false; setBusy(false); }
  }
  async function getPosition(interactive = true) {
    let permission = await Location.getForegroundPermissionsAsync();
    if (permission.status !== 'granted' && interactive) permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') throw new Error('Для поиска рядом разрешите доступ к геопозиции.');
    let timer;
    const location = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: interactive }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Не удалось определить позицию за 15 секунд. Проверьте GPS и повторите поиск.')), 15000); })
    ]).finally(() => clearTimeout(timer));
    const p = { lat: location.coords.latitude, lon: location.coords.longitude }; setPosition(p); trackWalk(p); return p;
  }
  // Прогулка: накапливаем точки и отправляем пакет, когда пройдено ≥100 м.
  async function trackWalk(p) {
    const w = walk.current;
    w.buffer.push(p);
    let metres = 0, last = w.lastSent;
    for (const q of w.buffer) { if (last) metres += distance(last, q); last = q; }
    if (w.lastSent && metres < 100) return;
    try {
      await apply('walk.sync', { sequence: ++w.seq, points: w.buffer });
      w.lastSent = w.buffer[w.buffer.length - 1]; w.buffer = [];
    } catch { /* пакет не дошёл — сохраним буфер, повторим позже */ }
  }
  async function search(interactive = false) {
    const current = latest.current.state;
    if (!current?.monsters.length || current.activeBattle || current.pvpBattleId || current.battleOnAnotherDevice) return;
    if (!interactive && (await Location.getForegroundPermissionsAsync()).status !== 'granted') return;
    const p = await getPosition(interactive);
    await apply('world.spawn', { position: p, candidate: randomPosition(p) });
  }
  useEffect(() => {
    run(async () => {
      await client.initialize(); setCatalog(await client.request('catalog'));
      if (client.token) setState(await client.loadState());
    });
    getPosition().catch(() => {}); // Центрируем карту при старте; разрешение уже выдано ранее.
    // Фоновая прогулка: foreground service (считаем метры и при свёрнутой игре/блокировке).
    Location.startLocationUpdatesAsync('tupiki-walk', {
      accuracy: Location.Accuracy.High, timeInterval: 10000, distanceInterval: 5,
      foregroundService: { notificationTitle: 'Тупики', notificationBody: 'Прогулка считается' },
      showsBackgroundLocationIndicator: true,
    }).catch(() => {});
    const sub = Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 10000, distanceInterval: 5 },
      loc => trackWalk({ lat: loc.coords.latitude, lon: loc.coords.longitude })
    ).catch(() => {});
    const timer = setInterval(() => { if (AppState.currentState === 'active' && !lock.current) run(search); }, 10000);
    checkForUpdate(baseUrl, setMessage);
    const appStateSub = AppState.addEventListener('change', next => { if (next === 'active') checkForUpdate(baseUrl, setMessage); });
    return () => { clearInterval(timer); appStateSub.remove(); sub.then(s => s?.remove?.()); };
  }, []);
  useEffect(() => { audio.initialize(client.storage).catch(() => {}); }, []);
  useEffect(() => {
    const active = state?.activeBattle ?? state?.social?.pvpBattle?.battle;
    const key = battleResult ? (['victory', 'capture'].includes(battleResult.outcome) ? 'victory' : 'map')
      : active ? (active.dungeon ? 'dungeon' : 'wild') : 'map';
    audio.playMusic(key).catch(() => {});
  }, [state?.activeBattle?.id, state?.social?.pvpBattle?.id, battleResult, state?.id]);
  const pvpStatus = state?.social?.pvpBattle?.status;
  useEffect(() => {
    if (!pvpStatus) return;
    const timer = setInterval(async () => {
      if (lock.current || AppState.currentState !== 'active') return;
      try { setState(await client.loadState()); } catch {}
    }, 1000);
    return () => clearInterval(timer);
  }, [pvpStatus, state?.social?.pvpBattle?.id]);
  useEffect(() => {
    const result = state?.social?.pvpResult;
    if (!result || seenPvpResults.current.has(result.id)) return;
    seenPvpResults.current.add(result.id);
    setRoundFx({ battleId: result.battle?.id ?? null, round: result.battle?.round ?? null, log: result.log ?? [],
      outcome: result.outcome, finalBattle: result.battle ?? null, reward: null });
    setJournal(old => [...(result.log ?? []), `Исход: ${result.outcome}`, ...old].slice(0, 12));
    if (result.outcome === 'victory') audio.effect('exp').catch(() => {});
  }, [state?.social?.pvpResult?.id]);
  const sharingKey = (state?.social?.friends ?? []).filter(friend => friend.sharing).map(friend => friend.id).join(',');
  useEffect(() => {
    if (!sharingKey) return;
    const timer = setInterval(async () => {
      if (lock.current) return;
      try { const p = await getPosition(false); await apply('location.update', { position: p }); } catch {}
    }, 30000);
    return () => clearInterval(timer);
  }, [sharingKey]);
  const button = (title, action, secondary = false) => h(Pressable, { key: title, disabled: busy,
    style: [s.button, secondary && s.secondary, busy && s.disabled], onPress: () => { audio.effect('select').catch(() => {}); run(action); }, accessibilityRole: 'button' },
    h(Text, { style: [s.buttonText, secondary && s.secondaryText] }, title));
  const card = (title, body, actions = [], key = title) => h(View, { key, style: s.card }, h(Text, { style: s.cardTitle }, title), h(Text, { style: s.text }, body), ...actions);
  const sections = [];
  if (!state) {
    sections.push(h(View, { key: 'login', style: s.card },
      h(Text, { style: s.cardTitle }, authMode === 'login' ? 'Вход' : authMode === 'register' ? 'Регистрация' : 'Сброс пароля'),
      authMode === 'register' ? h(TextInput, { style: s.input, value: name, onChangeText: setName, placeholder: 'Ник', placeholderTextColor: '#a1b5a9', maxLength: 40 }) : null,
      h(TextInput, { style: s.input, value: email, onChangeText: setEmail, placeholder: 'Почта', placeholderTextColor: '#a1b5a9', keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false }),
      authMode === 'reset' ? h(TextInput, { style: s.input, value: recoveryInput, onChangeText: setRecoveryInput, placeholder: 'Код восстановления', placeholderTextColor: '#a1b5a9', autoCapitalize: 'none', autoCorrect: false }) : null,
      h(TextInput, { style: s.input, value: password, onChangeText: setPassword, placeholder: authMode === 'reset' ? 'Новый пароль · минимум 12 символов' : 'Пароль · минимум 12 символов', placeholderTextColor: '#a1b5a9', secureTextEntry: true }),
      button(authMode === 'login' ? 'Войти' : authMode === 'register' ? 'Создать аккаунт' : 'Сбросить пароль', async () => {
        if (authMode === 'reset') {
          await client.request('reset-password', { email, password, recoveryCode: recoveryInput });
          setPassword(''); setRecoveryInput(''); setAuthMode('login'); setMessage('Пароль изменён. Теперь войдите.');
          return;
        }
        if (!catalog) setCatalog(await client.request('catalog'));
        setState(await client.authenticate(authMode, { email, password, name })); setPassword('');
        if (authMode === 'register' && client.recoveryCode) Alert.alert('Сохраните код восстановления', client.recoveryCode);
      }),
      button(authMode === 'login' ? 'Создать аккаунт' : 'У меня уже есть аккаунт', async () => setAuthMode(authMode === 'login' ? 'register' : 'login'), true),
      authMode === 'login' ? button('Забыли пароль?', async () => setAuthMode('reset'), true) : null,
      h(MuteButton)));
  } else {
    sections.push(card(`${state.name} · #${state.id}`, `Уровень ${state.level} · XP ${state.xp}\nПройдено ${Math.round(state.distance)} м · Шары ${state.inventory.ITEM_POKE_BALL ?? 0}`));
    if (!state.monsters.length && catalog) for (const mon of catalog.starters) sections.push(card(mon.name_en, 'Первый спутник · уровень 5', [button(`Выбрать ${mon.name_en}`, () => apply('starter.choose', { species: mon.symbol }))]));
    if (state.battleOnAnotherDevice) sections.push(card('Бой остался на другом телефоне', 'Продолжите его там. Автоматическое завершение — в 12:00 МСК.'));
    if (state.monsters.length && !state.battleOnAnotherDevice) {
      sections.push(button('Искать рядом', () => search(true)));
      for (const e of state.encounters) sections.push(card(e.monster.name, `Уровень ${e.monster.level}`, [button(`В бой · ${e.monster.name}`, async () => {
        const p = await getPosition();
        await apply('battle.start', { position: p, encounterId: e.id, monsterId: state.monsters.find(m => state.team.includes(m.id) && m.hp > 0)?.id });
      })], e.id));
      for (const m of state.monsters) sections.push(card(`${m.name}${state.buddyId === m.id ? ' ♡' : ''}`, `Уровень ${m.level} · HP ${m.hp}/${m.stats.hp}`, [button(`Бадди · ${m.name}`, () => apply('buddy.set', { id: m.id }), true)], m.id));
    }
    sections.push(button('Повторить сохранённую операцию', async () => { const result = await client.retry(); setState(result.state); }, true));
    sections.push(button('Обновить', async () => setState(await client.loadState()), true));
    sections.push(button('Выйти', async () => { await client.logout(); setState(null); }, true));
  }
  const pvpBattle = state?.social?.pvpBattle?.status === 'active' ? state.social.pvpBattle : null;
  const activeBattle = state?.activeBattle ?? pvpBattle?.battle;
  const finale = !activeBattle && roundFx?.finalBattle ? roundFx : null;
  const displayBattle = activeBattle ?? roundFx?.finalBattle ?? null;
  if (battleResult) {
    return h(BattleResultScreen, { battle: battleResult.battle, outcome: battleResult.outcome, reward: battleResult.reward,
      onClose: () => setBattleResult(null) });
  }
  if (displayBattle) {
    return h(View, { style: [s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }] },
      h(BattleScreen, {
        battle: displayBattle, catalog, inventory: state.inventory, busy: busy || pvpBattle?.waitingForOpponent, playerLevel: state.level,
        onAuto: final => apply('battle.autoComplete', { battleId: displayBattle.id, battle: final }),
        log: pvpBattle?.waitingForOpponent ? ['Ход отправлен. Ждём решения друга…', ...journal] : journal,
        roundFx: roundFx && roundFx.battleId === displayBattle.id && roundFx.round === displayBattle.round ? roundFx : null,
        finale: finale ? { outcome: finale.outcome } : null,
        onFinish: () => { setBattleResult({ battle: roundFx.finalBattle, outcome: roundFx.outcome, reward: roundFx.reward }); setRoundFx(null); },
        onAction: payload => apply(pvpBattle ? 'pvp.action' : 'battle.action', { battleId: displayBattle.id, round: displayBattle.round, ...payload }),
      }),
      message ? h(Text, { style: [s.notice, s.battleNotice] }, message) : null);
  }
  const evolutionMonster = state?.monsters.find(monster => monster.pendingEvolution);
  if (evolutionMonster) {
    return h(View, { style: [s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }] },
      h(EvolutionScreen, { key: evolutionMonster.id, monster: evolutionMonster, catalog, busy,
        onEvolve: async () => {
          const result = await apply('evolution.accept', { monsterId: evolutionMonster.id });
          if (!result) throw new Error('Подождите завершения текущей операции и повторите.');
        },
        onCancel: async () => {
          const result = await apply('evolution.cancel', { monsterId: evolutionMonster.id });
          if (!result) throw new Error('Подождите завершения текущей операции и повторите.');
        } }));
  }
  if (state && state.monsters.length && !state.battleOnAnotherDevice) {
    const startBattle = async encounterId => {
      const p = await getPosition();
      await apply('battle.start', { position: p, encounterId, monsterId: state.monsters.find(m => state.team.includes(m.id) && m.hp > 0)?.id });
    };
    const nav = (title, target) => h(Pressable, { key: title, style: [s.navBtn, tab === target && s.navActive], onPress: () => setTab(target) },
      h(Text, { style: s.navText }, title));
    const bottomNav = h(View, { style: [s.bottomNav, { paddingBottom: insets.bottom }] },
      nav('Карта', 'map'), nav('Отряд', 'team'), nav('Все', 'collection'), nav('Сумка', 'bag'), nav('Профиль', 'profile'));
    const selectedPoi = state.poi?.find(p => p.id === selectedPoiId && p.status === 'approved');
    if (selectedPoi) {
      const admin = state.email === 'admin@tupiki.local';
      return h(View, { style: [s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }] },
        h(PoiScreen, { poi: selectedPoi, busy, admin, baseUrl, token: client.token, onBack: () => setSelectedPoiId(null),
          onEdit: () => { setEditingPoi(selectedPoi); setSelectedPoiId(null); setTab('create'); },
          onDelete: () => Alert.alert('Удалить точку?', `${selectedPoi.name} · ID ${selectedPoi.public_id}`, [
            { text: 'Отмена', style: 'cancel' },
            { text: 'Удалить', style: 'destructive', onPress: () => run(async () => {
              await apply('poi.delete', { id: selectedPoi.id }); setSelectedPoiId(null);
            }) },
          ]),
          onSpin: async () => {
            const p = await getPosition();
            return apply('poi.spin', { id: selectedPoi.id, position: p });
          },
          onEnter: async () => {
            const p = await getPosition();
            return apply('dungeon.enter', { id: selectedPoi.id, position: p,
              monsterId: state.monsters.find(m => state.team.includes(m.id) && m.hp > 0)?.id });
          } }));
    }
    const selectedMonster = state.monsters.find(m => m.id === selectedMonsterId);
    if (showItems) {
      return h(View, { style: [s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }] },
        h(ScreenTransition, null, h(ItemScreen, { item: selectedItem, inventory: state.inventory, catalog, monsters: state.monsters, initialMonsterId: itemTargetId, mode: itemMode, busy,
          onBack: () => { setShowItems(false); setSelectedItem(null); setItemTargetId(null); setItemMode('use'); },
          onUnhold: data => apply('item.unhold', data),
          onUse: data => apply(itemMode === 'hold' ? 'item.hold' : 'item.use', data) })));
    }
    if (selectedMonster) {
      return h(View, { style: [s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }] },
        h(ScreenTransition, null, h(MonsterScreen, { monster: selectedMonster, catalog, busy,
          isBuddy: state.buddyId === selectedMonster.id, onBuddy: () => apply('buddy.set', { id: selectedMonster.id }),
          onBack: () => setSelectedMonsterId(null),
          onHeld: () => { setSelectedItem(null); setItemTargetId(selectedMonster.id); setItemMode('hold'); setShowItems(true); },
          onItem: () => { setSelectedItem(null); setItemTargetId(selectedMonster.id); setItemMode('use'); setShowItems(true); },
          onMoves: moves => apply('moves.set', { id: selectedMonster.id, moves }) })));
    }
    if (tab === 'map') {
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(MapScreen, { position, encounters: state.encounters, pois: state.poi?.filter(p => p.status === 'approved'),
          friendsLocations: state.social?.friends.filter(friend => friend.canSee), baseUrl,
          onEncounter: id => run(() => startBattle(id)), onPoi: setSelectedPoiId }),
        h(Pressable, { style: s.fab, onPress: () => setTab('create') }, h(Text, { style: s.fabText }, '+')),
        h(Text, { style: s.mapNotice }, message),
        bottomNav);
    }
    if (tab === 'team') {
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(ScreenTransition, null, h(TeamScreen, { teamIds: state.team, monsters: state.monsters, busy,
          onOpen: setSelectedMonsterId,
          onItem: id => { setSelectedItem(null); setItemTargetId(id); setItemMode('use'); setShowItems(true); },
          onReplace: async (slot, monsterId) => {
            const ids = [...state.team];
            if (slot < ids.length) ids[slot] = monsterId; else ids.push(monsterId);
            await apply('team.set', { ids });
          } })), bottomNav);
    }
    if (tab === 'collection') {
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(ScreenTransition, null, h(CollectionScreen, { monsters: state.monsters, onOpen: setSelectedMonsterId })), bottomNav);
    }
    if (tab === 'friends') {
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(FriendsScreen, { social: state.social, monsters: state.monsters, busy, onAction: async (kind, data) => {
          await apply(kind, data);
          if (kind === 'friend.share' && data.enabled) {
            const p = await getPosition(false); await apply('location.update', { position: p });
          }
        } }), bottomNav);
    }
    if (tab === 'profile') {
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(ScrollView, { contentContainerStyle: s.content },
          h(Text, { style: s.title }, `${state.name} · #${state.id}`),
          h(Text, { style: s.text }, `Версия ${playerVersion} · сборка ${playerBuild}\nУровень ${state.level} · XP ${state.xp}\nПройдено ${Math.round(state.distance)} м · Шары ${state.inventory.ITEM_POKE_BALL ?? 0}`),
          h(Text, { style: s.text }, 'Ник'),
          h(TextInput, { style: s.input, value: nameDraft ?? state.name, onChangeText: setNameDraft, maxLength: 40 }),
          nameDraft !== null && nameDraft.trim() && nameDraft.trim() !== state.name ? button('Сохранить ник', async () => {
            await apply('profile.rename', { name: nameDraft }); setNameDraft(null);
          }, true) : null,
          h(AudioSettings),
          h(Pressable, { style: s.button, onPress: () => setTab('friends') }, h(Text, { style: s.buttonText }, 'Друзья')),
          h(Pressable, { style: s.button, onPress: () => setTab('poi') }, h(Text, { style: s.buttonText }, state.email === 'admin@tupiki.local' ? 'Модерация заявок' : 'Мои заявки')),
          button('Код восстановления', async () => {
            if (client.recoveryCode) { Alert.alert('Ваш код восстановления', client.recoveryCode); return; }
            const result = await apply('profile.recovery', {});
            client.recoveryCode = result.event.recoveryCode;
            await client.secrets.set('recoveryCode', client.recoveryCode);
            Alert.alert('Сохраните код восстановления', client.recoveryCode);
          }, true),
          button('Проверить обновление', async () => {
            Alert.alert('Обновление', await checkForUpdate(baseUrl, () => {}));
          }, true),
          h(Pressable, { style: [s.button, s.secondary], onPress: async () => { await client.logout(); setState(null); } }, h(Text, { style: [s.buttonText, s.secondaryText] }, 'Выйти')),
          ...journal.map((line, i) => h(Text, { key: `log-${i}`, style: s.text }, line))),
        bottomNav);
    }
    if (tab === 'bag') {
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(ScrollView, { contentContainerStyle: s.content },
          h(Text, { style: s.title }, 'Сумка'),
          ...Object.entries(state.inventory).filter(([, n]) => n > 0).map(([item, n]) => {
            const canUse = hasItemEffect(item) || item === 'PROJECT_LINK_STONE' || catalog?.items?.[item]?.fieldUseFunc === 'FieldUseFunc_EvoItem';
            return card(catalog?.items?.[item]?.english ?? item.replace('ITEM_', '').replace('PROJECT_', ''), `Количество: ${n}`,
              canUse ? [button('Использовать', async () => { setSelectedItem(item); setItemTargetId(null); setItemMode('use'); setShowItems(true); }, true)] : [], item);
          })),
        bottomNav);
    }
    if (tab === 'create') {
      const admin = state.email === 'admin@tupiki.local';
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(PoiForm, { key: editingPoi?.id ?? 'new', position, initial: editingPoi, baseUrl, token: client.token, busy, onCreate: async data => {
          try {
            await apply(editingPoi ? (admin ? 'poi.edit' : 'poi.update') : 'poi.create', data);
            setEditingPoi(null); setTab(editingPoi ? 'poi' : 'map');
          } catch { /* Ошибка уже показана через apply. */ }
        } }),
        h(Text, { style: s.notice }, message),
        bottomNav);
    }
    if (tab === 'poi') {
      const admin = state.email === 'admin@tupiki.local';
      const items = (state.poi ?? []).filter(p => admin || p.owner_id === Number(state.id));
      return h(View, { style: [s.screen, { paddingTop: insets.top }] },
        h(PoiList, { items, admin, baseUrl, token: client.token, onEdit: p => { setEditingPoi(p); setTab('create'); }, onDelete: p => apply('poi.delete', p),
          onResubmit: p => apply('poi.resubmit', p), onApprove: p => apply('poi.approve', p), onReject: p => apply('poi.reject', p) }),
        bottomNav);
    }
  }
  return h(View, { style: [s.screen, { paddingTop: insets.top }] }, h(ScrollView, { contentContainerStyle: s.content, keyboardShouldPersistTaps: 'handled' },
    h(Text, { style: s.badge }, `ТУПИКИ · ВЕРСИЯ ${playerVersion}`), h(Text, { style: s.title }, 'Приключение\nрядом.'),
    h(Text, { style: s.text }, 'Первая проверка встреч и боя. Карта и фоновые прогулки ещё в разработке.'),
    h(Text, { style: s.notice, accessibilityLiveRegion: 'polite' }, message), ...sections,
    ...journal.map((line, i) => h(Text, { key: `log-${i}`, style: s.text }, line))));
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0d1714' }, content: { padding: 22, gap: 12 },
  badge: { color: '#bcdf91', letterSpacing: 2, fontSize: 11, marginTop: 22 },
  title: { color: '#eef4ed', fontSize: 42, fontWeight: '700', marginBottom: 12 },
  card: { backgroundColor: '#203229', borderWidth: 1, borderColor: '#3a5140', borderRadius: 16, padding: 18, gap: 12 },
  cardTitle: { color: '#eef4ed', fontSize: 20, fontWeight: '600' }, text: { color: '#b3c6b9', fontSize: 15, lineHeight: 23 },
  input: { color: '#eef4ed', backgroundColor: '#0d1714', borderRadius: 8, padding: 12, fontSize: 16 },
  button: { backgroundColor: '#bcdf91', padding: 15, borderRadius: 9, marginVertical: 3 },
  secondary: { backgroundColor: '#304638' }, buttonText: { color: '#172415', textAlign: 'center', fontWeight: '600' },
  secondaryText: { color: '#eef4ed' }, disabled: { opacity: 0.5 }, notice: { color: '#f1cc8c', lineHeight: 22 },
  battleNotice: { position: 'absolute', top: 6, alignSelf: 'center', backgroundColor: 'rgba(13,23,20,0.85)', paddingHorizontal: 10, borderRadius: 6, zIndex: 10 },
  bottomNav: { flexDirection: 'row', backgroundColor: '#14201a', borderTopWidth: 1, borderColor: '#3a5140' },
  navBtn: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  navActive: { backgroundColor: '#203229' },
  navText: { color: '#eef4ed', fontSize: 13, fontWeight: '600' },
  mapNotice: { position: 'absolute', top: 40, alignSelf: 'center', color: '#f1cc8c', backgroundColor: 'rgba(13,23,20,0.8)', paddingHorizontal: 10, borderRadius: 6 },
  fab: { position: 'absolute', right: 16, bottom: 96, width: 56, height: 56, borderRadius: 28, backgroundColor: '#bcdf91', alignItems: 'center', justifyContent: 'center', elevation: 4 },
  fabText: { color: '#172415', fontSize: 32, fontWeight: '700', lineHeight: 36 },
});
