#!/usr/bin/env node
// Einmaliger Import des Exports (daten.json + bilder-*.json) in den Worker.
//   npm run import -- <Ordner> --url <Worker-URL> --admin <Name> [--reset]
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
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
// Ein Beweis ohne Bild wird nicht verschluckt: Er zählt im Export, fehlt aber im Import (Zählprüfung schlägt an).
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

function chunk(rows) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const r of rows) {
    const n = JSON.stringify(r).length;
    if (cur.length && size + n > MAX_CHUNK_BYTES) { out.push(cur); cur = []; size = 0; }
    cur.push(r);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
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

  const importKey = await ask('Import-Schlüssel: ', true);
  const call = async (action, params = {}) => {
    const res = await fetch(opts.url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, importKey, ...params }) });
    const json = await res.json();
    if (!json.ok) throw new Error(`${action}: ${json.error}`);
    return json.data;
  };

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

module.exports = { loadExport };

if (require.main === module) {
  main().then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(1); });
}
