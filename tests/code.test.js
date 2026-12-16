// Lädt die drei Backend-Dateien wie Apps Script in einen gemeinsamen globalen Scope
// mit nachgebauten Google-Diensten und prüft doPost und sha256Hex.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createFakeSpreadsheet } = require('./fakeSpreadsheet.js');

function fakeDrive() {
  const folders = new Map();
  const files = new Map();
  let n = 0;
  const makeFile = (blob, folderId) => {
    const id = `file-${++n}`;
    const file = { id, blob, folderId, trashed: false, getId: () => id, getBlob: () => blob, setTrashed(t) { file.trashed = t; } };
    files.set(id, file);
    return file;
  };
  return {
    folders,
    files,
    createFolder(name) {
      const id = `folder-${++n}`;
      folders.set(id, { name });
      return { getId: () => id };
    },
    getFolderById(id) {
      if (!folders.has(id)) throw new Error('no folder');
      return {
        // createFile(blob) oder createFile(name, inhalt, mime) wie in Apps Script
        createFile: (a, content, mime) => makeFile(content === undefined ? a : { name: a, content, mime, getBytes: () => [], getDataAsString: () => content }, id),
        getFiles: () => {
          const hits = [...files.values()].filter((f) => f.folderId === id && !f.trashed);
          let i = 0;
          return { hasNext: () => i < hits.length, next: () => hits[i++] };
        },
        getFilesByName: (name) => {
          const hits = [...files.values()].filter((f) => f.folderId === id && !f.trashed && f.blob.name === name);
          let i = 0;
          return { hasNext: () => i < hits.length, next: () => hits[i++] };
        },
      };
    },
    getFileById(id) {
      if (!files.has(id)) throw new Error('No item with the given ID could be found');
      return files.get(id);
    },
  };
}

function fakeProperties() {
  const props = {};
  const store = { getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); return store; }, deleteProperty: (k) => { delete props[k]; return store; } };
  return { props, getScriptProperties: () => store };
}

function loadAppsScript(spreadsheet, log = []) {
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush: () => log.push('flush') },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Wie in Apps Script: signierte Bytes (-128..127).
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      getUuid: () => crypto.randomUUID(),
      base64Decode: (b64) => Array.from(Buffer.from(b64, 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b + 256) % 256)).toString('base64'),
      newBlob: (bytes, type, name) => ({ bytes, type, name, getBytes: () => bytes }),
    },
    DriveApp: fakeDrive(),
    PropertiesService: fakeProperties(),
    Logger: { log: (m) => log.push('log:' + m) },
    LockService: { getScriptLock: () => ({ waitLock: () => log.push('lock'), releaseLock: () => log.push('release') }) },
  };
  vm.createContext(ctx);
  for (const f of ['logic.js', 'sheetStore.js', 'Code.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'backend', f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}

const sheets = () => ({
  Nutzer: [['username', 'password', 'salt', 'hash', 'token'], ['Anna', 'geheim', '', '', '']],
  Kategorien: [['id', 'name', 'created_by', 'created_at', 'emoji']],
  Punkte: [['id', 'category_id', 'from_user', 'to_user', 'amount', 'reason', 'created_at', 'status', 'decided_by', 'decided_at']],
});

test('sha256Hex matches node crypto', () => {
  const ctx = loadAppsScript(createFakeSpreadsheet(sheets()));
  const hex = vm.runInContext('appsScriptDeps().sha256Hex("salz:passwort-ä")', ctx);
  assert.equal(hex, crypto.createHash('sha256').update('salz:passwort-ä', 'utf8').digest('hex'));
});

test('withLock flushes sheet writes before releasing the lock', () => {
  const log = [];
  const ctx = loadAppsScript(createFakeSpreadsheet(sheets()), log);
  ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username: 'Anna', password: 'geheim' }) } });
  assert.deepEqual(log, ['lock', 'flush', 'release']);
});

test('doPost logs in and rejects bad JSON', () => {
  const ss = createFakeSpreadsheet(sheets());
  const ctx = loadAppsScript(ss);
  const res = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action: 'login', username: 'Anna', password: 'geheim' }) } }).text);
  assert.equal(res.ok, true);
  assert.equal(ss.data.Nutzer[1][1], '');
  assert.deepEqual(JSON.parse(ctx.doPost({ postData: { contents: '{kaputt' } }).text), { ok: false, error: 'invalid_input' });
  assert.deepEqual(JSON.parse(ctx.doPost(undefined).text), { ok: false, error: 'invalid_input' });
});

