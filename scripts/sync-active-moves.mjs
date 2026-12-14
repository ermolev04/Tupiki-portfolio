// Миграция: у существующих монстров активные приёмы могли устареть (не обновлялись при повышении уровня).
// Ставим активными последние 4 изученных; PP новых — по максимуму из каталога.
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { catalog } = await import(pathToFileURL(root + 'apps/server/catalog.mjs').href);
const db = new DatabaseSync(root + 'runtime/game.sqlite');
for (const p of db.prepare('SELECT id, state FROM players').all()) {
  const state = JSON.parse(p.state);
  let changed = false;
  for (const m of state.monsters ?? []) {
    const active = (m.learned ?? []).slice(-4);
    if (JSON.stringify(m.activeMoves) !== JSON.stringify(active)) { m.activeMoves = active; changed = true; }
    for (const mv of m.activeMoves) {
      if (m.pp[mv] === undefined && catalog.moves[mv]) { m.pp[mv] = catalog.moves[mv].pp; changed = true; }
    }
  }
  if (changed) {
    db.prepare('UPDATE players SET state=? WHERE id=?').run(JSON.stringify(state), p.id);
    console.log(`#${String(p.id).padStart(6, '0')}: обновлено (${state.monsters.map(m => m.name + ' [' + m.activeMoves.map(x => x.replace('MOVE_', '') + ']').join(', ')).join(' | ')})`);
  }
}
db.close();
