// Lädt die drei Backend-Dateien wie Apps Script in einen gemeinsamen globalen Scope
// mit nachgebauten Google-Diensten und prüft doPost und sha256Hex.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createFakeSpreadsheet } = require('./fakeSpreadsheet.js');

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
    },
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
  Kategorien: [['id', 'name', 'created_by', 'created_at']],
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
    Kategorien: [['id', 'name', 'created_by', 'created_at']],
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
});