test('setupSheets adds missing columns to an existing sheet without touching data', () => {
  const rows = {
    Nutzer: [['username', 'password', 'salt', 'hash', 'token'], ['Anna', '', 's', 'h', 't']],
    Kategorien: [['id', 'name', 'created_by', 'created_at'], ['c1', 'Bier', 'Anna', 't0']],
    Punkte: [['id', 'category_id', 'from_user', 'to_user', 'amount', 'reason', 'created_at'], ['p0', 'c1', 'Anna', 'Ben', 3, '', 't0']],
  };
  const sheet = (data) => ({
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(0, ...data.map((r) => r.length)),
    getMaxRows: () => 1000,
    appendRow: (r) => data.push(r.slice()),
    setFrozenRows() {},
    getRange: (row, col, nr = 1, nc = 1) => ({
      getValues: () => data.slice(row - 1, row - 1 + nr).map((r) => Array.from({ length: nc }, (_, j) => (r[col - 1 + j] ?? ''))),
      setValue: (v) => { data[row - 1][col - 1] = v; },
      setValues: (vals) => vals.forEach((r, i) => r.forEach((v, j) => { data[row - 1 + i][col - 1 + j] = v; })),
      setNumberFormat() { return this; },
    }),
  });
  const ss = {
    getSheetByName: (n) => (rows[n] ? sheet(rows[n]) : null),
    insertSheet: (n) => { rows[n] = []; return sheet(rows[n]); },
  };
  const ctx = loadAppsScript(createFakeSpreadsheet({}));
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;
  ctx.setupSheets();
  assert.deepEqual(rows.Punkte[0], ['id', 'category_id', 'from_user', 'to_user', 'amount', 'reason', 'created_at', 'status', 'decided_by', 'decided_at']);
  assert.deepEqual(rows.Punkte[1], ['p0', 'c1', 'Anna', 'Ben', 3, '', 't0']);
  assert.deepEqual(rows.Nutzer[1], ['Anna', '', 's', 'h', 't']);
  assert.deepEqual(rows.Kategorien[0], ['id', 'name', 'created_by', 'created_at', 'emoji']);
  assert.deepEqual(rows.Kategorien[1], ['c1', 'Bier', 'Anna', 't0']);
});

test('setupSheets creates the proof folder once and stores its id', () => {
  const rows = {};
  const sheet = (data) => ({
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(0, ...data.map((r) => r.length)),
    getMaxRows: () => 1000,
    appendRow: (r) => data.push(r.slice()),
    setFrozenRows() {},
    getRange: () => ({ getValues: () => [data[0]], setValues() {}, setNumberFormat() { return this; } }),
  });
  const ss = {
    getSheetByName: (n) => (rows[n] ? sheet(rows[n]) : null),
    insertSheet: (n) => { rows[n] = []; return sheet(rows[n]); },
  };
  const ctx = loadAppsScript(createFakeSpreadsheet({}));
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;
  ctx.setupSheets();
  ctx.setupSheets();
  assert.deepEqual([...rows.Beweise[0]], ['id', 'point_id', 'file_id', 'uploaded_by', 'created_at']);
  assert.equal(ctx.DriveApp.folders.size, 1);
  const [[folderId, folder]] = [...ctx.DriveApp.folders];
  assert.equal(folder.name, 'X-Punkt Beweise');
  assert.equal(ctx.PropertiesService.props.PROOF_FOLDER_ID, folderId);
});

test('appsScriptDeps saveFile/readFile/trashFile use the proof folder', () => {
  const ctx = loadAppsScript(createFakeSpreadsheet(sheets()));
  const folderId = ctx.DriveApp.createFolder('X-Punkt Beweise').getId();
  ctx.PropertiesService.getScriptProperties().setProperty('PROOF_FOLDER_ID', folderId);
  const deps = vm.runInContext('appsScriptDeps()', ctx);
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 200]).toString('base64');
  const id = deps.saveFile('p1_b1.jpg', data);
  const file = ctx.DriveApp.files.get(id);
  assert.equal(file.folderId, folderId);
  assert.equal(file.blob.name, 'p1_b1.jpg');
  assert.equal(file.blob.type, 'image/jpeg');
  assert.equal(deps.readFile(id), data);
  deps.trashFile(id);
  assert.equal(file.trashed, true);
});

