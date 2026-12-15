const test = require('node:test');
const assert = require('node:assert/strict');
const { handleRequest } = require('../backend/logic.js');
const { createMemoryStore } = require('../backend/memoryStore.js');
const { makeDeps, loginAs } = require('./helpers.js');

function setup(points = []) {
  let clock = 0;
  const store = createMemoryStore({
    users: ['Anna', 'Ben', 'Carla'].map((username) => ({ username, password: 'pw' })),
    categories: [{ id: 'c1', name: 'Bier', created_by: 'Anna', created_at: '2026-01-01T00:00:00.000Z' }],
    points,
  });
  const deps = makeDeps({ now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, clock++)).toISOString() });
  const tokens = {};
  for (const u of ['Anna', 'Ben', 'Carla']) tokens[u] = loginAs(store, deps, u, 'pw');
  const as = (user) => (action, params = {}) => handleRequest({ action, token: tokens[user], ...params }, store, deps);
  const give = (from, to, amount, reason) => as(from)('addPoints', { categoryId: 'c1', to, amount, reason }).data;
  return { store, deps, as, give };
}

test('points to yourself are rejected (case-insensitive)', () => {
  const { as } = setup();
  for (const to of ['Anna', ' anna ']) {
    assert.deepEqual(as('Anna')('addPoints', { categoryId: 'c1', to, amount: 1 }), { ok: false, error: 'self_points' });
  }
});

test('a new point is open: not counted, not in history, listed as open per viewer', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3, 'Runde');
  assert.equal(p.status, 'offen');
  const forCarla = as('Carla')('getCategory', { id: 'c1' }).data;
  assert.ok(forCarla.ranking.every((r) => r.points === 0));
  assert.deepEqual(forCarla.history, []);
  assert.deepEqual(forCarla.open, [
    { id: p.id, from: 'Anna', to: 'Ben', amount: 3, reason: 'Runde', created_at: p.created_at, canDecide: true, canWithdraw: false, proofs: [] },
  ]);
  const forAnna = as('Anna')('getCategory', { id: 'c1' }).data.open[0];
  assert.equal(forAnna.canDecide, false);
  assert.equal(forAnna.canWithdraw, true);
  const forBen = as('Ben')('getCategory', { id: 'c1' }).data.open[0];
  assert.equal(forBen.canDecide, false);
  assert.equal(forBen.canWithdraw, false);
});

test('giver and recipient may not decide; an uninvolved user approves', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3);
  for (const who of ['Anna', 'Ben']) {
    assert.deepEqual(as(who)('decidePoint', { id: p.id, decision: 'approve' }), { ok: false, error: 'not_allowed' });
  }
  const res = as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 'bestätigt');
  const data = as('Anna')('getCategory', { id: 'c1' }).data;
  assert.deepEqual(data.open, []);
  assert.equal(data.ranking.find((r) => r.username === 'Ben').points, 3);
  assert.equal(data.history.length, 1);
  assert.equal(data.history[0].approved_by, 'Carla');
});

test('rejected points disappear and do not count', () => {
  const { as, give, store } = setup();
  const p = give('Anna', 'Ben', 3);
  assert.equal(as('Carla')('decidePoint', { id: p.id, decision: 'reject' }).data.status, 'abgelehnt');
  const data = as('Anna')('getCategory', { id: 'c1' }).data;
  assert.deepEqual(data.open, []);
  assert.deepEqual(data.history, []);
  assert.ok(data.ranking.every((r) => r.points === 0));
  const row = store.getPoints()[0];
  assert.equal(row.status, 'abgelehnt');
  assert.equal(row.decided_by, 'Carla');
  assert.ok(row.decided_at);
});

test('first decision wins', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3);
  as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  assert.deepEqual(as('Carla')('decidePoint', { id: p.id, decision: 'reject' }), { ok: false, error: 'already_decided' });
  assert.deepEqual(as('Anna')('withdrawPoint', { id: p.id }), { ok: false, error: 'already_decided' });
});

test('only the giver can withdraw an open point', () => {
  const { as, give, store } = setup();
  const p = give('Anna', 'Ben', 3);
  for (const who of ['Ben', 'Carla']) {
    assert.deepEqual(as(who)('withdrawPoint', { id: p.id }), { ok: false, error: 'not_allowed' });
  }
  assert.equal(as('Anna')('withdrawPoint', { id: p.id }).data.status, 'zurückgezogen');
  assert.deepEqual(as('Carla')('getCategory', { id: 'c1' }).data.open, []);
  assert.equal(store.getPoints()[0].status, 'zurückgezogen');
  assert.deepEqual(as('Carla')('decidePoint', { id: p.id, decision: 'approve' }), { ok: false, error: 'already_decided' });
});

test('decide/withdraw input errors', () => {
  const { as, give } = setup();
  const p = give('Anna', 'Ben', 3);
  assert.deepEqual(as('Carla')('decidePoint', { id: 'nope', decision: 'approve' }), { ok: false, error: 'not_found' });
  assert.deepEqual(as('Anna')('withdrawPoint', { id: 'nope' }), { ok: false, error: 'not_found' });
  for (const decision of [undefined, '', 'yes', 'APPROVE']) {
    assert.deepEqual(as('Carla')('decidePoint', { id: p.id, decision }), { ok: false, error: 'invalid_input' });
  }
});

test('legacy points (empty status) stay counted, including old self points', () => {
  const t = '2026-11-01T00:00:00.000Z';
  const { as } = setup([
    { id: 'a', category_id: 'c1', from_user: 'Anna', to_user: 'Anna', amount: 2, reason: '', created_at: t },
    { id: 'b', category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: 1, reason: '', created_at: t, status: '' },
  ]);
  const data = as('Carla')('getCategory', { id: 'c1' }).data;
  assert.equal(data.ranking.find((r) => r.username === 'Anna').points, 2);
  assert.equal(data.ranking.find((r) => r.username === 'Ben').points, 1);
  assert.equal(data.history.length, 2);
  assert.ok(data.history.every((h) => h.approved_by === ''));
  assert.deepEqual(data.open, []);
});

test('listCategories reports how many open points I may decide', () => {
  const { as, give } = setup();
  give('Anna', 'Ben', 1);
  give('Anna', 'Ben', 2);
  give('Ben', 'Carla', 1);
  const count = (who) => as(who)('listCategories').data[0].openForMe;
  assert.equal(count('Carla'), 2);
  assert.equal(count('Anna'), 1);
  assert.equal(count('Ben'), 0);
});

test('decide and withdraw require a token and take the lock', () => {
  const { store, give } = setup();
  const p = give('Anna', 'Ben', 1);
  let locks = 0;
  const deps = makeDeps({ withLock: (fn) => { locks++; return fn(); } });
  assert.deepEqual(handleRequest({ action: 'decidePoint', id: p.id, decision: 'approve' }, store, deps), { ok: false, error: 'unauthorized' });
  assert.deepEqual(handleRequest({ action: 'withdrawPoint', id: p.id }, store, deps), { ok: false, error: 'unauthorized' });
  assert.equal(locks, 2);
});
