const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadExport } = require('../../scripts/import.js');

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