test('readOnly blocks writes and proof changes', () => {
  const ss = createFakeSpreadsheet(sheets());
  const ctx = loadAppsScript(ss);
  const call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  const token = call({ action: 'login', username: 'Anna', password: 'geheim' }).data.token;
  const cat = call({ action: 'createCategory', token, name: 'Bier' }).data;
  assert.equal(vm.runInContext('appsScriptDeps().isReadOnly()', ctx), false);
  ctx.PropertiesService.getScriptProperties().setProperty('READ_ONLY', '1');
  assert.equal(vm.runInContext('appsScriptDeps().isReadOnly()', ctx), true);
  const rows = JSON.stringify(ss.data);
  const maintenance = { ok: false, error: 'maintenance' };
  for (const body of [
    { action: 'createCategory', token, name: 'Wein' },
    { action: 'addPoints', token, categoryId: cat.id, to: 'Anna', amount: 1 },
    { action: 'decidePoint', token, id: 'x', decision: 'approve' },
    { action: 'withdrawPoint', token, id: 'x' },
    { action: 'addProof', token, pointId: 'x', data: '/9j/AAAA' },
    { action: 'deleteProof', token, id: 'x' },
  ]) {
    assert.deepEqual(call(body), maintenance, body.action);
  }
  assert.equal(JSON.stringify(ss.data), rows);
  // Lesen und Login mit Token gehen weiter.
  assert.equal(call({ action: 'listCategories', token }).ok, true);
  assert.equal(call({ action: 'login', username: 'Anna', password: 'geheim' }).data.token, token);
});

function exportSetup(proofCount) {
  const rows = sheets();
  rows.Nutzer[1] = ['Anna', '', 's', 'h', 't'];
  rows.Nutzer.push(['Ben', 'pw', '', '', '']);
  rows.Kategorien.push(['c1', 'Bier', 'Anna', 't0', '🍺']);
  rows.Punkte.push(['p1', 'c1', 'Anna', 'Ben', 3, 'Grund', 't1', 'bestätigt', 'Ben', 't2']);
  rows.Beweise = [['id', 'point_id', 'file_id', 'uploaded_by', 'created_at']];
  const ctx = loadAppsScript(createFakeSpreadsheet(rows));
  const proofFolder = ctx.DriveApp.createFolder('X-Punkt Beweise').getId();
  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Beweise');
  for (let i = 1; i <= proofCount; i++) {
    const file = ctx.DriveApp.getFolderById(proofFolder).createFile({ name: `img${i}`, getBytes: () => [i % 100] });
    ctx.Utilities.base64Encode = (bytes) => Buffer.from(bytes.map((b) => (b + 256) % 256)).toString('base64');
    sheet.appendRow([`b${i}`, 'p1', file.getId(), 'Ben', `t${i}`]);
  }
  const exported = () => {
    const folder = [...ctx.DriveApp.folders].find(([, f]) => f.name === 'X-Punkt Export');
    const files = [...ctx.DriveApp.files.values()].filter((f) => folder && f.folderId === folder[0] && !f.trashed);
    return Object.fromEntries(files.map((f) => [f.blob.name, JSON.parse(f.blob.content)]));
  };
  return { ctx, exported, props: ctx.PropertiesService.props };
}

test('exportAll writes data and image files in resumable passes', () => {
  const { ctx, exported, props } = exportSetup(85);
  // Uhr springt pro Aufruf um 100 s: Start, dann eine Prüfung vor jeder Bilderdatei -> 2 Dateien pro Durchgang.
  const clock = () => { clock.t += 100000; return clock.t; };
  const pass = () => { clock.t = -100000; const before = ctx.Logger.log; const logs = []; ctx.Logger.log = (m) => logs.push(m); ctx.exportAll(clock); ctx.Logger.log = before; return logs; };

  let logs = pass();
  assert.equal(props.READ_ONLY, '1');
  assert.deepEqual(logs, ['bitte nochmal ausführen']);
  let files = exported();
  assert.deepEqual(Object.keys(files).sort(), ['bilder-1.json', 'bilder-2.json', 'daten.json']);
  assert.equal(files['bilder-1.json'].length, 40);
  assert.equal(files['bilder-2.json'].length, 40);
  assert.equal(props.EXPORT_NEXT, '80');

  const daten = files['daten.json'];
  assert.deepEqual(daten.users, [
    { username: 'Anna', password: '', salt: 's', hash: 'h', token: 't' },
    { username: 'Ben', password: 'pw', salt: '', hash: '', token: '' },
  ]);
  assert.equal(daten.categories[0].emoji, '🍺');
  assert.equal(daten.points[0].id, 'p1');
  assert.equal(daten.proofs.length, 85);
  assert.deepEqual(Object.keys(daten.proofs[0]).sort(), ['created_at', 'id', 'point_id', 'uploaded_by']);

  logs = pass();
  assert.deepEqual(logs, ['fertig']);
  files = exported();
  assert.equal(files['bilder-3.json'].length, 5);
  const all = [1, 2, 3].flatMap((n) => files[`bilder-${n}.json`]);
  assert.deepEqual(all.map((b) => b.id), Array.from({ length: 85 }, (_, i) => `b${i + 1}`));
  assert.equal(all[6].data, Buffer.from([7]).toString('base64'));

  // Noch einmal: nur "fertig", keine doppelten Dateien.
  const count = ctx.DriveApp.files.size;
  logs = pass();
  assert.deepEqual(logs, ['fertig']);
  assert.equal(ctx.DriveApp.files.size, count);
  assert.equal(Object.keys(exported()).length, 4);
});

