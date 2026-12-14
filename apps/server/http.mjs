import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { GameError } from '../../packages/core/rules.mjs';
import { parsePoiPhoto } from './poi-photo.mjs';
import { currentAppVersion, streamLatestApk } from './updates.mjs';
import { logError } from './log.mjs';

export function createRequestHandler(game) {
  const attempts = new Map(), commandAttempts = new Map();
  const files = new Map([['/', ['index.html', 'text/html; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']], ['/style.css', ['style.css', 'text/css; charset=utf-8']], ['/download', ['download.html', 'text/html; charset=utf-8']]]);
  return async (req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer' };
    const json = (code, data) => {
      const body = Buffer.from(JSON.stringify(data));
      if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        const compressed = gzipSync(body);
        res.writeHead(code, { ...headers, 'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip', 'Content-Length': compressed.length, Vary: 'Accept-Encoding' });
        res.end(compressed); return;
      }
      res.writeHead(code, { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
      res.end(body);
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'GET' && files.has(path)) {
        const [file, type] = files.get(path);
        const content = await readFile(new URL(`../playtest/${file}`, import.meta.url));
        res.writeHead(200, { ...headers, 'Content-Type': type }); res.end(content); return;
      }
      if (req.method === 'GET' && path === '/health') { json(200, { status: 'ok', mode: 'local-prototype' }); return; }
      // Иконки видов для карты (маркеры POGO-стиля).
      if (req.method === 'GET' && path.startsWith('/icons/') && path.endsWith('.png')) {
        const name = path.slice(7, -4);
        if (/^[a-z0-9_]+$/.test(name)) {
          try {
            const content = await readFile(new URL(`../mobile/assets/placeholder.png`, import.meta.url));
            res.writeHead(200, { ...headers, 'Content-Type': 'image/png' }); res.end(content); return;
          } catch { json(404, { code: 'NOT_FOUND', message: 'Нет иконки.' }); return; }
        }
      }
      if (req.method === 'GET' && path === '/api/app-version') { json(200, currentAppVersion()); return; }
      if (req.method === 'GET' && path === '/download/app.apk') { streamLatestApk(res, headers); return; }
      if (req.method === 'GET' && path === '/api/catalog') { json(200, game.publicCatalog()); return; }
      const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
      const photoMatch = /^\/poi-photo\/([a-f0-9-]{36})$/.exec(path);
      if (req.method === 'GET' && photoMatch) {
        const poi = game.store.db.prepare('SELECT * FROM poi WHERE id=?').get(photoMatch[1]);
        if (!poi) throw new GameError('POI_NOT_FOUND', 'Точка не найдена.', 404);
        if (poi.status !== 'approved') {
          const auth = game.authorize(token);
          const player = game.store.player(auth.player_id);
          if (poi.owner_id !== auth.player_id && !['superadmin', 'admin', 'moderator'].includes(player.role)) throw new GameError('POI_FORBIDDEN', 'Нет доступа к этой фотографии.', 403);
        }
        const photo = parsePoiPhoto(poi.photo);
        if (!photo) throw new GameError('POI_PHOTO_INVALID', 'Фотография недоступна.', 404);
        res.writeHead(200, { ...headers, 'Content-Type': photo.type }); res.end(photo.bytes); return;
      }
      if (req.method === 'GET' && path === '/api/state') { json(200, game.state(token)); return; }
      if (req.method === 'GET' && path === '/api/poi') { json(200, game.state(token).poi); return; }
      if (req.method !== 'POST' || !['/api/register', '/api/login', '/api/reset-password', '/api/command'].includes(path)) {
        json(404, { code: 'NOT_FOUND', message: 'Не найдено.' }); return;
      }
      if (!req.headers['content-type']?.startsWith('application/json')) throw new GameError('CONTENT_TYPE', 'Нужен JSON.', 415);
      if (path !== '/api/command') {
        const now = Date.now(), key = req.socket.remoteAddress;
        // Bound memory and reject before running scrypt. No proxy headers are trusted.
        for (const [ip, value] of attempts) if (now > value.until) attempts.delete(ip);
        const entry = attempts.get(key) ?? { count: 0, until: now + 60000 };
        entry.count++; attempts.set(key, entry);
        if (entry.count > 10) throw new GameError('RATE_LIMIT', 'Слишком много попыток входа. Подождите минуту.', 429);
      } else {
        const now = Date.now(), key = req.socket.remoteAddress;
        for (const [ip, value] of commandAttempts) if (now > value.until) commandAttempts.delete(ip);
        const entry = commandAttempts.get(key) ?? { count: 0, until: now + 60000 };
        entry.count++; commandAttempts.set(key, entry);
        if (entry.count > 180) throw new GameError('RATE_LIMIT', 'Слишком много игровых действий. Подождите минуту.', 429);
      }
      const chunks = []; let size = 0;
      const maxBody = path === '/api/command' ? 12_000_000 : 65536;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBody) throw new GameError('BODY_TOO_LARGE', 'Запрос слишком большой.', 413);
        chunks.push(chunk);
      }
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new GameError('JSON_INVALID', 'Некорректный JSON.', 400); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new GameError('BODY_INVALID', 'Нужен объект JSON.', 400);
      const result = path === '/api/register' ? await game.register(data)
        : path === '/api/login' ? await game.login(data)
          : path === '/api/reset-password' ? await game.resetPassword(data) : game.command(token, data);
      json(path === '/api/register' ? 201 : 200, result);
    } catch (error) {
      if (error instanceof GameError) json(error.status, { code: error.code, message: error.message });
      else { logError(error, req); json(500, { code: 'INTERNAL_ERROR', message: 'Ошибка сервера.' }); }
    }
  };
}

export function createHttpServer(game) {
  return createServer(createRequestHandler(game));
}
