import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from '../apps/server/store.mjs';
import { Game } from '../apps/server/game.mjs';
import { createHttpServer } from '../apps/server/http.mjs';

// Separate data for emulator checks: never mutate the player's main game.sqlite.
const runtime = new URL('../runtime/', import.meta.url);
mkdirSync(runtime, { recursive: true });
const store = new Store(fileURLToPath(new URL('android-smoke.sqlite', runtime)));
const server = createHttpServer(new Game(store));
server.listen(18081, '127.0.0.1', () => console.log('Android smoke-test server: http://127.0.0.1:18081'));
const stop = () => { server.close(() => { store.close(); process.exit(0); }); server.closeIdleConnections(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