test('exportAll after abort (READ_ONLY cleared) starts fresh: new snapshot, no stale image files', () => {
  const { ctx, exported, props } = exportSetup(85);
  const clock = () => { clock.t += 100000; return clock.t; };
  clock.t = -100000;
  ctx.Logger.log = () => {};
  ctx.exportAll(clock);
  assert.equal(props.EXPORT_NEXT, '80');
  assert.deepEqual(Object.keys(exported()).sort(), ['bilder-1.json', 'bilder-2.json', 'daten.json']);
  // Abbruch: READ_ONLY gelöscht, Nutzer schreiben weiter.
  delete props.READ_ONLY;
  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheetByName('Punkte').appendRow(['pNEU', 'c1', 'Ben', 'Anna', 2, '', 't9', 'offen', '', '']);
  // Neuer Lauf mit Beweisen weniger als zuvor: alte bilder-2.json dürfte nicht stehen bleiben.
  ss.data.Beweise.splice(11);
  ctx.exportAll();
  assert.equal(props.READ_ONLY, '1');
  const files = exported();
  assert.deepEqual(Object.keys(files).sort(), ['bilder-1.json', 'daten.json']);
  assert.ok(files['daten.json'].points.some((p) => p.id === 'pNEU'));
  assert.equal(files['daten.json'].proofs.length, 10);
  assert.equal(files['bilder-1.json'].length, 10);
});

test('exportAll with no proofs finishes in one pass', () => {
  const { ctx, exported } = exportSetup(0);
  const logs = [];
  ctx.Logger.log = (m) => logs.push(m);
  ctx.exportAll();
  assert.deepEqual(logs, ['fertig']);
  assert.deepEqual(Object.keys(exported()), ['daten.json']);
});

test('readOnly set while a write waits for the lock is re-checked inside the lock', () => {
  const ss = createFakeSpreadsheet(sheets());
  const ctx = loadAppsScript(ss);
  const call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  const token = call({ action: 'login', username: 'Anna', password: 'geheim' }).data.token;
  const cat = call({ action: 'createCategory', token, name: 'Bier' }).data;
  const p = call({ action: 'addPoints', token, categoryId: cat.id, to: 'Anna', amount: 1 });
  // addPoints an sich selbst ist verboten; Punkt direkt anlegen.
  ss.data.Punkte.push(['p1', cat.id, 'Ben', 'Anna', 1, '', 't', 'offen', '', '']);
  const proofFolder = ctx.DriveApp.createFolder('X-Punkt Beweise').getId();
  ctx.PropertiesService.getScriptProperties().setProperty('PROOF_FOLDER_ID', proofFolder);
  ss.data.Beweise = [['id', 'point_id', 'file_id', 'uploaded_by', 'created_at']];
  const before = JSON.stringify(ss.data);
  const filesBefore = ctx.DriveApp.files.size;
  // Das Flag kippt, während der Request auf den Lock wartet.
  const realLock = ctx.LockService.getScriptLock;
  ctx.LockService.getScriptLock = () => {
    const l = realLock();
    return { waitLock: (ms) => { ctx.PropertiesService.getScriptProperties().setProperty('READ_ONLY', '1'); l.waitLock(ms); }, releaseLock: () => l.releaseLock() };
  };
  for (const body of [
    { action: 'createCategory', token, name: 'Wein' },
    { action: 'decidePoint', token, id: 'p1', decision: 'reject' },
    { action: 'addProof', token, pointId: 'p1', data: '/9j/AAAA' },
  ]) {
    ctx.PropertiesService.props.READ_ONLY = '0';
    assert.deepEqual(call(body), { ok: false, error: 'maintenance' }, body.action);
  }
  assert.equal(JSON.stringify(ss.data), before);
  // addProof hat die Datei schon gespeichert: sie muss im Papierkorb landen.
  const added = [...ctx.DriveApp.files.values()].slice(filesBefore);
  assert.equal(added.length, 1);
  assert.equal(added[0].trashed, true);
  // deleteProof im Lock
  ss.data.Beweise.push(['b1', 'p1', 'file-x', 'Anna', 't']);
  const before2 = JSON.stringify(ss.data);
  ctx.PropertiesService.props.READ_ONLY = '0';
  assert.deepEqual(call({ action: 'deleteProof', token, id: 'b1' }), { ok: false, error: 'maintenance' });
  assert.equal(JSON.stringify(ss.data), before2);
});

