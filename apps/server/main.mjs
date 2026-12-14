import { mkdirSync, readFileSync } from 'node:fs';
import { createServer as createTlsServer } from 'node:https';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { Game } from './game.mjs';
import { createHttpServer, createRequestHandler } from './http.mjs';
import { startBackups } from './backup.mjs';

const runtime = new URL('../../runtime/', import.meta.url);
mkdirSync(runtime, { recursive: true });
const store = new Store(fileURLToPath(new URL('game.sqlite', runtime)));
const game = new Game(store);
const port = Number(process.env.PORT ?? 18080);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be 1024..65535');
// HOST: 127.0.0.1 (умолчание, только этот ПК) или конкретный интерфейс, например адрес VPN-туннеля.
// Открытый интернет (0.0.0.0 без VPN) запрещён: регистрация без подтверждения почты, нет TLS-аудита.
const host = process.env.HOST ?? '127.0.0.1';
if (host !== '127.0.0.1' && host !== '0.0.0.0' && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) throw new Error('HOST must be an IPv4 address');
if (host === '0.0.0.0' && process.env.ALLOW_OPEN_BIND !== 'yes') throw new Error('Refusing open bind: set ALLOW_OPEN_BIND=yes only behind TLS and a router port-forward you control');
// TLS_CERT/TLS_KEY: собственный CA (сертификат CA встроен в APK). Без TLS не публикуемся наружу.
const tlsCert = process.env.TLS_CERT, tlsKey = process.env.TLS_KEY;
const server = tlsCert && tlsKey
  ? createTlsServer({ cert: readFileSync(tlsCert), key: readFileSync(tlsKey) }, createRequestHandler(game))
  : createHttpServer(game);
// Public deployment is intentionally not enabled until mail/OAuth and admin isolation exist.
server.requestTimeout = 15000;
server.headersTimeout = 10000;
startBackups(store);
server.listen(port, host, () => console.log(`Tupiki prototype: http${tlsCert ? 's' : ''}://${host}:${port}`));
let stopping = false;
function stop() {
  if (stopping) return; stopping = true;
  server.close(() => { store.close(); process.exit(0); });
  server.closeIdleConnections();
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
