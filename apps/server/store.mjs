import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
export const digest = text => createHash('sha256').update(text).digest('hex');
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password, encoded) {
  const [salt, hash] = encoded.split(':');
  return timingSafeEqual(Buffer.from(hash, 'hex'), await derive(password, salt, 64));
}
export class Store {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS players (
        id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL, name TEXT NOT NULL, state TEXT NOT NULL);
      INSERT OR IGNORE INTO sqlite_sequence(name, seq) SELECT 'players', 1
        WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'players');
      CREATE TABLE IF NOT EXISTS sessions (
        player_id INTEGER PRIMARY KEY REFERENCES players(id), token_hash TEXT UNIQUE NOT NULL,
        device_hash TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS commands (
        player_id INTEGER NOT NULL REFERENCES players(id), device_hash TEXT NOT NULL,
        request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
        PRIMARY KEY(player_id, device_hash, request_id));
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL REFERENCES players(id),
        at INTEGER NOT NULL, action TEXT NOT NULL, before_state TEXT NOT NULL, after_state TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'append only'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'append only'); END;
      CREATE INDEX IF NOT EXISTS audit_player_idx ON audit(player_id);
      CREATE INDEX IF NOT EXISTS audit_action_idx ON audit(action);
      CREATE INDEX IF NOT EXISTS audit_at_idx ON audit(at);
      CREATE TABLE IF NOT EXISTS poi (
        id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES players(id),
        name TEXT NOT NULL, description TEXT NOT NULL, type TEXT NOT NULL,
        lat REAL NOT NULL, lon REAL NOT NULL, photo TEXT,
        status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS spawn_zones (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, polygon TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS spawn_pools (
        scope TEXT PRIMARY KEY, pools TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dungeon_configs (
        poi_id TEXT PRIMARY KEY REFERENCES poi(id) ON DELETE CASCADE,
        bosses TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS friends (
        owner_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        friend_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending', location_sharing INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY(owner_id, friend_id));
      CREATE TABLE IF NOT EXISTS friend_locations (
        player_id INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
        lat REAL NOT NULL, lon REAL NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pvp_battles (
        id TEXT PRIMARY KEY, player_a INTEGER NOT NULL, player_b INTEGER NOT NULL,
        state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS trade_offers (
        id TEXT PRIMARY KEY, sender_id INTEGER NOT NULL, receiver_id INTEGER NOT NULL,
        monster_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`);
    const playerColumns = this.db.prepare('PRAGMA table_info(players)').all().map(column => column.name);
    if (!playerColumns.includes('role')) this.db.exec("ALTER TABLE players ADD COLUMN role TEXT NOT NULL DEFAULT 'player'");
    if (!playerColumns.includes('recovery_hash')) this.db.exec('ALTER TABLE players ADD COLUMN recovery_hash TEXT');
    const tradeColumns = this.db.prepare('PRAGMA table_info(trade_offers)').all().map(column => column.name);
    if (!tradeColumns.includes('receiver_monster_id')) this.db.exec('ALTER TABLE trade_offers ADD COLUMN receiver_monster_id TEXT');
    if (!tradeColumns.includes('sender_monster_name')) this.db.exec('ALTER TABLE trade_offers ADD COLUMN sender_monster_name TEXT');
    if (!tradeColumns.includes('receiver_monster_name')) this.db.exec('ALTER TABLE trade_offers ADD COLUMN receiver_monster_name TEXT');
    const poiColumns = this.db.prepare('PRAGMA table_info(poi)').all().map(column => column.name);
    if (!poiColumns.includes('rewarded_at')) this.db.exec('ALTER TABLE poi ADD COLUMN rewarded_at INTEGER');
    if (!poiColumns.includes('public_id')) this.db.exec('ALTER TABLE poi ADD COLUMN public_id TEXT');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS poi_public_id ON poi(public_id) WHERE public_id IS NOT NULL');
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  byEmail(email) { return this.db.prepare('SELECT * FROM players WHERE email = ?').get(email); }
  player(id) { return this.db.prepare('SELECT * FROM players WHERE id = ?').get(id); }
  create(email, password, name, state) {
    return Number(this.db.prepare('INSERT INTO players(email,password,name,state) VALUES(?,?,?,?)').run(email, password, name, JSON.stringify(state)).lastInsertRowid);
  }
  session(id, device, now) {
    const token = randomBytes(32).toString('hex');
    this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET token_hash=excluded.token_hash,device_hash=excluded.device_hash,expires_at=excluded.expires_at')
      .run(id, digest(token), digest(device), now + 30 * 86400000);
    return token;
  }
  auth(token, now) {
    return this.db.prepare('SELECT player_id,device_hash FROM sessions WHERE token_hash=? AND expires_at>?').get(digest(token), now);
  }
  save(id, state, before, action, now) {
    const after = JSON.stringify(state);
    this.db.prepare('UPDATE players SET state=? WHERE id=?').run(after, id);
    // Do not duplicate location/history in perpetual audit. Record resources and battle progression only.
    const auditState = raw => {
      const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return JSON.stringify({ xp: s.xp, monsters: s.monsters, inventory: s.inventory, team: s.team,
        activeBattle: s.activeBattle, version: s.version, distance: s.distance });
    };
    this.db.prepare('INSERT INTO audit(player_id,at,action,before_state,after_state) VALUES(?,?,?,?,?)')
      .run(id, now, action, auditState(before), auditState(state));
  }
  close() { this.db.close(); }
}