test('exportAll sets READ_ONLY and reads the data under the script lock', () => {
  const log = [];
  const rows = sheets();
  rows.Beweise = [['id', 'point_id', 'file_id', 'uploaded_by', 'created_at']];
  const ctx = loadAppsScript(createFakeSpreadsheet(rows), log);
  const props = ctx.PropertiesService.getScriptProperties();
  const realSet = props.setProperty;
  props.setProperty = (k, v) => { log.push('set:' + k); return realSet(k, v); };
  const real = ctx.SpreadsheetApp.getActiveSpreadsheet();
  const orig = real.getSheetByName;
  real.getSheetByName = (n) => { log.push('read:' + n); return orig(n); };
  ctx.Logger.log = () => {};
  ctx.exportAll();
  const iLock = log.indexOf('lock');
  const iRel = log.indexOf('release');
  assert.ok(iLock >= 0 && iRel > iLock);
  assert.ok(log.indexOf('set:READ_ONLY') > iLock && log.indexOf('set:READ_ONLY') < iRel);
  const reads = log.map((e, i) => [e, i]).filter(([e]) => e.startsWith('read:'));
  assert.ok(reads.length >= 4);
  assert.ok(reads.slice(0, 4).every(([, i]) => i > iLock && i < iRel));
});

test('exportAll exports the proofs of the first-pass snapshot, not the live sheet', () => {
  const { ctx, exported, props } = exportSetup(85);
  const clock = () => { clock.t += 100000; return clock.t; };
  clock.t = -100000;
  ctx.Logger.log = () => {};
  ctx.exportAll(clock);
  assert.equal(props.EXPORT_NEXT, '80');
  // Zwischen den Durchgängen ändert sich das Sheet (z. B. durch einen Fehler im Sperr-Modus).
  const data = ctx.SpreadsheetApp.getActiveSpreadsheet().data.Beweise;
  data.splice(81, 1); // b81 entfernt: alle Positionen verschieben sich
  data.push(['bNEU', 'p1', 'file-1', 'Ben', 'tx']);
  ctx.exportAll();
  const files = exported();
  const ids = [1, 2, 3].flatMap((n) => files[`bilder-${n}.json`].map((b) => b.id));
  assert.deepEqual(ids, files['daten.json'].proofs.map((b) => b.id));
  assert.equal(ids.length, 85);
  assert.ok(!ids.includes('bNEU'));
  // b81 steht nicht mehr im Sheet: kein Bild mehr auffindbar, aber nicht übersprungen; b82 behält sein Bild.
  assert.deepEqual(files['bilder-3.json'].map((b) => b.id), ['b81', 'b82', 'b83', 'b84', 'b85']);
  assert.equal(files['bilder-3.json'][0].data, '');
  assert.equal(files['bilder-3.json'][1].data, Buffer.from([82]).toString('base64'));
});

