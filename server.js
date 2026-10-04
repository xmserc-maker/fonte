import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';
import { userFromToken } from './src/auth.js';

const root = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3100;
const db = openDb(process.env.DB_FILE || join(root, 'data', 'fonte.db'));

// Temps réel : chaque utilisateur peut avoir plusieurs sockets (téléphone + ordi)
const sockets = new Map();
const hub = {
  send(userId, payload) {
    const set = sockets.get(userId);
    if (!set) return;
    const data = JSON.stringify(payload);
    for (const ws of set) if (ws.readyState === 1) ws.send(data);
  }
};

const app = createApp(db, { hub, staticDir: join(root, 'public') });
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws) => {
  let userId = null;
  const authTimer = setTimeout(() => ws.close(4001, 'auth'), 5000);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'auth' && !userId) {
      const u = userFromToken(db, msg.token);
      if (!u) return ws.close(4001, 'auth');
      clearTimeout(authTimer);
      userId = u.id;
      if (!sockets.has(userId)) sockets.set(userId, new Set());
      sockets.get(userId).add(ws);
      ws.send(JSON.stringify({ type: 'ready' }));
    }
  });
  ws.on('close', () => {
    clearTimeout(authTimer);
    if (userId && sockets.has(userId)) {
      sockets.get(userId).delete(ws);
      if (!sockets.get(userId).size) sockets.delete(userId);
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`Fonte prêt sur http://localhost:${PORT}`));
