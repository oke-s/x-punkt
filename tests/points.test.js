const test = require('node:test');
const assert = require('node:assert/strict');
const { handleRequest, computeRanking } = require('../backend/logic.js');
const { createMemoryStore } = require('../backend/memoryStore.js');
const { makeDeps, loginAs } = require('./helpers.js');

function setup() {
  let clock = 0;
  const store = createMemoryStore({
    users: ['Anna', 'Ben', 'Carla'].map((username) => ({ username, password: 'pw' })),
  });
  const deps = makeDeps({ now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, clock++)).toISOString() });
  const tokens = {};
  for (const u of ['Anna', 'Ben', 'Carla']) tokens[u] = loginAs(store, deps, u, 'pw');
  const as = (user) => (action, params = {}) => handleRequest({ action, token: tokens[user], ...params }, store, deps);
  const bier = as('Anna')('createCategory', { name: 'Bier' }).data.id;
  // Vergabe + Bestätigung durch eine unbeteiligte Person
  const give = (from, to, amount, params = {}) => {
    const res = as(from)('addPoints', { categoryId: bier, to, amount, ...params });
    if (!res.ok) return res;
    const judge = ['Anna', 'Ben', 'Carla'].find((u) => u !== from && u !== to);
    return as(judge)('decidePoint', { id: res.data.id, decision: 'approve' });
  };
  return { store, deps, as, bier, give };
}

test('approved points count in the ranking', () => {
  const { as, bier, give } = setup();
  assert.equal(give('Anna', 'Ben', 3).ok, true);
  assert.equal(give('Ben', 'Anna', -1).ok, true);
  const res = as('Carla')('getCategory', { id: bier });
  assert.deepEqual(res.data.category, { id: bier, name: 'Bier', label: 'Bier-Punkt', emoji: '' });
  assert.deepEqual(res.data.ranking, [
    { rank: 1, username: 'Ben', points: 3 },
    { rank: 2, username: 'Carla', points: 0 },
    { rank: 3, username: 'Anna', points: -1 },
  ]);
});

test('ties share rank', () => {
  const points = [
    { to_user: 'Carla', amount: 2 },
    { to_user: 'Ben', amount: 2 },
  ];
  assert.deepEqual(computeRanking(['Anna', 'Carla', 'Ben'], points), [
    { rank: 1, username: 'Ben', points: 2 },
    { rank: 1, username: 'Carla', points: 2 },
    { rank: 3, username: 'Anna', points: 0 },
  ]);
});

test('ranking ignores points to removed users', () => {
  assert.deepEqual(computeRanking(['Anna'], [{ to_user: 'Weg', amount: 5 }]), [{ rank: 1, username: 'Anna', points: 0 }]);
});

test('history newest first', () => {
  const { as, bier, give } = setup();
  give('Anna', 'Ben', 1, { reason: 'eins' });
  give('Ben', 'Carla', -2, { reason: 'zwei' });
  give('Carla', 'Anna', 3);
  const history = as('Anna')('getCategory', { id: bier }).data.history;
  assert.deepEqual(
    history.map(({ from, to, amount, reason }) => ({ from, to, amount, reason })),
    [
      { from: 'Carla', to: 'Anna', amount: 3, reason: '' },
      { from: 'Ben', to: 'Carla', amount: -2, reason: 'zwei' },
      { from: 'Anna', to: 'Ben', amount: 1, reason: 'eins' },
    ]
  );
  assert.ok(history.every((h) => typeof h.created_at === 'string' && h.created_at));
});

test('history with equal timestamps is reverse insertion order', () => {
  const t = '2026-12-15T12:00:00.000Z';
  const store = createMemoryStore({
    users: [{ username: 'Anna', password: 'pw' }],
    categories: [{ id: 'c1', name: 'X', created_by: 'Anna', created_at: t }],
    points: [1, 2, 3].map((amount) => ({ id: 'p' + amount, category_id: 'c1', from_user: 'Anna', to_user: 'Anna', amount, reason: '', created_at: t })),
  });
  const deps = makeDeps();
  const token = loginAs(store, deps, 'Anna', 'pw');
  const id = 'c1';
  const history = handleRequest({ action: 'getCategory', token, id }, store, deps).data.history;
  assert.deepEqual(history.map((h) => h.amount), [3, 2, 1]);
});

test('points are per category', () => {
  const { as, bier } = setup();
  const kaffee = as('Anna')('createCategory', { name: 'Kaffee' }).data.id;
  as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: 5 });
  const res = as('Anna')('getCategory', { id: kaffee }).data;
  assert.equal(res.history.length, 0);
  assert.ok(res.ranking.every((r) => r.points === 0));
});

test('to is trimmed and case-insensitive', () => {
  const { as, bier } = setup();
  const res = as('Anna')('addPoints', { categoryId: bier, to: ' ben ', amount: 1 });
  assert.equal(res.ok, true);
  assert.equal(res.data.to_user, 'Ben');
  assert.equal(res.data.from_user, 'Anna');
  assert.equal(res.data.category_id, bier);
});

test('invalid amount', () => {
  const { as, bier } = setup();
  for (const amount of [0, 1.5, 'abc', 1001, -1001, undefined, null, '', ' ']) {
    assert.deepEqual(
      as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount }),
      { ok: false, error: 'invalid_input' },
      `amount=${JSON.stringify(amount)}`
    );
  }
  const res = as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: '4' });
  assert.equal(res.ok, true);
  assert.equal(res.data.amount, 4);
  assert.equal(as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: -1000 }).ok, true);
});

test('unknown recipient and unknown category', () => {
  const { as, bier } = setup();
  assert.deepEqual(as('Anna')('addPoints', { categoryId: bier, to: 'Zoe', amount: 1 }), { ok: false, error: 'invalid_input' });
  assert.deepEqual(as('Anna')('addPoints', { categoryId: 'nope', to: 'Ben', amount: 1 }), { ok: false, error: 'not_found' });
  assert.deepEqual(as('Anna')('getCategory', { id: 'nope' }), { ok: false, error: 'not_found' });
});

test('reason trimmed, optional, max 140', () => {
  const { as, bier } = setup();
  assert.equal(as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: 1, reason: '  Runde  ' }).data.reason, 'Runde');
  assert.equal(as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: 1 }).data.reason, '');
  assert.equal(as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: 1, reason: 'x'.repeat(140) }).ok, true);
  assert.deepEqual(
    as('Anna')('addPoints', { categoryId: bier, to: 'Ben', amount: 1, reason: 'x'.repeat(141) }),
    { ok: false, error: 'invalid_input' }
  );
});

test('points actions require token', () => {
  const { store, deps, bier } = setup();
  assert.deepEqual(handleRequest({ action: 'addPoints', categoryId: bier, to: 'Ben', amount: 1 }, store, deps), { ok: false, error: 'unauthorized' });
  assert.deepEqual(handleRequest({ action: 'getCategory', id: bier }, store, deps), { ok: false, error: 'unauthorized' });
});
