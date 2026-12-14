const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const clone = value => JSON.parse(JSON.stringify(value));
const categories = { local: 'Подходящий · 80%', neutral: 'Нейтральный · 15%', foreign: 'Неподходящий · 5%' };
const categoryChance = { local: 0.8, neutral: 0.15, foreign: 0.05 };
let data = { poi: [], logs: [], catalog: [], zones: [], globalPools: null };
let currentZoneId = null, zonePolygon = [], zonePools = { local: [], neutral: [], foreign: [] }, globalPools = null;
let poolCategory = { zone: 'local', global: 'local' }, previewLevel = { zone: 5, global: 5 }, poiMap, poiMarker, zoneMap, zoneLayers, zoneDraft;
let photoData = null, toastTimer, quickKind = 'zone', quickSelected = new Set(), dungeonBosses = [];

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) } });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) $('login').classList.remove('hidden');
    throw new Error(result.message ?? 'Ошибка запроса');
  }
  return result;
}
async function refresh() {
  data = await api('/api/overview');
  globalPools = clone(data.globalPools);
  $('login').classList.add('hidden');
  renderPoi(); renderUsers(); renderPresetOptions(); renderPools('global'); renderZones();
  if (currentZoneId && !data.zones.some(zone => zone.id === currentZoneId)) newZone();
  else if (currentZoneId) selectZone(currentZoneId, false);
  await loadLogs();
}
function toast(message) {
  clearTimeout(toastTimer); $('toast').textContent = message; $('toast').style.display = 'block';
  toastTimer = setTimeout(() => { $('toast').style.display = 'none'; }, 3500);
}
async function mutate(action, payload) {
  try { const result = await api('/api/mutate', { method: 'POST', body: JSON.stringify({ action, payload }) }); await refresh(); toast('Сохранено'); return result; }
  catch (error) { toast(error.message); throw error; }
}

document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(item => item.classList.toggle('active', item === button));
  document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab.id === button.dataset.tab));
  if (button.dataset.tab === 'zones') setTimeout(() => { initZoneMap(); zoneMap.invalidateSize(); }, 50);
}));
$('refresh').onclick = () => refresh().catch(error => toast(error.message));
$('logout').onclick = async () => { await api('/api/logout', { method: 'POST', body: '{}' }); $('login').classList.remove('hidden'); };
$('loginForm').onsubmit = async event => {
  event.preventDefault(); $('loginError').textContent = '';
  try { await api('/api/login', { method: 'POST', body: JSON.stringify({ email: $('loginEmail').value, password: $('loginPassword').value }) }); $('loginPassword').value = ''; await refresh(); }
  catch (error) { $('loginError').textContent = error.message; }
};

function poiCard(poi) {
  const type = poi.type === 'supply' ? 'Покестоп' : 'Данж';
  return `<article class="card">${poi.hasPhoto ? `<img class="photo" src="/poi-photo/${poi.id}" alt="Фото ${esc(poi.name)}">` : ''}
  <h3>${esc(poi.name)}</h3><div class="meta">ID ${esc(poi.public_id)} · ${type}</div><p>${esc(poi.description)}</p><div class="status">${esc(poi.status)}</div>
  <div class="actions"><button data-poi-action="edit" data-id="${poi.id}">Изменить</button>
  ${poi.status === 'pending' ? `<button data-poi-action="approve" data-id="${poi.id}">Принять</button><button data-poi-action="reject" data-id="${poi.id}">Отклонить</button>` : ''}
  <button class="danger" data-poi-action="delete" data-id="${poi.id}">Удалить</button></div></article>`;
}
function renderPoi() {
  const pointQuery = $('pointSearch').value.trim().toLowerCase();
  const requestQuery = $('requestSearch').value.trim().toLowerCase();
  const filter = $('requestFilter').value;
  const matches = (poi, query) => !query || poi.name.toLowerCase().includes(query) || poi.public_id?.includes(query);
  $('pointList').innerHTML = data.poi.filter(poi => poi.status === 'approved' && matches(poi, pointQuery)).map(poiCard).join('') || '<p>Точки не найдены.</p>';
  $('requestList').innerHTML = data.poi.filter(poi => (filter === 'all' || poi.status === filter) && matches(poi, requestQuery)).map(poiCard).join('') || '<p>Заявки не найдены.</p>';
}
$('pointSearch').oninput = renderPoi; $('requestSearch').oninput = renderPoi; $('requestFilter').onchange = renderPoi;
for (const id of ['pointList', 'requestList']) $(id).addEventListener('click', async event => {
  const button = event.target.closest('[data-poi-action]'); if (!button) return;
  const poi = data.poi.find(item => item.id === button.dataset.id), action = button.dataset.poiAction;
  if (action === 'edit') return openPoi(poi);
  if (action === 'delete' && !confirm(`Удалить «${poi.name}»?`)) return;
  await mutate(`poi.${action}`, { id: poi.id });
});

