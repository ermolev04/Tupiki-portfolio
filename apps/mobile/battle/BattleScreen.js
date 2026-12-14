import React, { useEffect, useRef, useState } from 'react';
import { Animated, View, Text, Image, Pressable, StyleSheet, Dimensions, PixelRatio } from 'react-native';
import { spriteOf } from './sprites';
import { hasItemEffect } from '../../../packages/core/items.mjs';
import { simulateAutoBattle } from '../../../packages/core/auto.mjs';
import { audio } from '../audio.js';

const h = React.createElement;
const W = Dimensions.get('window').width;
const H = Dimensions.get('window').height;
const FRAME_W = Math.min(W, H * 1.5);
const S = FRAME_W / 1920;
const density = PixelRatio.get();
const spritePx = 64 * Math.max(2, Math.round(512 * S * density / 64));
const SPR = spritePx / density;
const A = {
  bg: require('../assets/placeholder.png'), textbox: require('../assets/placeholder.png'),
  boxPlayer: require('../assets/placeholder.png'), boxFoe: require('../assets/placeholder.png'),
  btn: { fight: require('../assets/placeholder.png'), bag: require('../assets/placeholder.png'),
    team: require('../assets/placeholder.png'), run: require('../assets/placeholder.png') },
  hp: { green: require('../assets/placeholder.png'), yellow: require('../assets/placeholder.png'), red: require('../assets/placeholder.png') },
  exp: require('../assets/placeholder.png'),
};
const pct = m => Math.max(0, Math.min(1, m.hp / m.stats.hp));
const hpKind = pct => (pct > 0.5 ? 'green' : pct > 0.2 ? 'yellow' : 'red');
const place = (x, y, w, ht) => ({ position: 'absolute', left: x * S, top: y * S, width: w * S, height: ht * S });
function PixelText({ x, y, children, align = 'left', width, right, color = '#202020', size = 64 }) {
  const style = { position: 'absolute', top: y * S, ...(right !== undefined ? { right: right * S } : { left: x * S }),
    fontSize: size * S, lineHeight: size * S, color, textAlign: align, includeFontPadding: false,
    ...(width !== undefined ? { width: width * S } : {}) };
  return h(Text, { style, numberOfLines: 1 }, children);
}
function HpTiles({ p, x, y }) {
  const [shown, setShown] = useState(p);
  useEffect(() => {
    const value = new Animated.Value(shown);
    const subscription = value.addListener(({ value: current }) => setShown(current));
    const animation = Animated.timing(value, { toValue: p, duration: 400, useNativeDriver: false });
    animation.start();
    return () => { animation.stop(); value.removeListener(subscription); };
  }, [p]);
  const n = Math.round(shown * 24);
  return h(View, { style: { position: 'absolute', left: x * S, top: y * S, flexDirection: 'row' } },
    Array.from({ length: 24 }, (_, i) => h(View, { key: i, style: { width: 16 * S, height: 24 * S } },
      h(Image, { source: A.hp[hpKind(shown)], style: { width: '100%', height: '100%', opacity: i < n ? 1 : 0.18 } }))));
}
function ExpTiles({ xpPct }) {
  const n = Math.round((xpPct ?? 0) * 32);
  return h(View, { style: { position: 'absolute', left: 1284 * S, top: 856 * S, flexDirection: 'row' } },
    Array.from({ length: 32 }, (_, i) => h(View, { key: i, style: { width: 16 * S, height: 16 * S } },
      h(Image, { source: A.exp, style: { width: '100%', height: '100%', opacity: i < n ? 1 : 0.18 } }))));
}
function UnitBoxes({ me, wild }) {
  return h(React.Fragment, null,
    h(Image, { source: A.boxFoe, style: place(104, 128, 801, 232) }), h(Image, { source: A.boxPlayer, style: place(1008, 592, 831, 296) }),
    h(PixelText, { x: 157, y: 167, width: 700 }, wild.name), h(PixelText, { x: 749, y: 167, width: 220 }, String(wild.level)),
    h(PixelText, { x: 1133, y: 631, width: 700 }, me.name), h(PixelText, { x: 1726, y: 632, width: 220 }, String(me.level)),
    h(HpTiles, { p: pct(wild), x: 416, y: 264 }), h(HpTiles, { p: pct(me), x: 1392, y: 728 }), h(ExpTiles, { xpPct: me.xpPct }),
    h(PixelText, { x: 1566, y: 775, right: 1920 - 1610, width: 160, align: 'right' }, String(Math.max(0, Math.ceil(me.hp)))),
    h(PixelText, { x: 1630, y: 775 }, '/'),
    h(PixelText, { x: 1726, y: 775, right: 1920 - 1770, width: 200, align: 'right' }, String(me.stats.hp)));
}
function CommandButton({ kind, onPick }) {
  const coords = { fight: [960, 896], bag: [1440, 896], team: [960, 1088], run: [1440, 1088] }[kind];
  return h(Pressable, { onPress: () => { audio.effect('select').catch(() => {}); onPick(kind); }, style: place(coords[0], coords[1], 480, 192) },
    h(Image, { source: A.btn[kind], style: { width: '100%', height: '100%' } }));
}
function SubMenu({ children }) {
  return h(View, { style: { position: 'absolute', left: 960 * S, top: 896 * S, width: 960 * S, height: 384 * S, padding: 12 * S } },
    h(View, { style: { flex: 1, backgroundColor: '#f8f8e8', borderWidth: 5 * S, borderColor: '#485038', borderRadius: 16 * S,
      flexDirection: 'row', flexWrap: 'wrap', padding: 16 * S, shadowColor: '#a0a888', shadowOffset: { width: 6 * S, height: 6 * S },
      shadowOpacity: 1, shadowRadius: 0, elevation: 3 } }, children));
}
function MovesMenu({ mon, catalog, onPick }) {
  const usable = mon.activeMoves.filter(mv => mv === mon.freeMove || (mon.pp[mv] ?? 0) > 0);
  if (!usable.length) usable.push(mon.freeMove);
  return h(SubMenu, null, usable.map(mv => h(Pressable, { key: mv, onPress: () => onPick(mv), style: st.subCell },
    h(Text, { style: st.subText, numberOfLines: 1, adjustsFontSizeToFit: true },
      `${catalog?.moves?.[mv]?.name_en ?? mv}${mv === mon.freeMove ? '  ∞' : '  ' + (mon.pp[mv] ?? 0) + 'PP'}`))),
    h(Pressable, { onPress: () => onPick(null), style: st.subCell }, h(Text, { style: st.subText }, 'CANCEL')));
}
function BagMenu({ inventory, catalog, battle, onPick }) {
  const [item, setItem] = useState(null), [monsterId, setMonsterId] = useState(null);
  const balls = new Set(['ITEM_POKE_BALL', 'ITEM_GREAT_BALL', 'ITEM_ULTRA_BALL']);
  const singlePp = new Set(['ITEM_ETHER', 'ITEM_MAX_ETHER', 'ITEM_LEPPA_BERRY']);
  const cancel = h(Pressable, { onPress: () => item ? setItem(null) : onPick(null), style: st.subCell }, h(Text, { style: st.subText }, 'CANCEL'));
  if (item && !balls.has(item) && !monsterId) return h(SubMenu, null, battle.team.map(m => h(Pressable, { key: m.id, style: st.subCell,
    onPress: () => singlePp.has(item) ? setMonsterId(m.id) : onPick({ kind: 'item', item, monsterId: m.id }) },
    h(Text, { style: st.subText }, `${m.name} ${m.hp}/${m.stats.hp}`))), cancel);
  if (item && monsterId && singlePp.has(item)) {
    const monster = battle.team.find(m => m.id === monsterId);
    return h(SubMenu, null, monster.learned.map(move => h(Pressable, { key: move, style: st.subCell,
      onPress: () => onPick({ kind: 'item', item, monsterId, move }) }, h(Text, { style: st.subText }, catalog?.moves?.[move]?.name_en ?? move))), cancel);
  }
  const items = Object.keys(inventory ?? {}).filter(key => inventory[key] > 0 && ((!battle.pvp && balls.has(key)) || (hasItemEffect(key) && catalog?.items?.[key]?.battleUsage)));
  return h(SubMenu, null, items.map(key => h(Pressable, { key, style: st.subCell, onPress: () => balls.has(key) ? onPick({ kind: 'capture', item: key }) : setItem(key) },
    h(Text, { style: st.subText, numberOfLines: 1, adjustsFontSizeToFit: true }, `${catalog?.items?.[key]?.english ?? key}  ×${inventory[key]}`))), cancel);
}
function TeamMenu({ battle, onPick }) {
  const others = battle.team.filter(m => m.id !== battle.activeId && m.hp > 0);
  return h(SubMenu, null, others.map(m => h(Pressable, { key: m.id, onPress: () => onPick(m.id), style: st.subCell },
    h(Text, { style: st.subText, numberOfLines: 1, adjustsFontSizeToFit: true }, `${m.name}  ${Math.max(0, Math.ceil(m.hp))}/${m.stats.hp}`))),
    h(Pressable, { onPress: () => onPick(null), style: st.subCell }, h(Text, { style: st.subText }, 'CANCEL')));
}
export default function BattleScreen({ battle, catalog, inventory, busy, playerLevel = 1, log, roundFx, finale, onAction, onAuto, onFinish }) {
  const [mode, setMode] = useState('menu'), [capturing, setCapturing] = useState(false), [autoRunning, setAutoRunning] = useState(false);
  const [fxLines, setFxLines] = useState(null), [animating, setAnimating] = useState(false);
  const wildX = useRef(new Animated.Value(0)).current, playerX = useRef(new Animated.Value(0)).current;
  const wildOpacity = useRef(new Animated.Value(1)).current, playerOpacity = useRef(new Animated.Value(1)).current;
  const ball = useRef(new Animated.Value(0)).current, previous = useRef({ me: battle.team.find(m => m.id === battle.activeId).hp, wild: battle.wild.hp });
  const played = useRef(`${battle.id}:${battle.round}`);
  const me = battle.team.find(m => m.id === battle.activeId), wild = battle.wild;
  const front = spriteOf(wild.species).front, back = spriteOf(me.species).back ?? spriteOf(me.species).front;
  const lastLines = fxLines ?? (log ?? []).slice(0, 3);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const lunge = (attackerX, defenderOpacity, direction) => {
    audio.effect('hit').catch(() => {});
    Animated.sequence([Animated.timing(attackerX, { toValue: direction * 90 * S, duration: 120, useNativeDriver: true }),
      Animated.spring(attackerX, { toValue: 0, useNativeDriver: true })]).start();
    Animated.sequence([Animated.timing(defenderOpacity, { toValue: 0.2, duration: 80, useNativeDriver: true }),
      Animated.timing(defenderOpacity, { toValue: 1, duration: 80, useNativeDriver: true }), Animated.timing(defenderOpacity, { toValue: 0.2, duration: 80, useNativeDriver: true }),
      Animated.timing(defenderOpacity, { toValue: 1, duration: 80, useNativeDriver: true })]).start();
  };
  // Пошаговый показ раунда: действия сторон по очереди, затем общие строки; при финале — переход к результату.
  useEffect(() => {
    const marker = `${battle.id}:${battle.round}`;
    if (played.current === marker) return;
    played.current = marker;
    const lines = roundFx?.log ?? [];
    if (!lines.length) return;
    let cancelled = false;
    (async () => {
      setAnimating(true);
      const foeName = wild.name, myNames = new Set(battle.team.map(m => m.name));
      const sideOf = line => line.startsWith(foeName + ':') ? 'foe'
        : [...myNames].some(name => line.startsWith(name + ':')) ? 'me' : 'common';
      const steps = [];
      for (const line of lines) {
        const side = sideOf(line), last = steps[steps.length - 1];
        if (last && last.side === side) last.lines.push(line); else steps.push({ side, lines: [line] });
      }
      if (lines.length > 10) { // длинный лог (автобой) — без построчной анимации
        setFxLines(lines.slice(-3));
        await wait(1000);
      } else {
        for (const step of steps) {
          if (cancelled) return;
          setFxLines(step.lines.slice(-3));
          if (step.side === 'me') lunge(playerX, wildOpacity, 1);
          else if (step.side === 'foe') lunge(wildX, playerOpacity, -1);
          else audio.effect('click').catch(() => {});
          await wait(step.side === 'common' ? 750 : 1100);
        }
      }
      if (cancelled) return;
      setFxLines(null); setAnimating(false);
      if (finale) { await wait(1400); if (!cancelled) onFinish?.(); }
    })();
    return () => { cancelled = true; };
  }, [battle.round]);
  useEffect(() => {
    const old = previous.current, current = { me: me.hp, wild: wild.hp };
    if (roundFx?.log?.length) { // анимацию ходов делает пошаговый плейлист
      if (current.me === 0 || current.wild === 0) audio.effect('faint').catch(() => {});
    } else {
      if (current.wild < old.wild) lunge(playerX, wildOpacity, 1);
      if (current.me < old.me) lunge(wildX, playerOpacity, -1);
      if (current.me === 0 || current.wild === 0) audio.effect('faint').catch(() => {});
    }
    previous.current = current;
  }, [battle.round]);
  const act = async payload => {
    setMode('menu');
    if (payload.kind === 'capture') {
      setCapturing(true); ball.setValue(0); audio.effect('ball').catch(() => {});
      await new Promise(resolve => Animated.timing(ball, { toValue: 1, duration: 1100, useNativeDriver: true }).start(resolve));
      try { await onAction(payload); } finally { setCapturing(false); }
    } else onAction(payload);
  };
  const runAuto = async () => {
    setAutoRunning(true);
    try { await new Promise(resolve => setTimeout(resolve, 60));
      const result = simulateAutoBattle(battle, inventory, catalog, { battle: catalog.battleConfig });
      await onAuto(result.battle);
    } finally { setAutoRunning(false); }
  };
  let commands = h(React.Fragment, null,
    h(CommandButton, { kind: 'fight', onPick: () => setMode('moves') }), h(CommandButton, { kind: 'bag', onPick: () => setMode('bag') }),
    h(CommandButton, { kind: 'team', onPick: () => setMode('team') }), h(CommandButton, { kind: 'run', onPick: () => act({ kind: 'flee' }) }));
  if (mode === 'moves') commands = h(MovesMenu, { mon: me, catalog, onPick: mv => mv ? act({ kind: 'move', move: mv }) : setMode('menu') });
  else if (mode === 'bag') commands = h(BagMenu, { inventory, catalog, battle, onPick: payload => payload ? act(payload) : setMode('menu') });
  else if (mode === 'team') commands = h(TeamMenu, { battle, onPick: id => id ? act({ kind: 'switch', monsterId: id }) : setMode('menu') });
  if (capturing || autoRunning || animating || finale || (busy && battle.pvp)) commands = null;
  const ballStyle = { position: 'absolute', width: 58 * S, height: 58 * S, borderRadius: 29 * S, backgroundColor: '#e84b4b', borderWidth: 4 * S, borderColor: '#f4f1df',
    left: ball.interpolate({ inputRange: [0, 1], outputRange: [420 * S, 1310 * S] }), top: ball.interpolate({ inputRange: [0, 0.6, 1], outputRange: [730 * S, 180 * S, 380 * S] }),
    transform: [{ rotate: ball.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '720deg'] }) }] };
  return h(View, { style: st.scene }, h(View, { style: [st.frame, { width: FRAME_W, height: 1280 * S }] },
    h(Image, { source: A.bg, style: place(0, 0, 1920, 896) }),
    h(Animated.Image, { source: front, style: { position: 'absolute', left: (1380 * S - SPR / 2), top: 600 * S - SPR, width: SPR, height: SPR,
      opacity: wildOpacity, transform: [{ translateX: wildX }] } }),
    h(Animated.Image, { source: back, style: { position: 'absolute', left: 250 * S - SPR * 0.4, top: 896 * S - SPR, width: SPR, height: SPR,
      opacity: playerOpacity, transform: [{ translateX: playerX }] } }),
    h(UnitBoxes, { me, wild }), h(Image, { source: A.textbox, style: place(0, 896, 1920, 384) }),
    h(Text, { style: { position: 'absolute', left: 60 * S, top: 950 * S, width: 850 * S, color: '#f8f8f8', fontSize: 40 * S, lineHeight: 54 * S, fontWeight: '600' } },
      capturing ? 'Покебол летит…' : autoRunning ? 'Идёт автобой…' : busy ? '…' : lastLines.length ? lastLines.join('\n') : `${battle.pvp ? 'Trainer' : 'Wild'} ${wild.name} wants to battle!`),
    playerLevel >= 10 && !battle.dungeon && !battle.pvp && !capturing && !autoRunning && !animating && !finale ? h(Pressable, { style: [st.auto, { opacity: busy ? 0.5 : 1 }], disabled: busy, onPress: runAuto },
      h(Text, { style: st.autoText }, 'AUTO')) : null,
    capturing ? h(Animated.View, { style: ballStyle }, h(View, { style: st.ballLine }), h(View, { style: st.ballCenter })) : null,
    commands));
}
const st = StyleSheet.create({
  scene: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }, frame: { overflow: 'hidden' },
  subCell: { width: '50%', paddingHorizontal: 12 * S, paddingVertical: 8 * S, justifyContent: 'center' },
  subText: { color: '#202020', fontSize: 36 * S, fontWeight: '700', flexShrink: 1 },
  auto: { position: 'absolute', left: 60 * S, top: 810 * S, backgroundColor: '#bcdf91', borderRadius: 8 * S, padding: 12 * S },
  autoText: { color: '#172415', fontSize: 36 * S, fontWeight: '700' },
  ballLine: { position: 'absolute', left: 0, right: 0, top: '48%', height: 6 * S, backgroundColor: '#202020' },
  ballCenter: { position: 'absolute', left: '35%', top: '35%', width: '30%', height: '30%', borderRadius: 20, backgroundColor: '#f4f1df', borderWidth: 2 * S, borderColor: '#202020' },
});
