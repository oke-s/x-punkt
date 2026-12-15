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
  Punkte: [['id', 'category_id', 'from_user', 'to_user', 'amount', 'reason', 'created_at']],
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