test('exportAll: only a missing Drive file counts as missing image; other errors abort the pass', () => {
  const { ctx, exported, props } = exportSetup(5);
  const logs = [];
  ctx.Logger.log = (m) => logs.push(m);
  const sheet = ctx.SpreadsheetApp.getActiveSpreadsheet().data.Beweise;
  ctx.DriveApp.files.get(sheet[2][2]).trashedForever = true;
  const realGet = ctx.DriveApp.getFileById;
  const missingId = sheet[2][2];
  // anderer Fehler: Durchgang bricht ab, Fortschritt bleibt
  ctx.DriveApp.getFileById = (id) => { if (id === missingId) throw new Error('Service invoked too many times: drive'); return realGet(id); };
  assert.throws(() => ctx.exportAll(), /too many times/);
  assert.equal(props.EXPORT_NEXT, '0');
  assert.deepEqual(Object.keys(exported()), ['daten.json']);
  // jetzt ist die Datei wirklich weg: wird als fehlend gezählt
  ctx.DriveApp.getFileById = (id) => { if (id === missingId) throw new Error('No item with the given ID could be found'); return realGet(id); };
  logs.length = 0;
  ctx.exportAll();
  const imgs = exported()['bilder-1.json'];
  assert.equal(imgs.length, 5);
  assert.equal(imgs[1].data, '');
  assert.ok(imgs[0].data);
  assert.equal(logs[logs.length - 1], 'fertig (1 Bild(er) fehlen in Drive)');
  ctx.exportAll();
  assert.equal(logs[logs.length - 1], 'fertig (1 Bild(er) fehlen in Drive)');
});

test('exportAll: an unrecognised (localized) read error is retried twice, then counted as missing', () => {
  const { ctx, exported, props } = exportSetup(5);
  const logs = [];
  ctx.Logger.log = (m) => logs.push(m);
  const sheet = ctx.SpreadsheetApp.getActiveSpreadsheet().data.Beweise;
  const badId = sheet[2][2];
  const realGet = ctx.DriveApp.getFileById;
  ctx.DriveApp.getFileById = (id) => { if (id === badId) throw new Error('Ausnahme: Kein Element mit der angegebenen Kennung vorhanden'); return realGet(id); };
  for (let pass = 1; pass <= 2; pass++) {
    assert.throws(() => ctx.exportAll(), (e) => e.message.includes('b2') && e.message.includes('Kein Element'));
    assert.equal(props.EXPORT_NEXT, '0');
  }
  ctx.exportAll();
  assert.equal(exported()['bilder-1.json'][1].data, '');
  assert.equal(logs[logs.length - 1], 'fertig (1 Bild(er) fehlen in Drive)');
  assert.ok(logs.some((m) => m.includes('b2')));
  assert.ok(!props.EXPORT_FAILS || props.EXPORT_FAILS === '{}');
});

test('exportAll: a transient read error that succeeds on retry is not counted as missing', () => {
  const { ctx, exported, props } = exportSetup(5);
  const logs = [];
  ctx.Logger.log = (m) => logs.push(m);
  const sheet = ctx.SpreadsheetApp.getActiveSpreadsheet().data.Beweise;
  const badId = sheet[2][2];
  const realGet = ctx.DriveApp.getFileById;
  let fail = true;
  ctx.DriveApp.getFileById = (id) => { if (id === badId && fail) throw new Error('Service error: Drive'); return realGet(id); };
  assert.throws(() => ctx.exportAll(), /b2/);
  fail = false;
  ctx.exportAll();
  assert.ok(exported()['bilder-1.json'][1].data);
  assert.equal(logs[logs.length - 1], 'fertig');
  // Zähler wurde zurückgesetzt: ein späterer einzelner Fehler derselben Datei zählt wieder bei 1.
  assert.ok(!props.EXPORT_FAILS || props.EXPORT_FAILS === '{}');
});

test('exportAll: two permanently unreadable proofs in one batch still terminate', () => {
  const { ctx, exported } = exportSetup(5);
  const logs = [];
  ctx.Logger.log = (m) => logs.push(m);
  const sheet = ctx.SpreadsheetApp.getActiveSpreadsheet().data.Beweise;
  const bad = new Set([sheet[2][2], sheet[4][2]]);
  const realGet = ctx.DriveApp.getFileById;
  ctx.DriveApp.getFileById = (id) => { if (bad.has(id)) throw new Error('Kein Element vorhanden'); return realGet(id); };
  let passes = 0;
  while (logs[logs.length - 1] !== 'fertig (2 Bild(er) fehlen in Drive)') {
    assert.ok(++passes <= 6, 'terminates');
    try { ctx.exportAll(); } catch (e) { assert.match(e.message, /Kein Element/); }
  }
  const imgs = exported()['bilder-1.json'];
  assert.deepEqual(imgs.map((b) => b.data === ''), [false, true, false, true, false]);
});
