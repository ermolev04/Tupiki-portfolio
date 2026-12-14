import { randomBytes } from 'node:crypto';
import { verifyPassword } from '../server/store.mjs';
import { requireRule } from '../../packages/core/rules.mjs';

const staff = ['moderator', 'admin', 'superadmin'];
export class AdminService {
  constructor(store, game) {
    Object.assign(this, { store, game });
    this.sessions = new Map();
  }
  async login(email, password) {
    const player = this.store.byEmail(String(email).toLowerCase());
    const encoded = player?.password ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`;
    const valid = await verifyPassword(String(password), encoded);
    requireRule(player && valid && staff.includes(player.role), 'ADMIN_LOGIN', 'Неверные данные администратора.', 401);
    const token = randomBytes(32).toString('hex');
    this.sessions.set(token, { playerId: player.id, expiresAt: Date.now() + 86400000 });
    return token;
  }
  authorize(token) {
    const session = this.sessions.get(token);
    requireRule(session && session.expiresAt > Date.now(), 'ADMIN_SESSION', 'Войдите в админку заново.', 401);
    return { player_id: session.playerId };
  }
  logout(token) { this.sessions.delete(token); }
  overview(auth) {
    const actor = this.store.player(auth.player_id);
    const poi = this.store.db.prepare('SELECT * FROM poi ORDER BY updated_at DESC').all()
      .map(row => ({ ...row, photo: null, hasPhoto: Boolean(row.photo),
        dungeonConfig: row.type === 'dungeon' ? this.game.dungeonConfig(row.id) : null,
        dungeon: row.type === 'dungeon' && row.status === 'approved' ? this.game.dungeonPublic(row, Date.now()) : null }));
    const logs = this.store.db.prepare(`SELECT audit.*,players.email FROM audit JOIN players ON players.id=audit.player_id
      ORDER BY audit.id DESC LIMIT 200`).all().map(row => ({ ...row, before_state: JSON.parse(row.before_state), after_state: JSON.parse(row.after_state) }));
    const catalog = Object.values(this.game.catalog.species).map(species => ({ symbol: species.symbol, name: species.name_en,
      evolutionLevels: species.evolutions.filter(item => item.method === 'EVO_LEVEL').map(item => item.parameter) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const items = Object.values(this.game.catalog.items).map(item => ({ symbol: item.itemId, name: item.english })).sort((a, b) => a.name.localeCompare(b.name));
    const users = actor.role === 'superadmin' ? this.store.db.prepare('SELECT id,email,name,role FROM players ORDER BY id').all() : [];
    const moves = Object.values(this.game.catalog.moves).map(move => ({ symbol: move.symbol, name: move.name_en })).sort((a, b) => a.name.localeCompare(b.name));
    return { poi, logs, catalog, items, moves, users, currentRole: actor.role,
      zones: this.game.spawnPools.zones().map(zone => this.game.spawnPools.exportZone(zone.id)),
      globalPools: this.game.spawnPools.exportGlobal() };
  }
  logs(auth, query = {}) {
    const clauses = [], params = [];
    if (query.action) { clauses.push('audit.action = ?'); params.push(String(query.action)); }
    if (query.player) { clauses.push('audit.player_id = ?'); params.push(Number(query.player)); }
    if (query.from) { clauses.push('audit.at >= ?'); params.push(Number(query.from)); }
    if (query.to) { clauses.push('audit.at <= ?'); params.push(Number(query.to)); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(500, Math.max(1, Number(query.limit) || 200));
    const logs = this.store.db.prepare(`SELECT audit.*, players.email, players.name AS player_name FROM audit JOIN players ON players.id=audit.player_id
      ${where} ORDER BY audit.id DESC LIMIT ?`).all(...params, limit);
    const actions = this.store.db.prepare('SELECT action, COUNT(*) AS count FROM audit GROUP BY action ORDER BY action').all();
    return { logs: logs.map(row => ({ ...row, before_state: JSON.parse(row.before_state), after_state: JSON.parse(row.after_state) })), actions };
  }
  searchPlayers(auth, query) {
    const q = String(query ?? '').trim().replace(/[%_]/g, '');
    requireRule(q.length >= 2, 'QUERY_SHORT', 'Введите минимум 2 символа.', 400);
    const numeric = /^\d{1,10}$/.test(q) ? Number(q) : -1;
    return { players: this.store.db.prepare(`SELECT id, email, name FROM players WHERE email LIKE ? OR name LIKE ? OR id = ? ORDER BY id LIMIT 10`)
      .all(`%${q}%`, `%${q}%`, numeric) };
  }
  mutate(auth, action, data) {
    this.requireAdmin(auth);
    return this.store.transaction(() => {
      const player = this.store.player(auth.player_id), state = JSON.parse(player.state), now = Date.now();
      let result;
      if (action === 'role.set') {
        requireRule(player.role === 'superadmin', 'SUPERADMIN_REQUIRED', 'Роли назначает только суперадминистратор.', 403);
        requireRule(['player', 'moderator', 'admin'].includes(data.role), 'ROLE_INVALID', 'Неизвестная роль.', 400);
        requireRule(Number(data.id) !== player.id, 'ROLE_SELF', 'Нельзя изменить собственную роль.', 400);
        requireRule(this.store.player(Number(data.id)), 'PLAYER_MISSING', 'Игрок не найден.', 404);
        this.store.db.prepare('UPDATE players SET role=? WHERE id=?').run(data.role, Number(data.id));
        result = { id: Number(data.id), role: data.role };
      } else if (action === 'poi.createApproved') {
        const created = this.game.poiCreate(state, data, now, auth);
        if (data.type === 'dungeon') this.game.saveDungeonConfig(created.id, data.dungeon, now);
        result = this.game.poiApprove(state, { id: created.id }, now, auth);
      } else if (action.startsWith('poi.')) {
        const methods = { 'poi.create': 'poiCreate', 'poi.edit': 'poiEdit', 'poi.approve': 'poiApprove', 'poi.reject': 'poiReject', 'poi.delete': 'poiDelete' };
        requireRule(methods[action], 'ADMIN_ACTION', 'Неизвестное действие.', 400);
        result = this.game[methods[action]](state, data, now, auth);
        if (action === 'poi.edit' && data.type === 'dungeon' && data.dungeon) this.game.saveDungeonConfig(data.id, data.dungeon, now);
      } else if (action === 'zone.save') {
        result = { id: this.game.spawnPools.saveZone(data, now) };
      } else if (action === 'zone.delete') {
        this.game.spawnPools.deleteZone(data.id); result = { id: data.id, deleted: true };
      } else if (action === 'global.save') {
        this.game.spawnPools.savePools('global', data.pools, now); result = { saved: true };
      } else requireRule(false, 'ADMIN_ACTION', 'Неизвестное действие.', 400);
      state.version++;
      this.store.save(player.id, state, player.state, `admin.${action}`, now);
      return result;
    });
  }
  requireAdmin(auth) {
    const player = this.store.player(auth.player_id);
    requireRule(staff.includes(player?.role), 'ADMIN_REQUIRED', 'Нужны права модератора или администратора.', 403);
  }
}
