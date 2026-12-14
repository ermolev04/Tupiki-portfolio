import { randomUUID, randomInt, randomBytes } from 'node:crypto';
import { digest, hashPassword, verifyPassword } from './store.mjs';
import { catalog as defaultCatalog, config as defaultConfig } from './catalog.mjs';
import { requireRule, validPosition, distance, encounterCenter, encounterLevel, createMonster, awardMonsterXp, awardPlayerXp, recover, nextMoscowNoon, clone, calculateStats, randomNatureMultipliers, evolveMonster } from '../../packages/core/rules.mjs';
import { createBattle, createPvpBattle, playRound, supportedMovesFor } from '../../packages/core/battle.mjs';
import { parsePoiPhoto } from './poi-photo.mjs';
import { SpawnPools } from './spawn-pools.mjs';
import { validateDungeonConfig, buildDungeonBoss, rollDungeonLoot } from '../../packages/core/dungeons.mjs';
import { hasItemEffect, applyItemToMonster } from '../../packages/core/items.mjs';

function initialState(config) {
  return { version: 0, level: 1, xp: 0, monsters: [], team: [], buddyId: null,
    inventory: clone(config.starterInventory), obtained: [], encounters: [], exclusions: [],
    nextSpawnAt: 0, activeBattle: null, walkPending: 0, distance: 0, walkRemainder: 0,
    nextCaptureId: 1, walkDevices: {}, stats: { battles: 0, caught: 0, fled: 0, victories: 0 } };
}
export class Game {
  constructor(store, { catalog = defaultCatalog, config = defaultConfig, clock = Date.now, random = () => randomInt(0, 4294967296) / 4294967296 } = {}) {
    Object.assign(this, { store, catalog, config, clock, random });
    this.spawnPools = new SpawnPools(store, catalog, config);
    const missingIds = this.store.db.prepare('SELECT id FROM poi WHERE public_id IS NULL').all();
    if (missingIds.length) this.store.transaction(() => {
      for (const poi of missingIds) this.store.db.prepare('UPDATE poi SET public_id=? WHERE id=?').run(this.nextPoiId(), poi.id);
    });
  }
  credentials(body) {
    requireRule(typeof body.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) && body.email.length <= 254,
      'EMAIL_INVALID', 'Введите адрес электронной почты.', 400);
    requireRule(typeof body.password === 'string' && body.password.length >= 12 && body.password.length <= 256,
      'PASSWORD_INVALID', 'Пароль должен содержать от 12 до 256 символов.', 400);
    requireRule(typeof body.deviceKey === 'string' && /^[a-f0-9]{64}$/.test(body.deviceKey), 'DEVICE_INVALID', 'Некорректный ключ устройства.', 400);
    return body.email.trim().toLowerCase();
  }
  async register(body) {
    const email = this.credentials(body);
    requireRule(typeof body.name === 'string' && body.name.trim().length >= 1 && body.name.length <= 40,
      'NAME_INVALID', 'Имя должно содержать от 1 до 40 символов.', 400);
    const password = await hashPassword(body.password);
    return this.store.transaction(() => {
      requireRule(!this.store.byEmail(email), 'ACCOUNT_EXISTS', 'Этот адрес уже зарегистрирован.');
      const id = this.store.create(email, password, body.name.trim(), initialState(this.config));
      const recoveryCode = randomBytes(16).toString('hex');
      this.store.db.prepare('UPDATE players SET recovery_hash=? WHERE id=?').run(digest(recoveryCode), id);
      return { token: this.store.session(id, body.deviceKey, this.clock()), id: String(id).padStart(6, '0'), recoveryCode };
    });
  }
  async login(body) {
    const email = this.credentials(body), player = this.store.byEmail(email);
    // Run the same expensive KDF even for an unknown account.
    const encoded = player?.password ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`;
    const valid = await verifyPassword(body.password, encoded);
    requireRule(player && valid, 'LOGIN_FAILED', 'Неверная почта или пароль.', 401);
    return this.store.transaction(() => ({ token: this.store.session(player.id, body.deviceKey, this.clock()), id: String(player.id).padStart(6, '0') }));
  }
  async resetPassword(body) {
    const email = String(body.email ?? '').trim().toLowerCase();
    requireRule(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'EMAIL_INVALID', 'Введите почту.', 400);
    requireRule(typeof body.password === 'string' && body.password.length >= 12 && body.password.length <= 256,
      'PASSWORD_INVALID', 'Пароль должен содержать от 12 до 256 символов.', 400);
    requireRule(typeof body.recoveryCode === 'string' && /^[a-f0-9]{32}$/.test(body.recoveryCode), 'RECOVERY_INVALID', 'Неверный код восстановления.', 400);
    const player = this.store.byEmail(email);
    requireRule(player?.recovery_hash && digest(body.recoveryCode) === player.recovery_hash, 'RECOVERY_INVALID', 'Неверная почта или код восстановления.', 400);
    const password = await hashPassword(body.password);
    return this.store.transaction(() => {
      this.store.db.prepare('UPDATE players SET password=? WHERE id=?').run(password, player.id);
      this.store.db.prepare('DELETE FROM sessions WHERE player_id=?').run(player.id);
      return { ok: true };
    });
  }
  authorize(token) {
    const auth = this.store.auth(token, this.clock());
    requireRule(auth, 'SESSION_EXPIRED', 'Войдите снова: сессия закончилась или используется другой телефон.', 401);
    return auth;
  }
  socialView(playerId) {
    const now = this.clock();
    const friends = this.store.db.prepare(`SELECT f.friend_id AS id,p.name,p.state,f.location_sharing AS sharing,l.lat,l.lon,l.updated_at,
      (SELECT reverse.location_sharing FROM friends reverse WHERE reverse.owner_id=f.friend_id AND reverse.friend_id=f.owner_id AND reverse.status='accepted') AS visible
      FROM friends f JOIN players p ON p.id=f.friend_id LEFT JOIN friend_locations l ON l.player_id=f.friend_id
      WHERE f.owner_id=? AND f.status='accepted' ORDER BY p.name`).all(playerId)
      .map(friend => {
        const playerState = JSON.parse(friend.state);
        const team = playerState.team.map(id => playerState.monsters.find(monster => monster.id === id)).filter(Boolean)
          .map(monster => ({ id: monster.id, name: monster.name, species: monster.species, level: monster.level, hp: monster.hp, maxHp: monster.stats.hp }));
        return { id: friend.id, name: friend.name, sharing: Boolean(friend.sharing), online: friend.updated_at > now - 300000,
          canSee: Boolean(friend.visible) && friend.updated_at > now - 300000,
          lat: friend.visible && friend.updated_at > now - 300000 ? friend.lat : null,
          lon: friend.visible && friend.updated_at > now - 300000 ? friend.lon : null, team };
      });
    const requests = this.store.db.prepare(`SELECT f.owner_id AS id,p.name FROM friends f JOIN players p ON p.id=f.owner_id
      WHERE f.friend_id=? AND f.status='pending' ORDER BY f.updated_at DESC`).all(playerId);
    const pvpRow = this.store.db.prepare(`SELECT * FROM pvp_battles WHERE player_a=? OR player_b=? ORDER BY updated_at DESC LIMIT 1`).get(playerId, playerId);
    let pvpBattle = null, pvpResult = null;
    if (pvpRow) {
      const pvp = JSON.parse(pvpRow.state), isA = pvpRow.player_a === playerId;
      const opponentId = isA ? pvpRow.player_b : pvpRow.player_a;
      const common = { id: pvpRow.id, opponentId, opponentName: this.store.player(opponentId)?.name ?? 'Игрок' };
      if (pvp.status === 'pending') pvpBattle = { ...common, status: isA ? 'outgoing' : 'incoming' };
      let battle = null;
      if (pvp.battle) {
        battle = clone(pvp.battle);
        if (!isA) {
          [battle.team, battle.opponentTeam] = [battle.opponentTeam, battle.team];
          [battle.activeId, battle.opponentActiveId] = [battle.opponentActiveId, battle.activeId];
          [battle.participants, battle.opponentParticipants] = [battle.opponentParticipants, battle.participants];
          battle.wild = battle.opponentTeam.find(monster => monster.id === battle.opponentActiveId);
        }
      }
      if (pvp.status === 'active') pvpBattle = { ...common, status: 'active', battle, waitingForOpponent: Boolean(pvp.pendingActions[isA ? 'a' : 'b']) };
      if (pvp.status === 'finished' && pvp.updatedAt > now - 600000) {
        const outcome = isA ? pvp.battle.outcome : pvp.battle.outcome === 'victory' ? 'defeat' : pvp.battle.outcome === 'defeat' ? 'victory' : 'draw';
        pvpResult = { ...common, battle, outcome, round: pvp.battle.round, log: pvp.battle.log, updatedAt: pvp.updatedAt };
      }
    }
    const trades = this.store.db.prepare(`SELECT t.*,sender.name AS sender_name,receiver.name AS receiver_name
      FROM trade_offers t JOIN players sender ON sender.id=t.sender_id JOIN players receiver ON receiver.id=t.receiver_id
      WHERE t.sender_id=? OR t.receiver_id=? ORDER BY t.updated_at DESC LIMIT 30`).all(playerId, playerId)
      .map(offer => ({ id: offer.id, status: offer.status, direction: offer.sender_id === playerId ? 'outgoing' : 'incoming',
        senderId: offer.sender_id, receiverId: offer.receiver_id, senderName: offer.sender_name, receiverName: offer.receiver_name,
        senderMonsterId: offer.monster_id, receiverMonsterId: offer.receiver_monster_id,
        senderMonsterName: offer.sender_monster_name, receiverMonsterName: offer.receiver_monster_name, updatedAt: offer.updated_at }));
    return { friends, requests, pvpBattle, pvpResult, trades };
  }
  view(player, state, device) {
    const result = clone(state);
    delete result.walkDevices;
    result.walkNextSequence = (state.walkDevices[device]?.sequence ?? 0) + 1;
    result.battleOnAnotherDevice = Boolean(state.activeBattle && state.activeBattle.device !== device);
    if (result.battleOnAnotherDevice) result.activeBattle = null;
    if (result.activeBattle) delete result.activeBattle.device;
    return { id: String(player.id).padStart(6, '0'), name: player.name, email: player.email, role: player.role ?? 'player',
      poi: this.poiList(state, { player_id: player.id }, ['superadmin', 'admin', 'moderator'].includes(player.role)),
      social: this.socialView(player.id), ...result };
  }
  tick(state, now) {
    state.nextCaptureId ??= 1;
    for (const monster of state.monsters) if (!Number.isInteger(monster.captureId)) {
      monster.captureId = state.nextCaptureId++;
      monster.caughtAt = null; monster.caughtWith = null;
    }
    if (state.activeBattle && now >= state.activeBattle.expiresAt) {
      const deadline = state.activeBattle.expiresAt;
      state.activeBattle.outcome = 'flee';
      this.finishBattle(state, deadline);
    }
    for (const monster of state.monsters) {
      const normalized = monster.natureMultipliers
        ? Object.fromEntries(Object.entries(monster.natureMultipliers).map(([key, value]) => [key, Math.round(value * 1000) / 1000]))
        : randomNatureMultipliers(this.random);
      if (!monster.natureMultipliers || JSON.stringify(normalized) !== JSON.stringify(monster.natureMultipliers)) {
        monster.natureMultipliers = normalized;
        monster.stats = calculateStats(this.catalog.species[monster.species], monster.level, monster.iv, monster.ev,
          this.catalog.natures.find(n => n.symbol === monster.nature), monster.natureMultipliers);
      }
    }
    const frozen = new Set(state.activeBattle?.team.map(m => m.id) ?? []);
    if (state.pvpBattleId) {
      const row = this.store.db.prepare('SELECT state FROM pvp_battles WHERE id=?').get(state.pvpBattleId);
      const pvp = row ? JSON.parse(row.state) : null;
      if (pvp?.status === 'active') {
        for (const monster of [...pvp.battle.team, ...pvp.battle.opponentTeam]) frozen.add(monster.id);
      }
    }
    for (const m of state.monsters) recover(m, now, this.config, this.catalog, frozen.has(m.id));
    state.exclusions = state.exclusions.filter(e => e.until > now);
  }
  state(token) {
    const auth = this.authorize(token);
    return this.store.transaction(() => {
      const p = this.store.player(auth.player_id), state = JSON.parse(p.state);
      this.tick(state, this.clock());
      if (JSON.stringify(state) !== p.state) this.store.save(p.id, state, p.state, 'time.settle', this.clock());
      return this.view(p, state, auth.device_hash);
    });
  }
  command(token, command) {
    const auth = this.authorize(token);
    requireRule(command && typeof command.requestId === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(command.requestId), 'REQUEST_ID_INVALID', 'Нужен идентификатор операции.', 400);
    requireRule(typeof command.kind === 'string', 'COMMAND_INVALID', 'Неизвестная команда.', 400);
    const fingerprint = digest(JSON.stringify({ kind: command.kind, payload: command.payload }));
    return this.store.transaction(() => {
      const cached = this.store.db.prepare('SELECT fingerprint,result FROM commands WHERE player_id=? AND device_hash=? AND request_id=?')
        .get(auth.player_id, auth.device_hash, command.requestId);
      if (cached) {
        requireRule(cached.fingerprint === fingerprint, 'REQUEST_ID_REUSED', 'Этот идентификатор уже использован для другой операции.');
        return JSON.parse(cached.result);
      }
      const player = this.store.player(auth.player_id), state = JSON.parse(player.state), now = this.clock();
      this.tick(state, now);
      const event = this.apply(state, command.kind, command.payload ?? {}, auth.device_hash, now, auth);
      state.version++;
      const result = { state: this.view(this.store.player(player.id), state, auth.device_hash), event };
      this.store.save(player.id, state, player.state, command.kind, now);
      this.store.db.prepare('INSERT INTO commands VALUES(?,?,?,?,?)')
        .run(player.id, auth.device_hash, command.requestId, fingerprint, JSON.stringify(result));
      return result;
    });
  }
  apply(state, kind, data, device, now, auth) {
    if (kind === 'starter.choose') {
      requireRule(!state.monsters.length, 'STARTER_ALREADY_CHOSEN', 'Стартовый монстр уже выбран.');
      requireRule(this.config.starterSpecies.includes(data.species), 'STARTER_INVALID', 'Выберите одного из трёх стартовых монстров.', 400);
      const m = createMonster(this.catalog, data.species, this.config.starterLevel, randomUUID(), now, this.random);
      m.captureId = 0; m.caughtAt = now; m.caughtWith = 'STARTER';
      state.monsters.push(m); state.team = [m.id]; state.buddyId = m.id; state.obtained.push(m.species);
      return { type: 'starter', monsterId: m.id };
    }
    requireRule(state.monsters.length, 'STARTER_REQUIRED', 'Сначала выберите стартового монстра.');
    if (kind === 'profile.rename') {
      requireRule(typeof data.name === 'string' && data.name.trim().length >= 1 && data.name.length <= 40,
        'NAME_INVALID', 'Ник должен содержать от 1 до 40 символов.', 400);
      const name = data.name.trim();
      this.store.db.prepare('UPDATE players SET name=? WHERE id=?').run(name, auth.player_id);
      return { type: 'profile', name };
    }
    if (kind === 'profile.recovery') {
      const recoveryCode = randomBytes(16).toString('hex');
      this.store.db.prepare('UPDATE players SET recovery_hash=? WHERE id=?').run(digest(recoveryCode), auth.player_id);
      return { type: 'recovery', recoveryCode };
    }
    if (kind === 'friend.request') {
      const target = Number(data.id);
      requireRule(target !== auth.player_id && this.store.player(target), 'FRIEND_MISSING', 'Игрок не найден.', 404);
      const current = this.store.db.prepare('SELECT * FROM friends WHERE owner_id=? AND friend_id=?').get(auth.player_id, target);
      requireRule(!current || current.status !== 'accepted', 'FRIEND_EXISTS', 'Этот игрок уже в друзьях.', 400);
      this.store.db.prepare(`INSERT INTO friends(owner_id,friend_id,status,created_at,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(owner_id,friend_id) DO UPDATE SET status='pending',updated_at=excluded.updated_at`)
        .run(auth.player_id, target, 'pending', now, now);
      return { type: 'friend.request', id: target };
    }
    if (kind === 'friend.accept' || kind === 'friend.reject') {
      const senderId = Number(data.id);
      const current = this.store.db.prepare("SELECT * FROM friends WHERE owner_id=? AND friend_id=? AND status='pending'").get(senderId, auth.player_id);
      requireRule(current, 'FRIEND_REQUEST_MISSING', 'Заявка не найдена.', 404);
      if (kind === 'friend.accept') {
        this.store.db.prepare("UPDATE friends SET status='accepted',updated_at=? WHERE owner_id=? AND friend_id=?").run(now, senderId, auth.player_id);
        this.store.db.prepare(`INSERT INTO friends(owner_id,friend_id,status,created_at,updated_at) VALUES(?,?,'accepted',?,?)
          ON CONFLICT(owner_id,friend_id) DO UPDATE SET status='accepted',updated_at=excluded.updated_at`).run(auth.player_id, senderId, now, now);
      } else this.store.db.prepare('DELETE FROM friends WHERE owner_id=? AND friend_id=?').run(senderId, auth.player_id);
      return { type: kind, id: senderId };
    }
    if (kind === 'friend.remove') {
      const friendId = Number(data.id);
      this.store.db.prepare('DELETE FROM friends WHERE (owner_id=? AND friend_id=?) OR (owner_id=? AND friend_id=?)')
        .run(auth.player_id, friendId, friendId, auth.player_id);
      return { type: 'friend.remove', id: friendId };
    }
    if (kind === 'friend.share') {
      requireRule(this.store.db.prepare("SELECT 1 FROM friends WHERE owner_id=? AND friend_id=? AND status='accepted'").get(auth.player_id, Number(data.id)),
        'FRIEND_MISSING', 'Этот игрок не в друзьях.', 404);
      this.store.db.prepare('UPDATE friends SET location_sharing=?,updated_at=? WHERE owner_id=? AND friend_id=?')
        .run(data.enabled ? 1 : 0, now, auth.player_id, Number(data.id));
      if (!data.enabled) {
        const remaining = this.store.db.prepare("SELECT 1 FROM friends WHERE owner_id=? AND status='accepted' AND location_sharing=1").get(auth.player_id);
        if (!remaining) this.store.db.prepare('DELETE FROM friend_locations WHERE player_id=?').run(auth.player_id);
      }
      return { type: 'friend.share', id: Number(data.id), enabled: Boolean(data.enabled) };
    }
    if (kind === 'location.update') {
      requireRule(validPosition(data.position), 'POSITION_INVALID', 'Некорректная геопозиция.', 400);
      const shared = this.store.db.prepare("SELECT 1 FROM friends WHERE owner_id=? AND status='accepted' AND location_sharing=1").get(auth.player_id);
      if (shared) this.store.db.prepare(`INSERT INTO friend_locations(player_id,lat,lon,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(player_id) DO UPDATE SET lat=excluded.lat,lon=excluded.lon,updated_at=excluded.updated_at`)
        .run(auth.player_id, data.position.lat, data.position.lon, now);
      else this.store.db.prepare('DELETE FROM friend_locations WHERE player_id=?').run(auth.player_id);
      return { type: 'location', shared: Boolean(shared) };
    }
    if (kind.startsWith('pvp.')) return this.pvpCommand(state, kind, data, now, auth);
    if (kind.startsWith('trade.')) return this.tradeCommand(state, kind, data, now, auth);
    if (kind.startsWith('evolution.')) return this.evolutionCommand(state, kind, data, now);
    if (kind === 'walk.sync') return this.walk(state, data, device);
    if (kind === 'item.use') return this.useItem(state, data, now);
    if (kind === 'item.hold' || kind === 'item.unhold') return this.holdItem(state, data, now, kind === 'item.unhold');
    if (kind === 'poi.create') return this.poiCreate(state, data, now, auth);
    if (kind === 'poi.update') return this.poiUpdate(state, data, now, auth);
    if (kind === 'poi.delete') return this.poiDelete(state, data, auth);
    if (kind === 'poi.resubmit') return this.poiResubmit(state, data, now, auth);
    if (kind === 'poi.approve') return this.poiApprove(state, data, now, auth);
    if (kind === 'poi.reject') return this.poiReject(state, data, now, auth);
    if (kind === 'poi.edit') return this.poiEdit(state, data, now, auth);
    if (kind === 'battle.autoComplete') {
      const battle = state.activeBattle;
      requireRule(battle && battle.id === data.battleId, 'BATTLE_MISSING', 'Бой не найден или уже завершён.');
      requireRule(battle.device === device, 'BATTLE_DEVICE', 'Этот бой можно продолжить только на исходном телефоне.', 403);
      requireRule(state.level >= 10 && !battle.dungeon, 'AUTO_UNAVAILABLE', 'Автобой доступен с 10-го уровня игрока вне данжей.', 400);
      const final = clone(data.battle);
      requireRule(final && final.id === battle.id && final.wild?.id === battle.wild.id
        && ['victory', 'defeat', 'draw'].includes(final.outcome) && final.round <= this.config.battle.maxRounds
        && Array.isArray(final.team) && final.team.length === battle.team.length
        && final.team.every(monster => battle.team.some(original => original.id === monster.id)),
      'AUTO_RESULT_INVALID', 'Некорректный результат автобоя.', 400);
      final.device = device; final.auto = true;
      state.activeBattle = final;
      const event = { type: 'round', round: final.round, log: final.log, outcome: final.outcome, finalBattle: final };
      event.reward = this.finishBattle(state, now);
      return event;
    }
    if (kind === 'battle.action') {
      const battle = state.activeBattle;
      requireRule(battle && battle.id === data.battleId, 'BATTLE_MISSING', 'Бой не найден или уже завершён.');
      requireRule(battle.device === device, 'BATTLE_DEVICE', 'Этот бой можно продолжить только на исходном телефоне.', 403);
      // Full overflow flow is a later milestone; never silently discard a capture.
      if (data.kind === 'capture') requireRule(state.monsters.length < Object.keys(this.catalog.species).length * this.config.collectionMultiplier,
        'OVERFLOW_NOT_IMPLEMENTED', 'Выбор при переполнении ещё не реализован в прототипе.');
      const played = playRound(battle, data, state.inventory, this.catalog, this.config, now, this.random);
      state.activeBattle = played.battle; state.inventory = played.inventory;
      const event = { type: 'round', round: played.battle.round, log: played.battle.log, outcome: played.battle.outcome };
      if (played.battle.outcome) { event.reward = this.finishBattle(state, now); event.finalBattle = played.battle; }
      return event;
    }
    requireRule(!state.activeBattle && !state.pvpBattleId, 'BATTLE_BUSY', 'Сначала завершите бой на исходном устройстве либо дождитесь сброса в 12:00 МСК.');
    if (kind === 'poi.spin') return this.poiSpin(state, data, now, auth);
    if (kind === 'team.set') {
      requireRule(Array.isArray(data.ids) && data.ids.length >= 1 && data.ids.length <= this.config.teamSize
        && new Set(data.ids).size === data.ids.length && data.ids.every(id => state.monsters.some(m => m.id === id)), 'TEAM_INVALID', 'Некорректный отряд.', 400);
      state.team = [...data.ids]; return { type: 'team' };
    }
    if (kind === 'buddy.set') {
      requireRule(state.monsters.some(m => m.id === data.id), 'MONSTER_MISSING', 'Монстр не найден.', 400);
      state.buddyId = data.id; return { type: 'buddy' };
    }
    if (kind === 'moves.set') {
      const m = state.monsters.find(m => m.id === data.id);
      requireRule(m && Array.isArray(data.moves) && data.moves.length >= 1 && data.moves.length <= 4
        && new Set(data.moves).size === data.moves.length && data.moves.every(move => m.learned.includes(move)), 'MOVES_INVALID', 'Выберите до четырёх изученных приёмов.', 400);
      m.activeMoves = [...data.moves]; return { type: 'moves' };
    }
    if (kind === 'world.spawn') return this.spawn(state, data, now);
    if (kind === 'dungeon.enter') return this.dungeonEnter(state, data, device, now, auth);
    if (kind === 'battle.start') {
      requireRule(validPosition(data.position), 'POSITION_INVALID', 'Нужна геопозиция.', 400);
      const encounter = state.encounters.find(e => e.id === data.encounterId);
      requireRule(encounter, 'ENCOUNTER_MISSING', 'Этой встречи больше нет.');
      requireRule(distance(data.position, encounter.position) <= this.config.spawn.interactionMetres, 'OUT_OF_RANGE', 'Подойдите на расстояние 60 метров.');
      const team = state.team.map(id => state.monsters.find(m => m.id === id));
      requireRule(team.some(m => m.id === data.monsterId && m.hp > 0), 'MONSTER_UNAVAILABLE', 'Выберите живого монстра из отряда.');
      state.encounters = state.encounters.filter(e => e.id !== encounter.id);
      state.exclusions.push({ position: encounter.position, until: now + this.config.spawn.exclusionSeconds * 1000 });
      state.activeBattle = createBattle(randomUUID(), device, team, data.monsterId, encounter.monster, now, nextMoscowNoon(now));
      state.stats.battles++;
      return { type: 'battle', battleId: state.activeBattle.id };
    }
    requireRule(false, 'COMMAND_UNKNOWN', 'Команда пока не реализована.', 400);
  }
  socialPlayer(id, now) {
    const player = this.store.player(id);
    requireRule(player, 'PLAYER_MISSING', 'Игрок не найден.', 404);
    const state = JSON.parse(player.state);
    this.tick(state, now);
    return { player, state, before: player.state };
  }
  saveSocialPlayer(entry, action, now) {
    entry.state.version++;
    this.store.save(entry.player.id, entry.state, entry.before, action, now);
  }
  savePvp(row, pvp, now) {
    pvp.updatedAt = now;
    this.store.db.prepare('UPDATE pvp_battles SET state=?,updated_at=? WHERE id=?').run(JSON.stringify(pvp), now, row.id);
  }
  requireFriends(playerId, friendId) {
    requireRule(this.store.db.prepare("SELECT 1 FROM friends WHERE owner_id=? AND friend_id=? AND status='accepted'").get(playerId, friendId),
      'FRIEND_MISSING', 'Этот игрок не в друзьях.', 404);
  }
  pvpCommand(state, kind, data, now, auth) {
    if (kind === 'pvp.create') {
      const targetId = Number(data.id);
      this.requireFriends(auth.player_id, targetId);
      requireRule(!state.activeBattle && !state.pvpBattleId, 'BATTLE_BUSY', 'Сначала завершите текущий бой.', 400);
      const other = this.socialPlayer(targetId, now);
      requireRule(!other.state.activeBattle && !other.state.pvpBattleId, 'PVP_BUSY', 'Друг сейчас занят другим боем.', 400);
      const id = randomUUID();
      const pvp = { status: 'pending', playerA: auth.player_id, playerB: targetId, battle: null,
        pendingActions: {}, createdAt: now, updatedAt: now };
      this.store.db.prepare('INSERT INTO pvp_battles VALUES(?,?,?,?,?,?)').run(id, auth.player_id, targetId, JSON.stringify(pvp), now, now);
      state.pvpBattleId = id; other.state.pvpBattleId = id;
      this.saveSocialPlayer(other, kind, now);
      return { type: 'pvp.created', id };
    }
    const row = this.store.db.prepare('SELECT * FROM pvp_battles WHERE id=?').get(data.battleId ?? state.pvpBattleId);
    requireRule(row && [row.player_a, row.player_b].includes(auth.player_id), 'PVP_MISSING', 'Дружеский бой не найден.', 404);
    const pvp = JSON.parse(row.state), isA = row.player_a === auth.player_id;
    const other = this.socialPlayer(isA ? row.player_b : row.player_a, now);
    if (kind === 'pvp.accept') {
      requireRule(!isA && pvp.status === 'pending', 'PVP_STATE', 'Это приглашение уже недействительно.', 400);
      requireRule(!state.activeBattle && !other.state.activeBattle, 'BATTLE_BUSY', 'Сначала завершите текущий бой.', 400);
      const teamA = other.state.team.map(id => other.state.monsters.find(monster => monster.id === id)).filter(Boolean);
      const teamB = state.team.map(id => state.monsters.find(monster => monster.id === id)).filter(Boolean);
      const activeA = teamA.find(monster => monster.hp > 0), activeB = teamB.find(monster => monster.hp > 0);
      requireRule(activeA && activeB, 'TEAM_INVALID', 'У обоих игроков должен быть живой покемон в отряде.', 400);
      pvp.battle = createPvpBattle(row.id, teamA, activeA.id, teamB, activeB.id, now);
      pvp.status = 'active';
      state.stats.battles++; other.state.stats.battles++;
      this.savePvp(row, pvp, now);
      this.saveSocialPlayer(other, kind, now);
      return { type: 'pvp.started', id: row.id };
    }
    if (kind === 'pvp.reject') {
      requireRule(pvp.status === 'pending', 'PVP_STATE', 'Приглашение уже недействительно.', 400);
      pvp.status = isA ? 'cancelled' : 'rejected';
      state.pvpBattleId = null; other.state.pvpBattleId = null;
      this.walkRewards(state, state.walkPending); state.walkPending = 0;
      this.walkRewards(other.state, other.state.walkPending); other.state.walkPending = 0;
      this.savePvp(row, pvp, now);
      this.saveSocialPlayer(other, kind, now);
      return { type: 'pvp.closed', id: row.id };
    }
    if (kind !== 'pvp.action') requireRule(false, 'COMMAND_UNKNOWN', 'Неизвестная PvP-команда.', 400);
    requireRule(pvp.status === 'active' && pvp.battle && !pvp.battle.outcome, 'PVP_STATE', 'Этот бой уже завершён.', 400);
    requireRule(state.pvpBattleId === row.id && other.state.pvpBattleId === row.id, 'PVP_STATE', 'Бой больше не активен.', 400);
    requireRule(!state.activeBattle && !other.state.activeBattle, 'BATTLE_BUSY', 'Сначала завершите текущий бой.', 400);
    if (data.kind === 'flee') {
      pvp.battle.outcome = isA ? 'defeat' : 'victory';
      pvp.battle.log = ['Игрок сдался.'];
      this.finishPvp(row, pvp, {
        state: isA ? { player: this.store.player(auth.player_id), state } : other,
        other: isA ? other : { player: this.store.player(auth.player_id), state }, saveFirst: !isA }, now);
      return { type: 'pvp.round', round: pvp.battle.round, log: pvp.battle.log, outcome: 'defeat' };
    }
    const side = isA ? 'a' : 'b', otherSide = isA ? 'b' : 'a';
    requireRule(!pvp.pendingActions[side], 'PVP_ACTION_PENDING', 'Ход уже отправлен. Ждём решения друга.', 400);
    const action = { kind: data.kind, round: data.round, move: data.move, monsterId: data.monsterId, item: data.item };
    requireRule(action.round === pvp.battle.round, 'ROUND_CONFLICT', 'Обновите состояние боя: этот раунд уже изменился.');
    const team = isA ? pvp.battle.team : pvp.battle.opponentTeam;
    const activeId = isA ? pvp.battle.activeId : pvp.battle.opponentActiveId;
    const active = team.find(monster => monster.id === activeId);
    requireRule(active.hp > 0 || ['switch', 'item'].includes(action.kind), 'SWITCH_REQUIRED', 'Выберите живого покемона.');
    if (action.kind === 'move') {
      requireRule(active.activeMoves.includes(action.move) && (action.move === active.freeMove || active.pp[action.move] > 0),
        'MOVE_UNAVAILABLE', 'Приём не выбран или закончились PP.', 400);
    } else if (action.kind === 'switch') {
      requireRule(team.some(monster => monster.id === action.monsterId && monster.id !== activeId && monster.hp > 0),
        'SWITCH_INVALID', 'Выберите другого живого покемона.', 400);
    } else if (action.kind === 'item') {
      requireRule(team.some(monster => monster.id === action.monsterId), 'MONSTER_MISSING', 'Покемон не найден в отряде.', 400);
      requireRule(state.inventory[action.item] > 0, 'ITEM_EMPTY', 'Предмет закончился.');
    } else requireRule(false, 'ACTION_INVALID', 'В дружеском бою доступны атака, предмет, замена и сдача.', 400);
    pvp.pendingActions[side] = action;
    if (!pvp.pendingActions[otherSide]) {
      this.savePvp(row, pvp, now);
      return { type: 'pvp.waiting', round: pvp.battle.round, waitingForOpponent: true };
    }
    const first = isA ? state : other.state, second = isA ? other.state : state;
    const played = playRound(pvp.battle, pvp.pendingActions.a, first.inventory, this.catalog, this.config, now, this.random,
      pvp.pendingActions.b, second.inventory);
    first.inventory = played.inventory; second.inventory = played.enemyInventory;
    pvp.battle = played.battle; pvp.pendingActions = {};
    const ownOutcome = isA ? pvp.battle.outcome : pvp.battle.outcome === 'victory' ? 'defeat' : pvp.battle.outcome === 'defeat' ? 'victory' : pvp.battle.outcome;
    if (pvp.battle.outcome) this.finishPvp(row, pvp, {
        state: isA ? { player: this.store.player(auth.player_id), state } : other,
        other: isA ? other : { player: this.store.player(auth.player_id), state }, saveFirst: !isA }, now);
    else {
      this.savePvp(row, pvp, now);
      this.saveSocialPlayer(other, kind, now);
    }
    return { type: 'pvp.round', round: pvp.battle.round, log: pvp.battle.log, outcome: ownOutcome ?? null,
      finalBattle: pvp.battle.outcome ? pvp.battle : null, waitingForOpponent: false };
  }
  finishPvp(row, pvp, sides, now) {
    const firstEntry = sides.state, secondEntry = sides.other;
    const first = firstEntry.state, second = secondEntry.state;
    pvp.status = 'finished';
    for (const [current, team, outcome] of [[first, pvp.battle.team, pvp.battle.outcome],
      [second, pvp.battle.opponentTeam, pvp.battle.outcome === 'victory' ? 'defeat' : pvp.battle.outcome === 'defeat' ? 'victory' : 'draw']]) {
      for (const fighter of team) {
        fighter.recoveryAt = now;
        if (this.config.recovery.fullHealAfterBattle) {
          fighter.hp = fighter.stats.hp;
          for (const move of Object.keys(fighter.pp)) if (this.catalog.moves[move]) fighter.pp[move] = this.catalog.moves[move].pp;
        }
      }
      const fighters = new Map(team.map(monster => [monster.id, monster]));
      current.monsters = current.monsters.map(monster => fighters.has(monster.id) ? clone(fighters.get(monster.id)) : monster);
      if (outcome === 'victory') current.stats.victories++;
      current.pvpBattleId = null;
      this.walkRewards(current, current.walkPending); current.walkPending = 0;
    }
    this.savePvp(row, pvp, now);
    this.saveSocialPlayer(sides.saveFirst ? firstEntry : secondEntry, 'pvp.finish', now);
  }
  tradeCommand(state, kind, data, now, auth) {
    if (kind === 'trade.offer') {
      const friendId = Number(data.friendId);
      this.requireFriends(auth.player_id, friendId);
      requireRule(!state.activeBattle && !state.pvpBattleId, 'BATTLE_BUSY', 'Во время боя обмен недоступен.', 400);
      const other = this.socialPlayer(friendId, now);
      requireRule(!other.state.activeBattle && !other.state.pvpBattleId, 'TRADE_BUSY', 'Друг сейчас в бою.', 400);
      const own = state.monsters.find(monster => monster.id === data.monsterId);
      const requested = other.state.monsters.find(monster => monster.id === data.requestedMonsterId);
      requireRule(own && requested, 'MONSTER_MISSING', 'Покемон для обмена не найден.', 404);
      requireRule(state.monsters.length > 1 && other.state.monsters.length > 1, 'TRADE_LAST_MONSTER', 'Нельзя обменять последнего покемона.', 400);
      const pending = this.store.db.prepare("SELECT 1 FROM trade_offers WHERE status='pending' AND (monster_id IN (?,?) OR receiver_monster_id IN (?,?))")
        .get(own.id, requested.id, own.id, requested.id);
      requireRule(!pending, 'TRADE_PENDING', 'Один из покемонов уже участвует в другой заявке.', 400);
      const id = randomUUID();
      this.store.db.prepare(`INSERT INTO trade_offers(id,sender_id,receiver_id,monster_id,status,created_at,updated_at,
        receiver_monster_id,sender_monster_name,receiver_monster_name) VALUES(?,?,?,?,'pending',?,?,?,?,?)`)
        .run(id, auth.player_id, friendId, own.id, now, now, requested.id, own.name, requested.name);
      return { type: 'trade.offered', id };
    }
    const offer = this.store.db.prepare('SELECT * FROM trade_offers WHERE id=?').get(data.id);
    requireRule(offer && [offer.sender_id, offer.receiver_id].includes(auth.player_id), 'TRADE_MISSING', 'Предложение обмена не найдено.', 404);
    if (kind === 'trade.reject') {
      requireRule(offer.status === 'pending', 'TRADE_STATE', 'Это предложение уже закрыто.', 400);
      const status = offer.sender_id === auth.player_id ? 'cancelled' : 'rejected';
      this.store.db.prepare('UPDATE trade_offers SET status=?,updated_at=? WHERE id=?').run(status, now, offer.id);
      return { type: 'trade.closed', id: offer.id };
    }
    requireRule(kind === 'trade.accept', 'COMMAND_UNKNOWN', 'Неизвестная команда обмена.', 400);
    requireRule(offer.receiver_id === auth.player_id && offer.status === 'pending', 'TRADE_STATE', 'Это предложение уже закрыто.', 400);
    const sender = this.socialPlayer(offer.sender_id, now);
    requireRule(!state.activeBattle && !state.pvpBattleId && !sender.state.activeBattle && !sender.state.pvpBattleId,
      'TRADE_BUSY', 'Во время боя обмен недоступен.', 400);
    this.requireFriends(offer.sender_id, offer.receiver_id);
    const sent = sender.state.monsters.find(monster => monster.id === offer.monster_id);
    const returned = state.monsters.find(monster => monster.id === offer.receiver_monster_id);
    requireRule(sent && returned, 'MONSTER_MISSING', 'Один из покемонов больше недоступен.', 400);
    requireRule(sender.state.monsters.length > 1 && state.monsters.length > 1, 'TRADE_LAST_MONSTER', 'Нельзя обменять последнего покемона.', 400);
    const transfer = (monster, from, to, receiverState) => {
      const next = clone(monster);
      next.originalTrainerId ??= from;
      next.tradeHistory ??= [];
      next.tradeHistory.push({ from, to, tradedAt: now, previousCaptureId: next.captureId,
        previousCaughtAt: next.caughtAt ?? null, previousCaughtWith: next.caughtWith ?? null });
      receiverState.nextCaptureId ??= 1;
      next.captureId = receiverState.nextCaptureId++;
      next.caughtAt = now; next.caughtWith = 'TRADE'; next.recoveryAt = now;
      const evolved = evolveMonster(next, this.catalog, now, true);
      if (!receiverState.obtained.includes(next.species)) receiverState.obtained.push(next.species);
      return { next, evolved };
    };
    const forReceiver = transfer(sent, sender.player.id, auth.player_id, state);
    const forSender = transfer(returned, auth.player_id, sender.player.id, sender.state);
    const replace = (current, oldId, received) => {
      current.monsters = current.monsters.filter(monster => monster.id !== oldId);
      current.monsters.push(received.next);
      current.team = current.team.map(id => id === oldId ? received.next.id : id);
      if (current.buddyId === oldId) current.buddyId = received.next.id;
    };
    replace(state, returned.id, forReceiver); replace(sender.state, sent.id, forSender);
    this.store.db.prepare("UPDATE trade_offers SET status='accepted',updated_at=? WHERE id=?").run(now, offer.id);
    this.saveSocialPlayer(sender, kind, now);
    return { type: 'trade.accepted', id: offer.id, received: forReceiver.next,
      evolution: forReceiver.evolved ? forReceiver.next.species : null };
  }
  evolutionCommand(state, kind, data, now) {
    requireRule(!state.activeBattle && !state.pvpBattleId, 'BATTLE_BUSY', 'Во время боя эволюция недоступна.', 400);
    const monster = state.monsters.find(item => item.id === data.monsterId);
    requireRule(monster, 'MONSTER_MISSING', 'Покемон не найден.', 404);
    const pending = monster.pendingEvolution;
    requireRule(pending && this.catalog.species[pending.to], 'EVOLUTION_NOT_PENDING', 'Для этого покемона сейчас нет предложения эволюции.', 400);
    if (kind === 'evolution.cancel') {
      delete monster.pendingEvolution;
      monster.evolutionCancelledAtLevel = monster.level;
      return { type: 'evolution.cancelled', monsterId: monster.id };
    }
    requireRule(kind === 'evolution.accept', 'COMMAND_UNKNOWN', 'Неизвестная команда эволюции.', 400);
    const expected = pending.to, item = pending.item;
    if (item) requireRule(state.inventory[item] > 0, 'ITEM_EMPTY', 'Эволюционный предмет закончился.', 400);
    const target = this.catalog.species[monster.species].evolutions.find(e => e.to === expected && e.method === pending.method);
    requireRule(target && (pending.method !== 'EVO_ITEM' || target.parameter === item)
      && (pending.method !== 'EVO_TRADE_ITEM' || monster.heldItem === target.parameter),
    'EVOLUTION_NOT_APPLICABLE', 'Сейчас эта эволюция недоступна.', 400);
    requireRule(evolveMonster(monster, this.catalog, now, pending.method.startsWith('EVO_TRADE'), pending) && monster.species === expected,
      'EVOLUTION_NOT_APPLICABLE', 'Сейчас эта эволюция недоступна.', 400);
    if (item) state.inventory[item]--;
    if (!state.obtained.includes(monster.species)) state.obtained.push(monster.species);
    return { type: 'evolution.accepted', monsterId: monster.id, species: monster.species, name: monster.name };
  }
  holdItem(state, data, now, remove = false) {
    requireRule(!state.activeBattle && !state.pvpBattleId, 'BATTLE_BUSY', 'Во время боя нельзя менять удерживаемый предмет.', 400);
    const monster = state.monsters.find(item => item.id === data.monsterId);
    requireRule(monster, 'MONSTER_MISSING', 'Монстр не найден.', 400);
    if (remove) {
      requireRule(monster.heldItem, 'ITEM_NOT_HELD', 'Покемон ничего не удерживает.', 400);
      state.inventory[monster.heldItem] = (state.inventory[monster.heldItem] ?? 0) + 1;
      const old = monster.heldItem; monster.heldItem = null;
      return { type: 'unhold', item: old };
    }
    const item = this.catalog.items[data.item];
    requireRule(item && item.holdEffect && item.holdEffect !== 'HOLD_EFFECT_NONE', 'ITEM_NOT_HOLDABLE', 'Этот предмет нельзя удерживать.', 400);
    requireRule(state.inventory[data.item] > 0, 'ITEM_EMPTY', 'Предмета нет в инвентаре.', 400);
    if (monster.heldItem) state.inventory[monster.heldItem] = (state.inventory[monster.heldItem] ?? 0) + 1;
    state.inventory[data.item]--;
    monster.heldItem = data.item;
    return { type: 'hold', item: data.item };
  }
  // Использование камня/Link Stone на монстра: эволюция EVO_ITEM / EVO_TRADE.
  useItem(state, data, now) {
    requireRule(!state.activeBattle && !state.pvpBattleId, 'BATTLE_BUSY', 'Во время боя нельзя использовать предметы.', 400);
    const m = state.monsters.find(x => x.id === data.monsterId);
    requireRule(m, 'MONSTER_MISSING', 'Монстр не найден.', 400);
    requireRule(state.inventory[data.item] > 0, 'ITEM_EMPTY', 'Предмета нет в инвентаре.', 400);
    const item = this.catalog.items[data.item];
    requireRule(item, 'ITEM_NOT_SUPPORTED', 'Неизвестный предмет.', 400);
    if (hasItemEffect(data.item)) {
      const message = applyItemToMonster(data.item, m, this.catalog, now, data.move);
      state.inventory[data.item]--;
      return { type: 'item', item: data.item, monsterId: m.id, message };
    }
    const method = data.item === 'PROJECT_LINK_STONE' ? 'EVO_TRADE' : 'EVO_ITEM';
    const target = this.catalog.species[m.species].evolutions.find(e => e.method === method && (method === 'EVO_TRADE' || e.parameter === data.item) && e.target_in_catalog);
    requireRule(target, 'EVOLUTION_NOT_APPLICABLE', 'Этот предмет не действует на этого монстра.', 400);
    requireRule(this.catalog.items[m.heldItem]?.holdEffect !== 'HOLD_EFFECT_PREVENT_EVOLVE', 'EVOLUTION_PREVENTED', 'Удерживаемый предмет запрещает эволюцию.', 400);
    m.pendingEvolution = { to: target.to, method, item: data.item };
    return { type: 'evolution.pending', from: data.monsterId, to: target.to, item: data.item };
  }
  spawn(state, data, now) {
    requireRule(validPosition(data.position) && validPosition(data.candidate), 'POSITION_INVALID', 'Некорректные координаты.', 400);
    requireRule(distance(data.position, data.candidate) <= this.config.spawn.radiusMetres + 0.01, 'CANDIDATE_OUT_OF_RANGE', 'Кандидат должен быть в радиусе 50 метров.', 400);
    state.encounters = state.encounters.filter(e => distance(data.position, e.position) <= this.config.spawn.despawnMetres);
    if (now < state.nextSpawnAt) return { type: 'spawn', spawned: false, reason: 'interval' };
    state.nextSpawnAt = now + this.config.spawn.intervalSeconds * 1000;
    const occupied = [...state.encounters, ...state.exclusions];
    if (occupied.some(e => distance(e.position, data.candidate) <= this.config.spawn.exclusionMetres)) return { type: 'spawn', spawned: false, reason: 'reserved' };
    // Одинаковый вид не появляется, пока он уже есть рядом — иконки на карте не дублируются.
    const nearbySpecies = new Set(state.encounters.map(e => e.monster.species));
    const team = state.team.map(id => state.monsters.find(m => m.id === id));
    const selected = this.spawnPools.choose(data.candidate, this.random, nearbySpecies, encounterCenter(team));
    if (!selected) return { type: 'spawn', spawned: false, reason: 'pool' };
    const desired = encounterLevel(team, this.random);
    const level = Math.max(selected.entry.minLevel, Math.min(selected.entry.maxLevel, desired));
    const encounter = { id: randomUUID(), position: clone(data.candidate),
      monster: createMonster(this.catalog, selected.entry.species, level, randomUUID(), now, this.random) };
    state.encounters.push(encounter);
    return { type: 'spawn', spawned: true, encounterId: encounter.id, pool: selected.scope, category: selected.category };
  }
  walk(state, data, device) {
    const previous = state.walkDevices[device] ?? { sequence: 0, position: null };
    requireRule(Number.isSafeInteger(data.sequence) && data.sequence === previous.sequence + 1, 'WALK_SEQUENCE', 'Пакет прогулки уже принят либо нарушен порядок.');
    requireRule(Array.isArray(data.points) && data.points.length >= 1 && data.points.length <= 500 && data.points.every(validPosition), 'WALK_INVALID', 'Пакет должен содержать от 1 до 500 геопозиций.', 400);
    let metres = 0, last = previous.position;
    for (const p of data.points) { if (last) metres += distance(last, p); last = p; }
    state.walkDevices[device] = { sequence: data.sequence, position: { lat: last.lat, lon: last.lon } };
    state.distance += metres; state.walkRemainder += metres;
    const steps = Math.floor((state.walkRemainder + 1e-7) / this.config.walking.stepMetres);
    state.walkRemainder = Math.max(0, state.walkRemainder - steps * this.config.walking.stepMetres);
    if (state.activeBattle || state.pvpBattleId) state.walkPending += steps;
    else this.walkRewards(state, steps);
    return { type: 'walk', metres, steps, deferred: Boolean(state.activeBattle || state.pvpBattleId) };
  }
  walkRewards(state, steps) {
    awardPlayerXp(state, steps * this.config.walking.playerXp, this.config);
    const eligible = new Set([...state.team, state.buddyId]);
    for (const m of state.monsters) if (eligible.has(m.id) && m.hp > 0) {
      const bonus = m.id === state.buddyId ? this.config.walking.buddyMultiplier : 1;
      awardMonsterXp(m, Math.ceil(steps * this.config.walking.monsterXp * bonus), this.catalog);
    }
  }
  finishBattle(state, now) {
    const b = state.activeBattle;
    const multipliers = { victory: this.config.battle.xpVictory, capture: this.config.battle.xpCapture,
      defeat: this.config.battle.xpDefeat, flee: 0, draw: 0 };
    const xp = Math.floor(Math.floor(this.catalog.species[b.wild.species].expYield * b.wild.level / 7) * multipliers[b.outcome]
      * (b.auto ? this.config.battle.autoXpMultiplier : 1));
    for (const fighter of b.team) {
      fighter.recoveryAt = now;
      if (this.config.recovery.fullHealAfterBattle) {
        fighter.hp = fighter.stats.hp;
        for (const move of Object.keys(fighter.pp)) {
          const meta = this.catalog.moves[move];
          if (meta) fighter.pp[move] = meta.pp;
        }
      }
      if (b.participants.includes(fighter.id)) {
        // EV-награда по виду дикого монстра (Gen III): участник получает EV вида.
        const wildSpecies = this.catalog.species[b.wild.species];
        const evMultiplier = this.catalog.items[fighter.heldItem]?.holdEffect === 'HOLD_EFFECT_MACHO_BRACE' ? 2 : 1;
        for (const [key, field] of Object.entries({ hp: 'evYield_HP', attack: 'evYield_Attack', defense: 'evYield_Defense', speed: 'evYield_Speed', special_attack: 'evYield_SpAttack', special_defense: 'evYield_SpDefense' })) {
          fighter.ev[key] = Math.min(255, (fighter.ev[key] ?? 0) + (wildSpecies[field] ?? 0) * evMultiplier);
        }
      }
      state.monsters[state.monsters.findIndex(m => m.id === fighter.id)] = fighter;
      if (b.participants.includes(fighter.id)) {
        const lucky = this.catalog.items[fighter.heldItem]?.holdEffect === 'HOLD_EFFECT_LUCKY_EGG' ? 1.5 : 1;
        awardMonsterXp(fighter, Math.ceil(xp / b.participants.length * lucky), this.catalog);
      }
    }
    const firstCapture = b.outcome === 'capture' && !state.obtained.includes(b.wild.species);
    const playerXp = xp * (firstCapture ? 10 : 1);
    awardPlayerXp(state, playerXp, this.config);
    if (b.outcome === 'capture') {
      const caught = clone(b.dungeon?.baseWild ?? b.wild);
      if (b.dungeon) {
        caught.hp = Math.max(1, Math.round(caught.stats.hp * b.wild.hp / b.wild.stats.hp));
        caught.pp = clone(b.wild.pp);
      }
      caught.recoveryAt = now;
      state.nextCaptureId ??= 1;
      caught.captureId = state.nextCaptureId++;
      caught.caughtAt = now; caught.caughtWith = b.capturedWith ?? null;
      state.monsters.push(caught);
      if (state.team.length < this.config.teamSize) state.team.push(caught.id);
      if (firstCapture) state.obtained.push(caught.species);
      state.stats.caught++;
    }
    let loot = null;
    if (b.dungeon && ['victory', 'capture'].includes(b.outcome)) {
      loot = rollDungeonLoot(b.dungeon.boss, this.random);
      state.inventory[loot.item] = (state.inventory[loot.item] ?? 0) + loot.amount;
      state.dungeonLocks ??= {};
      state.dungeonLocks[b.dungeon.poiId] = nextMoscowNoon(now);
    }
    if (b.outcome === 'flee') state.stats.fled++;
    if (b.outcome === 'victory') state.stats.victories++;
    state.activeBattle = null;
    this.walkRewards(state, state.walkPending); state.walkPending = 0;
    return { monsterXpTotal: xp, playerXp, loot };
  }
  publicCatalog() {
    return { starters: this.config.starterSpecies.map(id => this.catalog.species[id]),
      supportedMoves: [...supportedMovesFor(this.catalog)], moves: this.catalog.moves,
      items: this.catalog.items, natures: this.catalog.natures,
      species: this.catalog.species, effectiveness: this.catalog.effectiveness,
      battleConfig: this.config.battle, build: 'prototype-0.1' };
  }
  // === POI: заявки на точки снабжения/данжи ===
  nextPoiId() {
    const identity = this.config.poiIdentity;
    const prefix = `${identity.countryCode}${identity.regionCode}`;
    const scale = 10n ** BigInt(identity.serialDigits);
    let last = BigInt(prefix) * scale;
    const rows = this.store.db.prepare('SELECT public_id FROM poi WHERE public_id LIKE ?').all(`${prefix}%`);
    for (const row of rows) {
      const value = BigInt(row.public_id);
      if (value > last) last = value;
    }
    return (last + 1n).toString().padStart(prefix.length + identity.serialDigits, '0');
  }
  poiFields(data, current = null) {
    const name = data.name ?? current?.name;
    const description = data.description ?? current?.description ?? '';
    const type = data.type ?? current?.type;
    const position = data.position ?? (current ? { lat: current.lat, lon: current.lon } : null);
    requireRule(typeof name === 'string' && name.trim().length >= 2 && name.length <= 80, 'POI_NAME', 'Название от 2 до 80 символов.', 400);
    requireRule(['supply', 'dungeon'].includes(type), 'POI_TYPE', 'Тип: supply или dungeon.', 400);
    requireRule(validPosition(position), 'POSITION_INVALID', 'Некорректные координаты.', 400);
    requireRule(typeof description === 'string' && description.length <= 500, 'POI_DESCRIPTION', 'Описание до 500 символов.', 400);
    const photo = typeof data.photo === 'string' && data.photo !== '[photo]' ? data.photo : current?.photo ?? null;
    requireRule(photo === null || Boolean(parsePoiPhoto(photo)), 'POI_PHOTO_INVALID', 'Нужна фотография JPEG, PNG или WebP размером до 8 МБ.', 400);
    return { name: name.trim(), description, type, position, photo };
  }
  poiCreate(state, data, now, auth) {
    const fields = this.poiFields(data);
    const id = randomUUID(), publicId = this.nextPoiId();
    this.store.db.prepare(`INSERT INTO poi(id,public_id,owner_id,name,description,type,lat,lon,photo,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, publicId, auth.player_id, fields.name, fields.description, fields.type, fields.position.lat, fields.position.lon,
        fields.photo, 'pending', now, now);
    return { type: 'poi', id, publicId, status: 'pending' };
  }
  poiList(state, auth, admin = false) {
    const rows = admin
      ? this.store.db.prepare('SELECT * FROM poi ORDER BY updated_at DESC').all()
      : this.store.db.prepare("SELECT * FROM poi WHERE owner_id = ? OR status = 'approved' ORDER BY updated_at DESC").all(auth.player_id);
    return rows.map(p => ({ ...p, photo: null, hasPhoto: Boolean(p.photo),
      dungeon: p.status === 'approved' ? this.dungeonPublic(p, this.clock(), state) : null,
      nextLootAt: p.type === 'supply' ? state.poiCooldowns?.[p.id] ?? 0 : null }));
  }
  poiUpdate(state, data, now, auth) {
    const poi = this.store.db.prepare('SELECT * FROM poi WHERE id = ?').get(data.id);
    requireRule(poi && poi.owner_id === auth.player_id, 'POI_NOT_FOUND', 'Заявка не найдена.', 404);
    requireRule(poi.status !== 'approved', 'POI_LOCKED', 'Принятую заявку изменить нельзя.', 400);
    const fields = this.poiFields(data, poi);
    this.store.db.prepare('UPDATE poi SET name=?, description=?, type=?, lat=?, lon=?, photo=?, updated_at=? WHERE id=?')
      .run(fields.name, fields.description, fields.type, fields.position.lat, fields.position.lon, fields.photo, now, data.id);
    return { type: 'poi', id: data.id, status: poi.status };
  }
  poiDelete(state, data, auth) {
    const poi = this.store.db.prepare('SELECT * FROM poi WHERE id = ?').get(data.id);
    const admin = this.store.player(auth.player_id).role === 'superadmin';
    requireRule(poi && (poi.owner_id === auth.player_id || admin), 'POI_NOT_FOUND', 'Заявка не найдена.', 404);
    requireRule(admin || poi.status !== 'approved', 'POI_LOCKED', 'Принятую заявку удалить нельзя.', 400);
    this.store.db.prepare('DELETE FROM poi WHERE id = ?').run(data.id);
    return { type: 'poi', id: data.id, deleted: true };
  }
  poiResubmit(state, data, now, auth) {
    const poi = this.store.db.prepare('SELECT * FROM poi WHERE id = ?').get(data.id);
    requireRule(poi && poi.owner_id === auth.player_id, 'POI_NOT_FOUND', 'Заявка не найдена.', 404);
    requireRule(poi.status === 'rejected', 'POI_NOT_REJECTED', 'Переотправить можно только отклонённую заявку.', 400);
    this.store.db.prepare('UPDATE poi SET status = ?, updated_at = ? WHERE id = ?').run('pending', now, data.id);
    return { type: 'poi', id: data.id, status: 'pending' };
  }
  poiApprove(state, data, now, auth) {
    this.requireAdmin(auth);
    const poi = this.store.db.prepare('SELECT * FROM poi WHERE id = ?').get(data.id);
    requireRule(poi, 'POI_NOT_FOUND', 'Заявка не найдена.', 404);
    requireRule(poi.status === 'pending', 'POI_NOT_PENDING', 'Можно одобрить только новую заявку.', 400);
    requireRule(Boolean(parsePoiPhoto(poi.photo)), 'POI_PHOTO_REQUIRED', 'Перед одобрением добавьте фотографию JPEG, PNG или WebP.', 400);
    requireRule(poi.type !== 'dungeon' || Boolean(this.dungeonConfig(poi.id)), 'DUNGEON_CONFIG', 'Перед одобрением настройте боссов и награды данжа.', 400);
    if (!poi.rewarded_at) {
      const author = this.store.player(poi.owner_id);
      const authorState = author.id === auth.player_id ? state : JSON.parse(author.state);
      awardPlayerXp(authorState, this.config.poiCreation.playerXp, this.config);
      if (author.id !== auth.player_id) {
        authorState.version++;
        this.store.save(author.id, authorState, author.state, 'poi.approve.reward', now);
      }
    }
    this.store.db.prepare('UPDATE poi SET status = ?, rewarded_at = COALESCE(rewarded_at, ?), updated_at = ? WHERE id = ?')
      .run('approved', now, now, data.id);
    return { type: 'poi', id: data.id, status: 'approved' };
  }
  poiReject(state, data, now, auth) {
    this.requireAdmin(auth);
    const poi = this.store.db.prepare('SELECT * FROM poi WHERE id = ?').get(data.id);
    requireRule(poi, 'POI_NOT_FOUND', 'Заявка не найдена.', 404);
    this.store.db.prepare('UPDATE poi SET status = ?, updated_at = ? WHERE id = ?').run('rejected', now, data.id);
    return { type: 'poi', id: data.id, status: 'rejected' };
  }
  poiEdit(state, data, now, auth) {
    this.requireAdmin(auth);
    const poi = this.store.db.prepare('SELECT * FROM poi WHERE id = ?').get(data.id);
    requireRule(poi, 'POI_NOT_FOUND', 'Заявка не найдена.', 404);
    const fields = this.poiFields(data, poi);
    this.store.db.prepare('UPDATE poi SET name=?, description=?, type=?, lat=?, lon=?, photo=?, updated_at=? WHERE id=?')
      .run(fields.name, fields.description, fields.type, fields.position.lat, fields.position.lon, fields.photo, now, data.id);
    return { type: 'poi', id: data.id, status: poi.status };
  }
  dungeonConfig(poiId) {
    const row = this.store.db.prepare('SELECT bosses FROM dungeon_configs WHERE poi_id=?').get(poiId);
    return row ? { bosses: JSON.parse(row.bosses) } : null;
  }
  saveDungeonConfig(poiId, config, now) {
    validateDungeonConfig(config, this.catalog);
    this.store.db.prepare(`INSERT INTO dungeon_configs(poi_id,bosses,updated_at) VALUES(?,?,?)
      ON CONFLICT(poi_id) DO UPDATE SET bosses=excluded.bosses,updated_at=excluded.updated_at`)
      .run(poiId, JSON.stringify(config.bosses), now);
  }
  dungeonPublic(poi, now, state = null) {
    if (poi.type !== 'dungeon') return null;
    const config = this.dungeonConfig(poi.id);
    if (!config) return null;
    const selected = buildDungeonBoss(this.catalog, poi.id, config, now, 'preview');
    return { species: selected.boss.species, name: this.catalog.species[selected.boss.species].name_en,
      minLevel: selected.boss.minLevel, statMultiplier: selected.boss.statMultiplier,
      rewards: selected.boss.loot.map(item => ({ item: item.item, name: this.catalog.items[item.item].english, min: item.min, max: item.max })),
      nextBossAt: nextMoscowNoon(now), lockedUntil: state?.dungeonLocks?.[poi.id] ?? 0 };
  }
  dungeonEnter(state, data, device, now, auth) {
    requireRule(validPosition(data.position), 'POSITION_INVALID', 'Нужна геопозиция.', 400);
    const poi = this.store.db.prepare("SELECT * FROM poi WHERE id=? AND type='dungeon' AND status='approved'").get(data.id);
    requireRule(poi, 'DUNGEON_MISSING', 'Данж не найден.', 404);
    requireRule(distance(data.position, poi) <= this.config.spawn.interactionMetres, 'OUT_OF_RANGE', 'Подойдите к данжу на расстояние 60 метров.');
    requireRule((state.dungeonLocks?.[poi.id] ?? 0) <= now, 'DUNGEON_LOCKED', 'Этот данж обновится для вас в 12:00 МСК.');
    const config = this.dungeonConfig(poi.id);
    requireRule(config, 'DUNGEON_CONFIG', 'Босс этого данжа ещё не настроен.', 409);
    const team = state.team.map(id => state.monsters.find(m => m.id === id));
    requireRule(team.some(m => m.id === data.monsterId && m.hp > 0), 'MONSTER_UNAVAILABLE', 'Выберите живого монстра из отряда.');
    const boss = buildDungeonBoss(this.catalog, poi.id, config, now, randomUUID());
    state.activeBattle = createBattle(randomUUID(), device, team, data.monsterId, boss.battle, now, nextMoscowNoon(now));
    state.activeBattle.dungeon = { poiId: poi.id, baseWild: boss.base, boss: boss.boss };
    state.activeBattle.wild.aiProfile = boss.boss.aiProfile ?? 'balanced';
    state.activeBattle.wild.aiMovePool = boss.boss.movePool ?? [];
    state.stats.battles++;
    return { type: 'dungeon', battleId: state.activeBattle.id, boss: this.dungeonPublic(poi, now, state) };
  }
  poiSpin(state, data, now, auth) {
    requireRule(validPosition(data.position), 'POSITION_INVALID', 'Нужна геопозиция.', 400);
    const poi = this.store.db.prepare("SELECT * FROM poi WHERE id = ? AND type = 'supply' AND status = 'approved'").get(data.id);
    requireRule(poi, 'POI_NOT_FOUND', 'Покестоп не найден.', 404);
    requireRule(distance(data.position, poi) <= this.config.spawn.interactionMetres, 'OUT_OF_RANGE', 'Подойдите к покестопу на расстояние 60 метров.');
    for (const monster of state.monsters) {
      monster.hp = monster.stats.hp;
      monster.faintedAt = null;
      monster.recoveryAt = now;
      monster.hpCarry = 0;
      monster.ppCarry = 0;
      for (const move of monster.learned) monster.pp[move] = this.catalog.moves[move].pp;
    }
    state.poiCooldowns ??= {};
    const nextLootAt = state.poiCooldowns[poi.id] ?? 0;
    const loot = {};
    if (now >= nextLootAt) {
      const table = this.config.supply.lootByLevel.filter(entry => state.level >= entry.minLevel).at(-1);
      for (const [item, [min, max]] of Object.entries(table.items)) {
        const amount = min + Math.floor(this.random() * (max - min + 1));
        if (amount > 0) {
          state.inventory[item] = (state.inventory[item] ?? 0) + amount;
          loot[item] = amount;
        }
      }
      state.poiCooldowns[poi.id] = now + this.config.supply.cooldownSeconds * 1000;
    }
    return { type: 'poi.spin', id: poi.id, healed: state.monsters.length, loot,
      nextLootAt: state.poiCooldowns[poi.id] ?? nextLootAt };
  }
  requireAdmin(auth) {
    const player = this.store.player(auth.player_id);
    requireRule(['superadmin', 'admin', 'moderator'].includes(player.role), 'ADMIN_REQUIRED', 'Нужны права модератора или администратора.', 403);
  }
}
