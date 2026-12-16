#!/usr/bin/env node
// Einmaliger Import des Exports (daten.json + bilder-*.json) in den Worker.
//   npm run import -- <Ordner> --url <Worker-URL> --admin <Name> [--reset]
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const MAX_CHUNK_BYTES = 1024 * 1024;
const MAX_CHUNK_ROWS = 500;
// D1 im kostenlosen Tarif: 500 MB pro Datenbank (5 GB gelten pro Konto).
const MB = 1024 * 1024;
const SIZE_WARN_BYTES = 300 * MB;
const SIZE_ABORT_BYTES = 450 * MB;
const TABLES = ['users', 'categories', 'points', 'proofs'];

function parseArgs(argv) {
  const opts = { reset: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url') opts.url = argv[++i];
    else if (argv[i] === '--admin') opts.admin = argv[++i];
    else if (argv[i] === '--reset') opts.reset = true;
    else rest.push(argv[i]);
  }
  opts.dir = rest[0];
  return opts;
}

// Liest den Export und fügt Beweis-Metadaten und Bilddaten (per id) zusammen.
// Ein Beweis ohne Bild wird nicht verschluckt: Er wird mit Warnung übersprungen und die erwartete Anzahl
// (Zählprüfung) entsprechend angepasst.
function loadExport(dir, admin) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, 'daten.json'), 'utf8'));
  const images = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => /^bilder-.*\.json$/.test(n)).sort()) {
    for (const { id, data: b64 } of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) images.set(String(id), b64);
  }
  const key = (s) => String(s).trim().toLowerCase();
  if (!data.users.some((u) => key(u.username) === key(admin))) {
    throw new Error(`Admin "${admin}" kommt in den Nutzern nicht vor.`);
  }
  const missing = [];
  const rows = {
    users: data.users.map((u) => (key(u.username) === key(admin) ? { ...u, admin: true } : u)),
    categories: data.categories,
    points: data.points.map((p) => ({ ...p, amount: parseInt(p.amount, 10) })),
    proofs: [],
  };
  for (const p of data.proofs) {
    if (images.has(String(p.id)) && images.get(String(p.id))) rows.proofs.push({ ...p, data: images.get(String(p.id)) });
    else missing.push(p.id);
  }
  // Erwartet wird, was tatsächlich gesendet wird: Beweise ohne Bild fehlen im Export und werden übersprungen.
  const expected = Object.fromEntries(TABLES.map((t) => [t, rows[t].length]));
  return { rows, expected, missing };
}

// Teilt Zeilen in Portionen: höchstens maxBytes (JSON-Länge) und maxRows Zeilen. Ein einzelnes
// größeres Bild bekommt eine eigene Portion.
function chunk(rows, maxBytes = MAX_CHUNK_BYTES, maxRows = MAX_CHUNK_ROWS) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const r of rows) {
    const n = JSON.stringify(r).length;
    if (cur.length && (size + n > maxBytes || cur.length >= maxRows)) { out.push(cur); cur = []; size = 0; }
    cur.push(r);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

// Grobe Größe, die in D1 landet: Bilddaten (Base64-Text) plus JSON-Länge der übrigen Zeilen.
// level: 'ok' | 'warn' (ab 300 MB) | 'abort' (ab 450 MB).
function checkSize(rows) {
  const imageBytes = rows.proofs.reduce((n, p) => n + Buffer.byteLength(String(p.data || '')), 0);
  const otherBytes = ['users', 'categories', 'points'].reduce((n, t) => n + JSON.stringify(rows[t]).length, 0)
    + rows.proofs.reduce((n, p) => n + JSON.stringify({ ...p, data: '' }).length, 0);
  const bytes = imageBytes + otherBytes;
  const mb = (bytes / MB).toFixed(0);
  if (bytes > SIZE_ABORT_BYTES) {
    return { bytes, level: 'abort', message: `Abbruch: Der Export ist etwa ${mb} MB groß. Eine D1-Datenbank im kostenlosen Tarif fasst nur 500 MB, es wurde nichts hochgeladen. Bilder verkleinern oder auf einen bezahlten Tarif wechseln.` };
  }
  if (bytes > SIZE_WARN_BYTES) {
    return { bytes, level: 'warn', message: `Warnung: Der Export ist etwa ${mb} MB groß. Eine D1-Datenbank im kostenlosen Tarif fasst nur 500 MB, der Platz wird knapp.` };
  }
  return { bytes, level: 'ok', message: '' };
}

// Ruft eine Import-Aktion des Workers auf und liefert dessen data. Auch Nicht-JSON-Antworten
// (z. B. eine HTML-Fehlerseite von Cloudflare) ergeben eine lesbare Fehlermeldung.
async function callWorker(fetchFn, url, importKey, action, params = {}) {
  const res = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, importKey, ...params }) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${action}: Antwort ist kein JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (!json.ok) {
    const d = json.detail ? ` (Tabelle ${json.detail.table}, Zeile ${json.detail.id})` : '';
    throw new Error(`${action}: ${json.error}${d}`);
  }
  return json.data;
}

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.dir || !opts.url || !opts.admin) {
    console.error('Aufruf: npm run import -- <Ordner> --url <Worker-URL> --admin <Name> [--reset]');
    return 1;
  }
  const { rows, expected, missing } = loadExport(opts.dir, opts.admin);
  if (missing.length) console.warn(`Warnung: ${missing.length} Beweis(e) ohne Bild im Export, werden übersprungen (erwartete Anzahl entsprechend angepasst): ${missing.join(', ')}`);

  const size = checkSize(rows);
  if (size.level === 'abort') { console.error(size.message); return 1; }
  if (size.level === 'warn') console.warn(size.message);

  const importKey = await ask('Import-Schlüssel: ', true);
  const call = (action, params) => callWorker(fetch, opts.url, importKey, action, params);

  if (opts.reset) { await call('importReset'); console.log('Datenbank geleert.'); }
  for (const table of TABLES) {
    const parts = chunk(rows[table]);
    let done = 0;
    for (const part of parts) {
      await call('importPut', { table, rows: part });
      done += part.length;
      process.stdout.write(`\r${table}: ${done}/${rows[table].length}`);
    }
    process.stdout.write(`\r${table}: ${done}/${rows[table].length}\n`);
  }

  const actual = await call('importCount');
  const diffs = TABLES.filter((t) => actual[t] !== expected[t]);
  if (diffs.length) {
    console.error('Zählprüfung fehlgeschlagen:');
    diffs.forEach((t) => console.error(`  ${t}: Export ${expected[t]}, Datenbank ${actual[t]}`));
    return 1;
  }
  console.log('Zählprüfung ok: ' + TABLES.map((t) => `${t} ${actual[t]}`).join(', '));
  const answer = (await ask('Abschließen? (j/n) ')).trim().toLowerCase();
  if (answer !== 'j') { console.log('Nicht abgeschlossen. Der Import kann erneut laufen.'); return 0; }
  await call('importFinish');
  console.log('Import abgeschlossen. Der Import-Weg ist jetzt gesperrt.');
  return 0;
}

module.exports = { loadExport, chunk, checkSize, callWorker };

if (require.main === module) {
  main().then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(1); });
}