function initPoiMap() {
  if (poiMap) return;
  poiMap = L.map('poiMap').setView([59.9386, 30.3141], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(poiMap);
  poiMap.on('click', event => {
    $('poiLat').value = event.latlng.lat.toFixed(6); $('poiLon').value = event.latlng.lng.toFixed(6);
    if (poiMarker) poiMarker.setLatLng(event.latlng); else poiMarker = L.marker(event.latlng).addTo(poiMap);
  });
}
function openPoi(poi = null) {
  $('poiFormTitle').textContent = poi ? `Изменить · ${poi.public_id}` : 'Поставить новую точку';
  $('poiId').value = poi?.id ?? ''; $('poiName').value = poi?.name ?? ''; $('poiType').value = poi?.type ?? 'supply';
  $('poiDescription').value = poi?.description ?? ''; $('poiLat').value = poi?.lat ?? ''; $('poiLon').value = poi?.lon ?? '';
  $('poiPhoto').value = ''; photoData = null; dungeonBosses = clone(poi?.dungeonConfig?.bosses ?? []);
  $('poiPreview').classList.toggle('hidden', !poi?.hasPhoto); $('poiPreview').src = poi?.hasPhoto ? `/poi-photo/${poi.id}` : '';
  renderDungeonEditor(); $('poiDialog').showModal(); initPoiMap();
  setTimeout(() => {
    poiMap.invalidateSize();
    if (poi) { const point = [poi.lat, poi.lon]; poiMap.setView(point, 16); if (poiMarker) poiMarker.setLatLng(point); else poiMarker = L.marker(point).addTo(poiMap); }
  }, 50);
}
$('newPoi').onclick = () => openPoi(); $('closePoi').onclick = () => $('poiDialog').close();
$('poiType').onchange = renderDungeonEditor;
$('poiPhoto').onchange = () => {
  const file = $('poiPhoto').files[0]; if (!file) return;
  if (file.size > 8_000_000) { $('poiPhoto').value = ''; return toast('Фотография больше 8 МБ'); }
  const reader = new FileReader(); reader.onload = () => { photoData = reader.result; $('poiPreview').src = photoData; $('poiPreview').classList.remove('hidden'); }; reader.readAsDataURL(file);
};
$('poiForm').onsubmit = async event => {
  event.preventDefault();
  const id = $('poiId').value;
  if (!id && !photoData) return toast('Для новой точки нужна фотография');
  const payload = { id: id || undefined, name: $('poiName').value, description: $('poiDescription').value, type: $('poiType').value,
    position: { lat: Number($('poiLat').value), lon: Number($('poiLon').value) }, photo: photoData,
    dungeon: $('poiType').value === 'dungeon' ? { bosses: dungeonBosses } : undefined };
  await mutate(id ? 'poi.edit' : 'poi.createApproved', payload); $('poiDialog').close();
};

function renderDungeonEditor() {
  const enabled = $('poiType').value === 'dungeon';
  $('dungeonEditor').classList.toggle('hidden', !enabled);
  if (!enabled) return;
  $('bossList').innerHTML = dungeonBosses.map((boss, bossIndex) => `<article class="bossCard"><div class="toolbar"><strong>Босс ${bossIndex + 1}</strong><span><button type="button" data-move-boss="${bossIndex}" data-direction="-1">↑</button><button type="button" data-move-boss="${bossIndex}" data-direction="1">↓</button><button type="button" class="danger" data-remove-boss="${bossIndex}">Удалить</button></span></div>
  <div class="bossSpecies"><img src="/icons/${boss.species.toLowerCase().replace(/^species_/, '')}.png" alt=""><select data-boss-index="${bossIndex}" data-boss-field="species">${data.catalog.map(item => `<option value="${item.symbol}" ${item.symbol === boss.species ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div>
  <div class="formGrid"><label>Мин. уровень босса<input type="number" min="1" max="100" value="${boss.minLevel}" data-boss-index="${bossIndex}" data-boss-field="minLevel"></label><label>Усиление характеристик<input type="number" min="1" max="20" step="0.05" value="${boss.statMultiplier}" data-boss-index="${bossIndex}" data-boss-field="statMultiplier"></label></div>
  <label>Поведение<select data-boss-index="${bossIndex}" data-boss-field="aiProfile">${['balanced','aggressor','controller','tank','gambler','support'].map(profile => `<option value="${profile}" ${profile === (boss.aiProfile ?? 'balanced') ? 'selected' : ''}>${profile}</option>`).join('')}</select></label>
  <label>Пулл атак (пусто — обычные изученные)<select multiple size="5" data-boss-index="${bossIndex}" data-boss-field="movePool">${data.moves.map(move => `<option value="${move.symbol}" ${(boss.movePool ?? []).includes(move.symbol) ? 'selected' : ''}>${esc(move.name)}</option>`).join('')}</select></label>
  <h4>Возможные награды</h4>${boss.loot.map((loot, lootIndex) => `<div class="lootRow"><select data-boss-index="${bossIndex}" data-loot-index="${lootIndex}" data-loot-field="item">${data.items.map(item => `<option value="${item.symbol}" ${item.symbol === loot.item ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select><input type="number" min="1" max="999" value="${loot.min}" title="Минимум" data-boss-index="${bossIndex}" data-loot-index="${lootIndex}" data-loot-field="min"><input type="number" min="1" max="999" value="${loot.max}" title="Максимум" data-boss-index="${bossIndex}" data-loot-index="${lootIndex}" data-loot-field="max"><input type="number" min="0.0001" step="any" value="${loot.weight}" title="Вес" data-boss-index="${bossIndex}" data-loot-index="${lootIndex}" data-loot-field="weight"><button type="button" data-remove-loot="${bossIndex}" data-loot-index="${lootIndex}">×</button></div>`).join('')}
  <button type="button" data-add-loot="${bossIndex}">Добавить награду</button></article>`).join('');
}
$('addBoss').onclick = () => {
  dungeonBosses.push({ species: data.catalog[0].symbol, minLevel: 5, statMultiplier: 1.2, aiProfile: 'balanced', movePool: [],
    loot: [{ item: 'ITEM_POKE_BALL', min: 1, max: 3, weight: 1 }] }); renderDungeonEditor();
};
$('bossList').addEventListener('click', event => {
  const removeBoss = event.target.closest('[data-remove-boss]'), moveBoss = event.target.closest('[data-move-boss]');
  const addLoot = event.target.closest('[data-add-loot]'), removeLoot = event.target.closest('[data-remove-loot]');
  if (removeBoss) { dungeonBosses.splice(Number(removeBoss.dataset.removeBoss), 1); renderDungeonEditor(); }
  if (moveBoss) { const from = Number(moveBoss.dataset.moveBoss), to = from + Number(moveBoss.dataset.direction);
    if (to >= 0 && to < dungeonBosses.length) [dungeonBosses[from], dungeonBosses[to]] = [dungeonBosses[to], dungeonBosses[from]]; renderDungeonEditor(); }
  if (addLoot) { dungeonBosses[Number(addLoot.dataset.addLoot)].loot.push({ item: 'ITEM_POKE_BALL', min: 1, max: 1, weight: 1 }); renderDungeonEditor(); }
  if (removeLoot) { dungeonBosses[Number(removeLoot.dataset.removeLoot)].loot.splice(Number(removeLoot.dataset.lootIndex), 1); renderDungeonEditor(); }
});
$('bossList').addEventListener('change', event => {
  const bossInput = event.target.closest('[data-boss-field]'), lootInput = event.target.closest('[data-loot-field]');
  if (bossInput) { const boss = dungeonBosses[Number(bossInput.dataset.bossIndex)], field = bossInput.dataset.bossField;
    boss[field] = field === 'movePool' ? [...bossInput.selectedOptions].map(option => option.value)
      : ['minLevel', 'statMultiplier'].includes(field) ? Number(bossInput.value) : bossInput.value; renderDungeonEditor(); }
  if (lootInput) { const loot = dungeonBosses[Number(lootInput.dataset.bossIndex)].loot[Number(lootInput.dataset.lootIndex)], field = lootInput.dataset.lootField;
    loot[field] = ['min', 'max', 'weight'].includes(field) ? Number(lootInput.value) : lootInput.value; }
});

function poolEditorHtml(kind) {
  const pools = kind === 'global' ? globalPools : zonePools;
  if (!pools) return '<p>Сначала создайте территорию.</p>';
  const category = poolCategory[kind], entries = pools[category];
  const level = Math.max(1, Math.min(100, Number(previewLevel[kind]) || 1));
  const available = entry => entry.enabled && level >= entry.minLevel && level <= entry.maxLevel;
  const total = entries.filter(available).reduce((sum, entry) => sum + Number(entry.weight || 0), 0);
  const percent = value => `${(value * 100).toFixed(4).replace(/\.?0+$/, '')}%`;
  const rows = entries.map((entry, index) => {
    const species = data.catalog.find(item => item.symbol === entry.species);
    const evolution = species?.evolutionLevels.length ? species.evolutionLevels.join(', ') : '—';
    const chance = available(entry) && total > 0 ? Number(entry.weight) / total : 0;
    const resultingLevel = available(entry) ? `${Math.max(entry.minLevel, level - 3)}–${Math.min(entry.maxLevel, level + 3)}` : '—';
    return `<tr class="${available(entry) ? '' : 'unavailable'}"><td class="enabled"><input type="checkbox" data-pool-kind="${kind}" data-index="${index}" data-field="enabled" ${entry.enabled ? 'checked' : ''} title="Может появиться"></td>
    <td><div class="speciesCell"><img class="speciesIcon" src="/icons/${entry.species.toLowerCase().replace(/^species_/, '')}.png" alt=""><select data-pool-kind="${kind}" data-index="${index}" data-field="species">${data.catalog.map(item => `<option value="${item.symbol}" ${item.symbol === entry.species ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div></td>
    <td class="evo">${esc(evolution)}</td><td><input class="level" type="number" min="1" max="100" value="${entry.minLevel}" data-pool-kind="${kind}" data-index="${index}" data-field="minLevel"></td>
    <td><input class="level" type="number" min="1" max="100" value="${entry.maxLevel}" data-pool-kind="${kind}" data-index="${index}" data-field="maxLevel"></td>
    <td><input class="weight" type="number" min="0.0001" step="any" value="${entry.weight}" data-pool-kind="${kind}" data-index="${index}" data-field="weight"></td>
    <td class="chance">${percent(chance)}</td><td class="chance">${percent(chance * categoryChance[category])}</td><td class="chance">${resultingLevel}</td>
    <td><button data-remove-entry="${kind}" data-index="${index}">×</button></td></tr>`;
  }).join('');
  return `<div class="poolTabs">${Object.entries(categories).map(([key, label]) => `<button data-pool-tab="${kind}" data-category="${key}" class="${key === category ? 'active' : ''}">${label}</button>`).join('')}</div>
  <div class="probabilityLevel"><label>Средний уровень отряда<input type="number" min="1" max="100" value="${level}" data-preview-level="${kind}"></label><span>Виды вне своего диапазона получают шанс 0% и не попадают в выбор. Веса остальных пересчитываются.</span></div>
  <table class="poolTable"><thead><tr><th>Вкл.</th><th>Покемон</th><th>Эволюция, ур.</th><th>Мин. ср. ур.</th><th>Макс. ср. ур.</th><th>Вес</th><th>Шанс в категории</th><th>Общий шанс</th><th>Возможный ур.</th><th></th></tr></thead><tbody>${rows}</tbody></table>
  <div class="poolSummary">Сумма весов доступных видов: ${total}</div><div class="toolbar"><button data-add-entry="${kind}">Добавить одного</button><button class="primary" data-quick-entry="${kind}">Быстро выбрать покемонов</button></div>`;
}
function renderPools(kind) {
  const id = kind === 'global' ? 'globalPools' : 'zonePools';
  $(id).innerHTML = poolEditorHtml(kind);
}
for (const id of ['globalPools', 'zonePools']) $(id).addEventListener('click', event => {
  const tab = event.target.closest('[data-pool-tab]'), add = event.target.closest('[data-add-entry]'), remove = event.target.closest('[data-remove-entry]'), quick = event.target.closest('[data-quick-entry]');
  if (tab) { const kind = tab.dataset.poolTab; poolCategory[kind] = tab.dataset.category; renderPools(kind); }
  if (add) { const kind = add.dataset.addEntry, pools = kind === 'global' ? globalPools : zonePools;
    pools[poolCategory[kind]].push({ species: data.catalog[0].symbol, enabled: true, minLevel: 2, maxLevel: 5, weight: 1 }); renderPools(kind); }
  if (remove) { const kind = remove.dataset.removeEntry, pools = kind === 'global' ? globalPools : zonePools;
    pools[poolCategory[kind]].splice(Number(remove.dataset.index), 1); renderPools(kind); }
  if (quick) openQuick(quick.dataset.quickEntry);
});
for (const id of ['globalPools', 'zonePools']) $(id).addEventListener('change', event => {
  const preview = event.target.closest('[data-preview-level]');
  if (preview) { previewLevel[preview.dataset.previewLevel] = Number(preview.value); renderPools(preview.dataset.previewLevel); return; }
  const input = event.target.closest('[data-pool-kind]'); if (!input) return;
  const kind = input.dataset.poolKind, pools = kind === 'global' ? globalPools : zonePools;
  const entry = pools[poolCategory[kind]][Number(input.dataset.index)], field = input.dataset.field;
  entry[field] = field === 'enabled' ? input.checked : ['minLevel', 'maxLevel'].includes(field) ? Number(input.value) : field === 'weight' ? Number(input.value) : input.value;
  renderPools(kind);
});
$('saveGlobal').onclick = () => mutate('global.save', { pools: globalPools });

function renderPresetOptions() {
  const selected = $('poolPreset').value;
  $('poolPreset').innerHTML = '<option value="global">Общемировой пулл</option>' + data.zones.map(zone => `<option value="${zone.id}">${esc(zone.name)}</option>`).join('');
  if (selected && [...$('poolPreset').options].some(option => option.value === selected)) $('poolPreset').value = selected;
}
$('loadPreset').onclick = () => {
  const id = $('poolPreset').value, source = id === 'global' ? data.globalPools : data.zones.find(zone => zone.id === id)?.pools;
  if (!source) return;
  if (Object.values(zonePools).some(entries => entries.length) && !confirm('Заменить текущие три пулла выбранным готовым пуллом?')) return;
  zonePools = clone(source); renderPools('zone'); toast('Готовый пулл загружен. Сохраните территорию.');
};

function openQuick(kind) {
  quickKind = kind; quickSelected = new Set(); $('quickSearch').value = '';
  renderQuick(); $('quickDialog').showModal(); $('quickSearch').focus();
}
function renderQuick() {
  const query = $('quickSearch').value.trim().toLowerCase();
  const species = data.catalog.filter(item => !query || item.name.toLowerCase().includes(query) || item.symbol.toLowerCase().includes(query));
  $('quickList').innerHTML = species.map(item => `<button type="button" class="quickMon ${quickSelected.has(item.symbol) ? 'selected' : ''}" data-quick-species="${item.symbol}"><img src="/icons/${item.symbol.toLowerCase().replace(/^species_/, '')}.png" alt=""><span>${esc(item.name)}</span></button>`).join('') || '<p>Ничего не найдено.</p>';
  $('quickCount').textContent = `Выбрано: ${quickSelected.size}`;
}
$('quickSearch').oninput = renderQuick;
$('quickList').onclick = event => {
  const button = event.target.closest('[data-quick-species]'); if (!button) return;
  const symbol = button.dataset.quickSpecies;
  if (quickSelected.has(symbol)) quickSelected.delete(symbol); else quickSelected.add(symbol);
  button.classList.toggle('selected', quickSelected.has(symbol)); $('quickCount').textContent = `Выбрано: ${quickSelected.size}`;
};
$('closeQuick').onclick = () => $('quickDialog').close();
$('addQuick').onclick = () => {
  const pools = quickKind === 'global' ? globalPools : zonePools, entries = pools[poolCategory[quickKind]];
  const existing = new Set(entries.map(entry => entry.species));
  const settings = { enabled: true, minLevel: Number($('quickMin').value), maxLevel: Number($('quickMax').value), weight: Number($('quickWeight').value) };
  let added = 0;
  for (const species of quickSelected) if (!existing.has(species)) { entries.push({ species, ...settings }); added++; }
  renderPools(quickKind); $('quickDialog').close(); toast(`Добавлено покемонов: ${added}`);
};

function initZoneMap() {
  if (zoneMap) return;
  zoneMap = L.map('zoneMap').setView([59.9386, 30.3141], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(zoneMap);
  zoneLayers = L.layerGroup().addTo(zoneMap);
  zoneMap.on('click', event => { zonePolygon.push({ lat: event.latlng.lat, lon: event.latlng.lng }); drawZoneDraft(); });
}
function drawZoneDraft() {
  initZoneMap(); if (zoneDraft) zoneMap.removeLayer(zoneDraft);
  const points = zonePolygon.map(point => [point.lat, point.lon]);
  zoneDraft = points.length >= 3 ? L.polygon(points, { color: '#d8f36d', weight: 3 }).addTo(zoneMap) : L.polyline(points, { color: '#d8f36d', weight: 3 }).addTo(zoneMap);
  $('zoneVertices').textContent = `Вершин: ${points.length}`;
}
function renderZones() {
  initZoneMap(); zoneLayers.clearLayers();
  for (const zone of data.zones) {
    const polygon = L.polygon(zone.polygon.map(point => [point.lat, point.lon]), { color: '#4b9fe1', weight: 2, bubblingMouseEvents: false });
    polygon.on('click', () => selectZone(zone.id)); zoneLayers.addLayer(polygon);
  }
  $('zoneList').innerHTML = data.zones.map(zone => `<div class="zoneItem ${zone.id === currentZoneId ? 'active' : ''}" data-zone="${zone.id}"><strong>${esc(zone.name)}</strong><br><small>Приоритет ${zone.priority} · ${zone.enabled ? 'включена' : 'выключена'}</small></div>`).join('') || '<p>Территорий пока нет.</p>';
  drawZoneDraft();
}
$('zoneList').addEventListener('click', event => { const item = event.target.closest('[data-zone]'); if (item) selectZone(item.dataset.zone); });
function selectZone(id, fit = true) {
  const zone = data.zones.find(item => item.id === id); if (!zone) return;
  currentZoneId = id; zonePolygon = clone(zone.polygon); zonePools = clone(zone.pools);
  $('zoneName').value = zone.name; $('zonePriority').value = zone.priority; $('zoneEnabled').checked = zone.enabled;
  renderPools('zone'); renderZones();
  if (fit) zoneMap.fitBounds(zone.polygon.map(point => [point.lat, point.lon]));
}
function newZone() {
  currentZoneId = null; zonePolygon = []; zonePools = { local: [], neutral: [], foreign: [] };
  $('zoneName').value = ''; $('zonePriority').value = 0; $('zoneEnabled').checked = true;
  renderPools('zone'); renderZones();
}
$('newZone').onclick = newZone;
$('clearZone').onclick = () => { zonePolygon = []; drawZoneDraft(); };
$('saveZone').onclick = async () => {
  const result = await mutate('zone.save', { id: currentZoneId ?? undefined, name: $('zoneName').value, priority: Number($('zonePriority').value),
    enabled: $('zoneEnabled').checked, polygon: zonePolygon, pools: zonePools });
  currentZoneId = result.id; selectZone(currentZoneId);
};
$('deleteZone').onclick = async () => {
  if (!currentZoneId) return;
  if (confirm('Удалить территорию и все её пуллы?')) { await mutate('zone.delete', { id: currentZoneId }); newZone(); }
};

function renderUsers() {
  $('usersTab').classList.toggle('hidden', data.currentRole !== 'superadmin');
  $('userList').innerHTML = (data.users ?? []).map(user => `<article class="card"><h3>${esc(user.name)}</h3><div class="meta">#${String(user.id).padStart(6, '0')} · ${esc(user.email)}</div><label>Роль<select data-role-user="${user.id}">${['player', 'moderator', 'admin', 'superadmin'].map(role => `<option value="${role}" ${role === user.role ? 'selected' : ''}>${role}</option>`).join('')}</select></label></article>`).join('');
}
$('userList').addEventListener('change', event => {
  const select = event.target.closest('[data-role-user]');
  if (select) mutate('role.set', { id: Number(select.dataset.roleUser), role: select.value });
});
let logData = { logs: [], actions: [] };
let playerPick = { id: '', map: {} }, suggestTimer = null;
const playerLabel = player => `#${String(player.id).padStart(6, '0')} · ${player.name || player.email}`;

async function loadLogs() {
  const params = new URLSearchParams();
  if ($('logAction').value) params.set('action', $('logAction').value);
  if (playerPick.id) params.set('player', playerPick.id);
  if ($('logFrom').value) params.set('from', String(new Date($('logFrom').value).getTime()));
  if ($('logTo').value) params.set('to', String(new Date($('logTo').value).getTime()));
  logData = await api(`/api/logs?${params}`);
  fillLogFilters();
  renderLogs();
}
function fillLogFilters() {
  const currentAction = $('logAction').value;
  $('logAction').innerHTML = '<option value="">Все события</option>' + logData.actions
    .map(item => `<option value="${esc(item.action)}" ${item.action === currentAction ? 'selected' : ''}>${esc(item.action)} · ${item.count}</option>`).join('');
}
function resolvePlayerPick() {
  const text = $('logPlayer').value.trim();
  playerPick.id = playerPick.map[text] ?? '';
  if (!text) playerPick.id = '';
}
$('logApply').onclick = () => { resolvePlayerPick(); loadLogs().catch(error => toast(error.message)); };
$('logPlayer').addEventListener('input', () => {
  clearTimeout(suggestTimer);
  const query = $('logPlayer').value.trim();
  playerPick.id = '';
  if (query.length < 2) { $('playerSuggest').innerHTML = ''; return; }
  suggestTimer = setTimeout(async () => {
    try {
      const result = await api(`/api/player-search?q=${encodeURIComponent(query)}`);
      playerPick.map = Object.fromEntries(result.players.map(player => [playerLabel(player), String(player.id)]));
      $('playerSuggest').innerHTML = result.players.map(player => `<option value="${esc(playerLabel(player))}">`).join('');
    } catch { /* подсказки не критичны */ }
  }, 200);
});
$('logPlayer').addEventListener('change', () => { resolvePlayerPick(); loadLogs().catch(error => toast(error.message)); });

const battleStateOf = row => row.after_state?.activeBattle ?? row.before_state?.activeBattle ?? null;
const battleIdOf = row => (row.after_state?.activeBattle?.id ?? row.before_state?.activeBattle?.id) ?? null;
const isBattleAction = action => action === 'battle.start' || action === 'battle.action' || action === 'battle.autoComplete';

function logSummary(row) {
  const before = row.before_state ?? {}, after = row.after_state ?? {};
  if (isBattleAction(row.action)) {
    const battle = battleStateOf(row);
    if (!battle) return 'Состояние боя недоступно.';
    const active = battle.team.find(monster => monster.id === battle.activeId);
    const roundInfo = row.action === 'battle.start' ? 'старт боя' : row.action === 'battle.autoComplete' ? `автобой, ${battle.round} раундов` : `раунд ${battle.round}`;
    const outcome = battle.outcome ? `, исход: ${battle.outcome}` : '';
    return `${roundInfo}${outcome} — ${active ? active.name + ' ' + Math.ceil(active.hp) + '/' + active.stats.hp : '?'}` +
      ` против ${battle.wild.name} ${Math.ceil(battle.wild.hp)}/${battle.wild.stats.hp}`;
  }
  const lines = [];
  if (before.xp !== after.xp) lines.push(`XP ${before.xp} → ${after.xp}`);
  if (before.distance !== after.distance) lines.push(`Дистанция ${Math.round(before.distance ?? 0)} → ${Math.round(after.distance ?? 0)} м`);
  const itemsBefore = before.inventory ?? {}, itemsAfter = after.inventory ?? {};
  for (const key of new Set([...Object.keys(itemsBefore), ...Object.keys(itemsAfter)])) {
    if ((itemsBefore[key] ?? 0) !== (itemsAfter[key] ?? 0)) lines.push(`${itemName(key)} ×${itemsBefore[key] ?? 0} → ×${itemsAfter[key] ?? 0}`);
  }
  if ((before.monsters?.length ?? 0) !== (after.monsters?.length ?? 0)) lines.push(`Покемонов: ${before.monsters?.length ?? 0} → ${after.monsters?.length ?? 0}`);
  return lines.join(' · ') || 'Изменений в ресурсах нет.';
}
function itemName(symbol) { return data.items?.find(item => item.symbol === symbol)?.name ?? symbol; }
function speciesName(symbol) { return data.catalog?.find(species => species.symbol === symbol)?.name ?? symbol; }
function moveName(symbol) { return data.moves?.find(move => move.symbol === symbol)?.name ?? symbol; }
const iconUrl = symbol => `/icons/${symbol.toLowerCase().replace(/^species_/, '')}.png`;

function renderLogs() {
  $('logList').innerHTML = logData.logs.map(row => {
    const battleId = battleIdOf(row);
    return `<article class="log"><strong>${esc(row.action)}</strong> · ${esc(row.email)} · ${new Date(row.at).toLocaleString('ru-RU')}
    <div class="logSummary">${esc(logSummary(row))}</div>
    <div class="logActions">${battleId ? `<button data-battle="${esc(battleId)}" data-log-id="${row.id}">Бой</button>` : ''}</div>
    <details><summary>JSON</summary><pre>${esc(JSON.stringify({ before: row.before_state, after: row.after_state }, null, 2))}</pre></details></article>`;
  }).join('') || '<p>Логов не найдено.</p>';
}
$('logList').addEventListener('click', event => {
  const button = event.target.closest('[data-battle]');
  if (button) openBattle(button.dataset.battle, logData.logs.find(row => row.id === Number(button.dataset.logId)));
});

function monCard(monster, title) {
  const stats = monster.stats ?? {}, iv = monster.iv ?? {}, ev = monster.ev ?? {};
  const statRows = [['Атака', 'attack'], ['Защита', 'defense'], ['Скорость', 'speed'], ['Спец. атака', 'special_attack'], ['Спец. защита', 'special_defense']]
    .map(([label, key]) => `<tr><td>${label}</td><td>${stats[key] ?? '—'} (IV ${iv[key] ?? '—'} / EV ${ev[key] ?? 0})</td></tr>`).join('');
  const hpPct = Math.max(0, Math.min(1, (monster.hp ?? 0) / (stats.hp || 1)));
  return `<div class="monDetail"><h4><img src="${iconUrl(monster.species)}" alt="">${esc(speciesName(monster.species))} · ${esc(monster.name)} · ур. ${monster.level}</h4>
  <div>HP ${Math.max(0, Math.ceil(monster.hp))}/${stats.hp} · ${monster.status ? 'статус: ' + esc(monster.status) : 'без статуса'}${monster.heldItem ? ' · предмет: ' + esc(itemName(monster.heldItem)) : ''}${monster.ability ? ' · способность: ' + esc(monster.ability) : ''}</div>
  <div class="hpBar"><i style="width:${Math.round(hpPct * 100)}%;background:${hpPct > 0.5 ? '#bcdf91' : hpPct > 0.2 ? '#f1cc8c' : '#e08a8a'}"></i></div>
  <table>${statRows}<tr><td>Атаки</td><td>${(monster.activeMoves ?? []).map(move => esc(moveName(move))).join(', ') || '—'}</td></tr></table></div>`;
}

async function openBattle(battleId, sourceRow = null) {
  let chain = logData.logs.filter(row => battleIdOf(row) === battleId).sort((a, b) => a.at - b.at);
  if (!chain.length) return toast('Записи этого боя не попали в выборку — расширьте фильтры.');
  // Лимит выборки вытесняет ходы боя: догружаем записи этого игрока с момента старта боя.
  const hasOutcome = chain.some(row => (row.after_state?.activeBattle ?? row.before_state?.activeBattle)?.outcome);
  if (!hasOutcome && sourceRow?.player_id) {
    try {
      const extra = await api(`/api/logs?player=${sourceRow.player_id}&from=${chain[0].at - 1}&limit=500`);
      const merged = new Map([...logData.logs, ...extra.logs].map(row => [row.id, row]));
      chain = [...merged.values()].filter(row => battleIdOf(row) === battleId).sort((a, b) => a.at - b.at);
    } catch { /* остаётся то, что есть */ }
  }
  const initial = chain[0].before_state?.activeBattle ?? battleStateOf(chain[0]);
  const final = chain[chain.length - 1].after_state?.activeBattle ?? chain[chain.length - 1].before_state?.activeBattle ?? initial;
  const playerNames = new Set((initial?.team ?? final?.team ?? []).map(monster => monster.name));
  const foeName = (initial?.wild ?? final?.wild)?.name ?? '';
  const rounds = chain.filter(row => row.action === 'battle.action' || row.action === 'battle.autoComplete').map(row => {
    const battle = row.after_state?.activeBattle ?? row.before_state?.activeBattle;
    const lines = battle?.log ?? [];
    const mine = [], foe = [], common = [];
    for (const line of lines) {
      if (foeName && line.startsWith(foeName + ':')) foe.push(line);
      else if ([...playerNames].some(name => line.startsWith(name + ':'))) mine.push(line);
      else common.push(line);
    }
    return { round: battle?.round ?? '?', outcome: battle?.outcome ?? null, mine, foe, common, lines };
  });
  const outcome = final?.outcome ?? rounds.at(-1)?.outcome ?? null;
  const team = final?.team ?? initial?.team ?? [];
  const activeId = final?.activeId ?? initial?.activeId;
  const chips = team.map(monster => `<button type="button" class="monChip ${monster.id === activeId ? 'activeMon' : ''} ${monster.hp === 0 ? 'fainted' : ''}" data-mon="${esc(monster.id)}">
    <img src="${iconUrl(monster.species)}" alt=""><div class="monName">${esc(monster.name)}</div><div class="monHp">${Math.max(0, Math.ceil(monster.hp))}/${monster.stats.hp}</div></button>`).join('');
  const monstersById = Object.fromEntries([...(initial?.team ?? []), ...(final?.team ?? [])].map(monster => [monster.id, monster]));
  const roundBlocks = rounds.map(item => `<div class="roundBlock"><div class="roundTitle">Раунд ${item.round}${item.outcome ? ' · исход: ' + esc(item.outcome) : ''}</div>
    ${item.common.length ? `<div class="roundCommon">${item.common.map(line => esc(line)).join('<br>')}</div>` : ''}
    <div class="roundCols"><div class="sideMine"><ul>${item.mine.map(line => `<li>${esc(line)}</li>`).join('') || '<li>—</li>'}</ul></div>
    <div class="sideFoe"><ul>${item.foe.map(line => `<li>${esc(line)}</li>`).join('') || '<li>—</li>'}</ul></div></div></div>`).join('');
  const fullLog = rounds.map(item => [`— Раунд ${item.round} —`, ...item.lines].map(line => `<div>${esc(line)}</div>`).join('')).join('');
  const wildInitial = initial?.wild ?? final?.wild;
  const wildFinal = final?.wild ?? wildInitial;
  $('battleView').innerHTML = `<h2>Бой ${initial ? esc(initial.id.slice(0, 8)) : ''} · ${esc(chain[0].email)}</h2>
    <div>${new Date(chain[0].at).toLocaleString('ru-RU')} — ${new Date(chain[chain.length - 1].at).toLocaleString('ru-RU')}${outcome ? ' · исход: ' + esc(outcome) : ''}${final?.auto ? ' · автобой' : ''}</div>
    ${outcome ? '' : '<p class="hint">Исход боя не найден в выборке — часть ходов вытеснена лимитом логов. Сузьте фильтры по времени.</p>'}
    <h3>Отряд игрока</h3><div class="monRow">${chips || 'Отряд неизвестен.'}</div><div id="monDetail"></div>
    <h3>Противник</h3>${wildInitial ? monCard({ ...wildInitial, hp: wildFinal?.hp ?? wildInitial.hp }) : 'Неизвестен.'}
    <h3>Ходы боя</h3>${roundBlocks || 'Ходы недоступны.'}
    <h3>Общий лог боя</h3><div class="fullLog">${fullLog || 'Лог недоступен.'}</div>`;
  $('battleView').querySelector('.monRow')?.addEventListener('click', event => {
    const chip = event.target.closest('[data-mon]');
    $('monDetail').innerHTML = chip ? monCard(monstersById[chip.dataset.mon] ?? {}) : '';
  });
  $('battleDialog').showModal();
}
$('closeBattle').onclick = () => $('battleDialog').close();
refresh().catch(() => {});
