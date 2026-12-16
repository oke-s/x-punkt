// Lokaler Entwicklungsserver: liefert app/ aus und beantwortet POST /api mit
// dem Worker-Code (worker/index.js) auf einer In-Memory-D1 (dev/d1.js).
// Seed-Nutzer: Anna, Ben, Carla – Passwort jeweils "test".
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createD1, applyMigrations } = require('./d1.js');
const { handleJson, productionDeps } = require('../worker/index.js');
const dbm = require('../worker/db.js');

const PORT = Number(process.env.PORT) || 8787;
const DELAY = Number(process.env.DELAY) || 0; // z. B. DELAY=2000 npm run dev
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

// In-Memory-D1 mit Seed; der Import gilt als abgeschlossen.
const db = createD1();
const ready = (async () => {
  await applyMigrations(db);
  for (const username of ['Anna', 'Ben', 'Carla']) {
    const salt = crypto.randomUUID();
    await dbm.insertUser(db, {
      username,
      salt,
      hash: await productionDeps.sha256Hex(salt + ':test'),
      is_admin: username === 'Anna' ? 1 : 0,
    });
  }
  await dbm.setMeta(db, 'import_done', '1');
})();

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/api') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', async () => {
      let result;
      try {
        await ready;
        result = await handleJson(JSON.parse(raw), { DB: db });
      } catch {
        result = { ok: false, error: 'invalid_input' };
      }
      setTimeout(() => send(res, 200, MIME['.json'], JSON.stringify(result)), DELAY); // Latenz andeuten, falls gewünscht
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

ready.then(() => server.listen(PORT, () => console.log(`X-Punkt dev: http://localhost:${PORT}  (Anna/Ben/Carla, Passwort "test")`)));
