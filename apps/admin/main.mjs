import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.mjs';
import { Game } from '../server/game.mjs';
import { parsePoiPhoto } from '../server/poi-photo.mjs';
import { GameError } from '../../packages/core/rules.mjs';
import { AdminService } from './service.mjs';
import { logError } from '../server/log.mjs';

const port = Number(process.env.ADMIN_PORT ?? 18081);
const host = '127.0.0.1';
const store = new Store(fileURLToPath(new URL('../../runtime/game.sqlite', import.meta.url)));
const game = new Game(store);
const admin = new AdminService(store, game);
const cookie = req => /(?:^|;\s*)admin_session=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1] ?? '';
const server = createServer(async (req, res) => {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' https://unpkg.com; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" };
  const json = (status, data, extra = {}) => { res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(JSON.stringify(data)); };
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET' && path.startsWith('/icons/') && path.endsWith('.png')) {
      const name = path.slice(7, -4);
      if (!/^[a-z0-9_]+$/.test(name)) throw new GameError('NOT_FOUND', 'Не найдено.', 404);
      const content = await readFile(new URL(`../mobile/assets/placeholder.png`, import.meta.url));
      res.writeHead(200, { ...headers, 'Content-Type': 'image/png' }); res.end(content); return;
    }
    if (req.method === 'GET' && !path.startsWith('/api/') && !path.startsWith('/poi-photo/')) {
      const file = path === '/' ? 'index.html' : path.slice(1);
      if (!/^[a-z]+\.(?:html|js|css)$/.test(file)) throw new GameError('NOT_FOUND', 'Не найдено.', 404);
      const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
      const content = await readFile(new URL(`./public/${file}`, import.meta.url));
      res.writeHead(200, { ...headers, 'Content-Type': types[file.split('.').at(-1)] }); res.end(content); return;
    }
    if (req.method === 'POST' && path === '/api/login') {
      const data = await body(req);
      const token = await admin.login(data.email, data.password);
      json(200, { ok: true }, { 'Set-Cookie': `admin_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400` }); return;
    }
    const auth = admin.authorize(cookie(req));
    if (req.method === 'POST' && path === '/api/logout') { admin.logout(cookie(req)); json(200, { ok: true }, { 'Set-Cookie': 'admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }); return; }
    if (req.method === 'GET' && path === '/api/overview') { json(200, admin.overview(auth)); return; }
    if (req.method === 'GET' && path === '/api/logs') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      json(200, admin.logs(auth, { action: params.get('action') ?? '', player: params.get('player') ?? '',
        from: params.get('from') ?? '', to: params.get('to') ?? '', limit: params.get('limit') ?? '' })); return;
    }
    if (req.method === 'GET' && path === '/api/player-search') {
      json(200, admin.searchPlayers(auth, new URL(req.url, 'http://localhost').searchParams.get('q'))); return;
    }
    const photoMatch = /^\/poi-photo\/([a-f0-9-]{36})$/.exec(path);
    if (req.method === 'GET' && photoMatch) {
      const poi = store.db.prepare('SELECT photo FROM poi WHERE id=?').get(photoMatch[1]);
      const photo = parsePoiPhoto(poi?.photo);
      if (!photo) throw new GameError('POI_PHOTO_INVALID', 'Фотография недоступна.', 404);
      res.writeHead(200, { ...headers, 'Content-Type': photo.type }); res.end(photo.bytes); return;
    }
    if (req.method === 'POST' && path === '/api/mutate') {
      const data = await body(req);
      json(200, admin.mutate(auth, data.action, data.payload ?? {})); return;
    }
    throw new GameError('NOT_FOUND', 'Не найдено.', 404);
  } catch (error) {
    if (error instanceof GameError) json(error.status, { code: error.code, message: error.message });
    else { logError(error, req, 'admin'); json(500, { code: 'INTERNAL_ERROR', message: 'Ошибка админки.' }); }
  }
});
async function body(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new GameError('CONTENT_TYPE', 'Нужен JSON.', 415);
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 12_000_000) throw new GameError('BODY_TOO_LARGE', 'Слишком большой запрос.', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new GameError('JSON_INVALID', 'Некорректный JSON.', 400); }
}
server.listen(port, host, () => console.log(`Tupiki admin: http://${host}:${port}`));
function stop() { server.close(() => { store.close(); process.exit(0); }); server.closeIdleConnections(); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
