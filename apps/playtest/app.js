const $ = id => document.getElementById(id);
const deviceKey = localStorage.getItem('tupiki.device') ?? [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2, '0')).join('');
localStorage.setItem('tupiki.device', deviceKey);
let token = sessionStorage.getItem('tupiki.token'), state, catalog, busy = false;
let position = { lat: 59.9386, lon: 30.3141 };
async function api(path, data) {
  const response = await fetch(`/api/${path}`, { method: data ? 'POST' : 'GET', headers: {
    ...(data ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: data ? JSON.stringify(data) : undefined });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) { token = null; sessionStorage.removeItem('tupiki.token'); $('auth').hidden = false; $('game').hidden = true; }
    const error = new Error(result.message); error.status = response.status; throw error;
  }
  return result;
}
async function run(fn) {
  if (busy) return; busy = true; $('notice').textContent = '';
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  try { await fn(); } catch (e) { $('notice').textContent = e.message; }
  finally { busy = false; document.querySelectorAll('button').forEach(b => b.disabled = false); }
}
function writeLog(text) { const li = document.createElement('li'); li.textContent = text; $('log').prepend(li); while ($('log').children.length > 20) $('log').lastChild.remove(); }
async function command(kind, payload) {
  const key = `tupiki.pending.${state.id}`;
  if (localStorage.getItem(key)) throw new Error('Сначала повторите отправку сохранённой операции.');
  const request = { kind, payload, requestId: crypto.randomUUID() };
  // Persist before sending; a retry uses the exact same ID and body.
  localStorage.setItem(key, JSON.stringify(request));
  return flush(key, request);
}
async function flush(key, request) {
  let response;
  try { response = await api('command', request); }
  catch (error) {
    if (error.status >= 400 && error.status < 500 && ![401, 429].includes(error.status)) localStorage.removeItem(key);
    throw error;
  }
  state = response.state; render();
  localStorage.removeItem(key);
  state = await api('state');
  for (const line of response.event.log ?? []) writeLog(line);
  if (response.event.outcome) writeLog(`Исход: ${response.event.outcome}. Опыт игроку: ${response.event.reward?.playerXp ?? 0}.`);
  render(); return response;
}
function button(text, fn, className = '') { const b = document.createElement('button'); b.textContent = text; b.className = className; b.onclick = () => run(fn); return b; }
function card(title, text) { const e = document.createElement('div'); e.className = 'card'; const h = document.createElement('h3'); h.textContent = title; const p = document.createElement('p'); p.textContent = text; e.append(h, p); return e; }
function render() {
  $('auth').hidden = Boolean(token); $('game').hidden = !token;
  $('profile').textContent = `${state.name} · #${state.id}`;
  $('summary').textContent = `Уровень ${state.level} · XP ${state.xp} · Пройдено ${Math.round(state.distance)} м · Шары ${state.inventory.ITEM_POKE_BALL ?? 0}`;
  $('starters').replaceChildren(); $('collection').replaceChildren(); $('encounters').replaceChildren(); $('battle').replaceChildren();
  $('world').hidden = !state.monsters.length || Boolean(state.activeBattle);
  $('battle').hidden = !state.activeBattle;
  $('position').textContent = `${position.lat.toFixed(5)}, ${position.lon.toFixed(5)} · тестовая позиция меняется кнопкой прогулки`;
  if (!state.monsters.length) for (const s of catalog.starters) {
    const c = card(s.name_en, 'Уровень 5 · ваш первый спутник');
    c.append(button('Выбрать', () => command('starter.choose', { species: s.symbol }))); $('starters').append(c);
  }
  if (state.battleOnAnotherDevice) $('notice').textContent = 'Незавершённый бой остался на другом телефоне. Здесь его продолжить нельзя.';
  for (const m of state.monsters) {
    const c = card(`${m.name}${m.id === state.buddyId ? ' ♡' : ''}`, `Ур. ${m.level} · HP ${m.hp}/${m.stats.hp} · XP ${m.xp}`);
    c.append(button('Бадди', () => command('buddy.set', { id: m.id }), 'secondary')); $('collection').append(c);
  }
  for (const e of state.encounters) {
    const c = card(e.monster.name, `Уровень ${e.monster.level}`);
    c.append(button('В бой', () => command('battle.start', { encounterId: e.id, monsterId: state.monsters.find(m => state.team.includes(m.id) && m.hp > 0)?.id, position })));
    $('encounters').append(c);
  }
  if (!state.encounters.length) $('encounters').textContent = 'Пока никого. Попробуйте поискать или сменить позицию.';
  const b = state.activeBattle;
  if (b) {
    localStorage.setItem(`tupiki.battle.${state.id}`, JSON.stringify(b));
    const active = b.team.find(m => m.id === b.activeId);
    $('battle').append(card(`Раунд ${b.round}`, `${active.name}: ${active.hp}/${active.stats.hp} HP · ${b.wild.name}: ${b.wild.hp}/${b.wild.stats.hp} HP`));
    const send = action => command('battle.action', { battleId: b.id, round: b.round, ...action });
    if (active.hp > 0) {
      let moves = active.activeMoves.filter(m => m === active.freeMove || active.pp[m] > 0);
      if (!moves.length) moves = [active.freeMove];
      for (const move of moves) {
        const label = `${catalog.moves[move].name_en} · ${move === active.freeMove ? '∞' : active.pp[move]}${catalog.supportedMoves.includes(move) ? '' : ' (позже)'}`;
        $('battle').append(button(label, () => send({ kind: 'move', move })));
      }
      $('battle').append(button('Бросить Poké Ball', () => send({ kind: 'capture', item: 'ITEM_POKE_BALL' })), button('Сбежать', () => send({ kind: 'flee' }), 'secondary'));
    }
    for (const m of b.team.filter(m => m.hp > 0 && m.id !== b.activeId)) $('battle').append(button(`Замена: ${m.name}`, () => send({ kind: 'switch', monsterId: m.id }), 'secondary'));
  } else if (!state.battleOnAnotherDevice) localStorage.removeItem(`tupiki.battle.${state.id}`);
}
$('auth-form').onsubmit = event => {
  event.preventDefault(); const form = new FormData(event.target), mode = event.submitter.value;
  run(async () => { const response = await api(mode, { ...Object.fromEntries(form), deviceKey }); token = response.token; sessionStorage.setItem('tupiki.token', token); state = await api('state'); render(); });
};
$('logout').onclick = () => { token = null; sessionStorage.removeItem('tupiki.token'); $('auth').hidden = false; $('game').hidden = true; };
$('retry').onclick = () => run(async () => {
  const key = `tupiki.pending.${state.id}`, pending = localStorage.getItem(key);
  if (pending) await flush(key, JSON.parse(pending));
  else { state = await api('state'); render(); }
});
$('refresh').onclick = () => run(async () => { state = await api('state'); render(); });
$('search').onclick = () => run(async () => {
  const angle = Math.random() * Math.PI * 2, metres = Math.sqrt(Math.random()) * 49;
  const candidate = { lat: position.lat + Math.cos(angle) * metres / 111195, lon: position.lon + Math.sin(angle) * metres / (111195 * Math.cos(position.lat * Math.PI / 180)) };
  const r = await command('world.spawn', { position, candidate });
  if (!r.event.spawned) writeLog(`Встреча не появилась: ${r.event.reason}.`);
});
$('step').onclick = () => run(async () => {
  const before = { ...position }; position = { ...position, lat: position.lat + 100.01 / 111195 };
  await command('walk.sync', { sequence: state.walkNextSequence, points: [before, position] });
});
$('gps').onclick = () => run(async () => {
  const p = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000 }));
  position = { lat: p.coords.latitude, lon: p.coords.longitude }; render();
});
await run(async () => { catalog = await api('catalog'); if (token) { state = await api('state'); render(); } });
