const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadExport, chunk, checkSize, callWorker } = require('../../scripts/import.js');

test('Beweis ohne Bild: Erwartung zählt nur gesendete Beweise', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-import-'));
  fs.writeFileSync(path.join(dir, 'daten.json'), JSON.stringify({
    users: [{ username: 'Anna' }], categories: [], points: [],
    proofs: [{ id: 'a', point_id: 'p' }, { id: 'b', point_id: 'p' }],
  }));
  fs.writeFileSync(path.join(dir, 'bilder-1.json'), JSON.stringify([{ id: 'a', data: 'AAAA' }, { id: 'b', data: '' }]));
  const { rows, expected, missing } = loadExport(dir, 'anna');
  assert.deepEqual(missing, ['b']);
  assert.equal(rows.proofs.length, 1);
  assert.equal(expected.proofs, 1);
});

test('chunk: at most 500 rows and about 1 MB per chunk, a huge row goes alone', () => {
  const small = Array.from({ length: 1201 }, (_, i) => ({ id: i }));
  assert.deepEqual(chunk(small).map((c) => c.length), [500, 500, 201]);
  const big = { id: 'big', data: 'x'.repeat(1.5 * 1024 * 1024) };
  const mid = { id: 'm', data: 'y'.repeat(400 * 1024) };
  const parts = chunk([mid, mid, big, mid, mid, mid]);
  assert.deepEqual(parts.map((c) => c.map((r) => r.id)), [['m', 'm'], ['big'], ['m', 'm'], ['m']]);
});

test('checkSize: ok, warn from 300 MB, abort from 450 MB', () => {
  const MB = 1024 * 1024;
  const rows = (mb) => ({ users: [], categories: [], points: [], proofs: [{ id: 'a', point_id: 'p', data: 'x'.repeat(mb * MB) }] });
  assert.equal(checkSize(rows(10)).level, 'ok');
  const warn = checkSize(rows(320));
  assert.equal(warn.level, 'warn');
  assert.match(warn.message, /500 MB/);
  const abort = checkSize(rows(460));
  assert.equal(abort.level, 'abort');
  assert.match(abort.message, /nichts hochgeladen/);
  assert.ok(abort.bytes > 460 * MB);
});

test('callWorker: non-JSON response gives a readable error with status and body start', async () => {
  const html = '<html>' + 'e'.repeat(500);
  const fetchFn = async () => ({ status: 503, text: async () => html });
  await assert.rejects(callWorker(fetchFn, 'u', 'k', 'importPut'), (e) => {
    assert.match(e.message, /importPut/);
    assert.match(e.message, /kein JSON/);
    assert.match(e.message, /503/);
    assert.ok(e.message.includes(html.slice(0, 200)) && !e.message.includes(html.slice(0, 250)));
    return true;
  });
});

test('callWorker: returns data, and reports table and row id on invalid_input', async () => {
  const ok = async () => ({ status: 200, text: async () => JSON.stringify({ ok: true, data: { n: 1 } }) });
  assert.deepEqual(await callWorker(ok, 'u', 'k', 'importCount'), { n: 1 });
  const bad = async () => ({ status: 200, text: async () => JSON.stringify({ ok: false, error: 'invalid_input', detail: { table: 'points', id: 'p7' } }) });
  await assert.rejects(callWorker(bad, 'u', 'k', 'importPut'), /invalid_input.*points.*p7/);
});
