const test = require('node:test');
const assert = require('node:assert/strict');
const { handleRequest } = require('../backend/logic.js');
const { createMemoryStore } = require('../backend/memoryStore.js');
const { makeDeps, loginAs } = require('./helpers.js');

const JPEG = '/9j/' + 'A'.repeat(20);

function setup(depsOverrides = {}) {
  let clock = 0;
  const store = createMemoryStore({
    users: ['Anna', 'Ben', 'Carla'].map((username) => ({ username, password: 'pw' })),
    categories: [{ id: 'c1', name: 'Bier', created_by: 'Anna', created_at: '2026-01-01T00:00:00.000Z' }],
  });
  const deps = makeDeps({ now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, clock++)).toISOString(), ...depsOverrides });
  const tokens = {};
  for (const u of ['Anna', 'Ben', 'Carla']) tokens[u] = loginAs(store, deps, u, 'pw');
  const as = (user) => (action, params = {}) => handleRequest({ action, token: tokens[user], ...params }, store, deps);
  const give = (from, to, amount) => as(from)('addPoints', { categoryId: 'c1', to, amount }).data;
  return { store, deps, as, give };
}

test('addProof stores the file and lists the proof on the point for everyone', () => {
  const { as, give, deps } = setup();
  const p = give('Anna', 'Ben', 3);
  const res = as('Carla')('addProof', { pointId: p.id, data: JPEG });
  assert.equal(res.ok, true);
  assert.equal(res.data.uploaded_by, 'Carla');
  assert.equal(deps.files.size, 1);
  const [file] = deps.files.values();
  assert.equal(file.data, JPEG);
  assert.equal(file.name, `${p.id}_${res.data.id}.jpg`);
  const open = as('Anna')('getCategory', { id: 'c1' }).data.open[0];
  assert.deepEqual(open.proofs, [{ id: res.data.id, uploaded_by: 'Carla', created_at: res.data.created_at }]);
});

test('addProof rejects bad input without storing a file', () => {
  const { as, give, deps } = setup();
  const p = give('Anna', 'Ben', 3);
  for (const data of ['', undefined, 'iVBORw0KGgo=', '/9j/abc$def', '/9j/AA===']) {
    assert.deepEqual(as('Carla')('addProof', { pointId: p.id, data }), { ok: false, error: 'invalid_input' });
  }
  assert.deepEqual(as('Carla')('addProof', { pointId: p.id, data: '/9j/' + 'A'.repeat(699997) }), { ok: false, error: 'too_large' });
  assert.deepEqual(as('Carla')('addProof', { pointId: 'nope', data: JPEG }), { ok: false, error: 'not_found' });
  const rejected = give('Anna', 'Ben', 1);
  as('Carla')('decidePoint', { id: rejected.id, decision: 'reject' });
  const withdrawn = give('Anna', 'Ben', 1);
  as('Anna')('withdrawPoint', { id: withdrawn.id });
  for (const id of [rejected.id, withdrawn.id]) {
    assert.deepEqual(as('Carla')('addProof', { pointId: id, data: JPEG }), { ok: false, error: 'not_found' });
  }
  assert.equal(deps.files.size, 0);
  assert.equal(as('Carla')('addProof', { pointId: p.id, data: '/9j/' + 'A'.repeat(699996) }).ok, true);
});

test('addProof allows a 5th but not a 6th proof', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3);
  for (let i = 0; i < 5; i++) assert.equal(as('Ben')('addProof', { pointId: p.id, data: JPEG }).ok, true);
  assert.deepEqual(as('Carla')('addProof', { pointId: p.id, data: JPEG }), { ok: false, error: 'too_many_proofs' });
});

test('addProof re-checks the limit under the lock and trashes the extra file', () => {
  let race = null;
  const { as, give, deps, store } = setup({
    withLock: (fn) => {
      if (race) { race(); race = null; }
      return fn();
    },
  });
  const p = give('Anna', 'Ben', 3);
  for (let i = 0; i < 4; i++) as('Ben')('addProof', { pointId: p.id, data: JPEG });
  race = () => store.addProof({ id: 'x', point_id: p.id, file_id: 'other', uploaded_by: 'Ben', created_at: 't' });
  const res = as('Carla')('addProof', { pointId: p.id, data: JPEG });
  assert.deepEqual(res, { ok: false, error: 'too_many_proofs' });
  const last = [...deps.files.values()].pop();
  assert.equal(last.trashed, true);
});

test('addProof does not write the file while holding the lock', () => {
  let locked = false;
  const { as, give } = setup({
    withLock: (fn) => { locked = true; try { return fn(); } finally { locked = false; } },
    saveFile: () => { assert.equal(locked, false); return 'f'; },
  });
  const p = give('Anna', 'Ben', 3);
  assert.equal(as('Carla')('addProof', { pointId: p.id, data: JPEG }).ok, true);
});

test('getProof returns the image data', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3);
  const { id } = as('Carla')('addProof', { pointId: p.id, data: JPEG }).data;
  assert.deepEqual(as('Ben')('getProof', { id }), { ok: true, data: { id, mime: 'image/jpeg', data: JPEG } });
  assert.deepEqual(as('Ben')('getProof', { id: 'nope' }), { ok: false, error: 'not_found' });
});

test('deleteProof: only the uploader (case-insensitive), file goes to trash', () => {
  const { as, give, deps, store } = setup();
  const p = give('Anna', 'Ben', 3);
  const { id } = as('Carla')('addProof', { pointId: p.id, data: JPEG }).data;
  assert.deepEqual(as('Anna')('deleteProof', { id }), { ok: false, error: 'not_allowed' });
  store.updateUser('Carla', { username: 'carla' });
  assert.deepEqual(as('Carla')('deleteProof', { id }), { ok: true, data: { id } });
  assert.deepEqual(as('Anna')('getCategory', { id: 'c1' }).data.open[0].proofs, []);
  assert.equal([...deps.files.values()][0].trashed, true);
  assert.deepEqual(as('Carla')('deleteProof', { id }), { ok: false, error: 'not_found' });
});

test('history entries carry point id and proofs, oldest proof first', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3);
  as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  const a = as('Ben')('addProof', { pointId: p.id, data: JPEG }).data;
  const b = as('Anna')('addProof', { pointId: p.id, data: JPEG }).data;
  const h = as('Carla')('getCategory', { id: 'c1' }).data.history[0];
  assert.equal(h.id, p.id);
  assert.deepEqual(h.proofs.map((x) => x.id), [a.id, b.id]);
});

test('proof actions require login', () => {
  const { store, deps } = setup();
  for (const action of ['addProof', 'getProof', 'deleteProof']) {
    assert.deepEqual(handleRequest({ action, id: 'x', pointId: 'x', data: JPEG }, store, deps), { ok: false, error: 'unauthorized' });
  }
});
