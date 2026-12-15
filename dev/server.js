// Lokaler Entwicklungsserver: liefert app/ aus und beantwortet POST /api mit
// derselben Logik wie Apps Script, aber mit In-Memory-Daten.
// Seed-Nutzer: Anna, Ben, Carla – Passwort jeweils "test".
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { handleRequest } = require('../backend/logic.js');
const { createMemoryStore } = require('../backend/memoryStore.js');

const PORT = Number(process.env.PORT) || 8787;
const DELAY = Number(process.env.DELAY) || 300; // z. B. DELAY=2000 npm run dev
const APP_DIR = path.join(__dirname, '..', 'app');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const store = createMemoryStore({
  users: ['Anna', 'Ben', 'Carla'].map((username) => ({ username, password: 'test' })),
});
const deps = {
  sha256Hex: (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex'),
  uuid: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
  withLock: (fn) => fn(),
  // Beweisbilder im Speicher statt in Drive
  files: new Map(),
  saveFile(name, data) {
    const id = crypto.randomUUID();
    this.files.set(id, data);
    return id;
  },
  readFile(id) {
    return this.files.get(id);
  },
  trashFile(id) {
    this.files.delete(id);
  },
};

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/api') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let result;
      try {
        result = handleRequest(JSON.parse(raw), store, deps);
      } catch {
        result = { ok: false, error: 'invalid_input' };
      }
      setTimeout(() => send(res, 200, MIME['.json'], JSON.stringify(result)), DELAY); // Apps-Script-Latenz andeuten
    });
    return;
  }

  if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed');

  if (url.pathname === '/config.js') return send(res, 200, MIME['.js'], "export const API_URL = '/api';\n");

  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.join(APP_DIR, rel);
  if (!file.startsWith(APP_DIR + path.sep)) return send(res, 403, 'text/plain', 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'text/plain', 'Not found');
    send(res, 200, MIME[path.extname(file)] || 'application/octet-stream', data);
  });
});

server.listen(PORT, () => console.log(`X-Punkt dev: http://localhost:${PORT}  (Anna/Ben/Carla, Passwort "test")`));
