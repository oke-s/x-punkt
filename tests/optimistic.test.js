const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/optimistic.js');

const base = () => ({
  category: { id: 'c1', name: 'Bier', label: 'Bier-Punkt' },
  ranking: [
    { rank: 1, username: 'Ben', points: 3 },
    { rank: 2, username: 'Anna', points: 0 },
  ],
  history: [{ from: 'Carla', to: 'Ben', amount: 3, reason: '', created_at: 't0', approved_by: 'Anna' }],
  open: [{ id: 'p1', from: 'Ben', to: 'Anna', amount: 1, reason: '', created_at: 't1', canDecide: false, canWithdraw: false }],
});

test('applyPending with no pending returns equal data', async () => {
  const { applyPending } = await load();
  assert.deepEqual(applyPending(base(), []), base());
});

test('pending (still sending) entries go on top of the open list, newest first, ranking untouched', async () => {
  const { applyPending } = await load();
  const p1 = { from: 'Anna', to: 'Carla', amount: 1, reason: 'a', created_at: 't2' };
  const p2 = { from: 'Anna', to: 'Ben', amount: 2, reason: 'b', created_at: 't3' };
  const out = applyPending(base(), [p1, p2]);
  assert.deepEqual(out.open.slice(0, 2), [
    { ...p2, saving: true, canDecide: false, canWithdraw: false, proofs: [] },
    { ...p1, saving: true, canDecide: false, canWithdraw: false, proofs: [] },
  ]);
  assert.deepEqual(out.open[2], base().open[0]);
  assert.deepEqual(out.ranking, base().ranking);
  assert.deepEqual(out.history, base().history);
});

test('applyPending works with cached data from before open existed and does not mutate input', async () => {
  const { applyPending } = await load();
  const old = base();
  delete old.open;
  const copy = JSON.parse(JSON.stringify(old));
  const out = applyPending(old, [{ from: 'Anna', to: 'Ben', amount: 1, reason: '', created_at: 'x' }]);
  assert.equal(out.open.length, 1);
  assert.deepEqual(old, copy);
});

test('openFromPoint maps a server point row to an open entry for its giver', async () => {
  const { openFromPoint } = await load();
  assert.deepEqual(
    openFromPoint({ id: 'p9', category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: -2, reason: 'r', created_at: 't', status: 'offen' }),
    { id: 'p9', from: 'Anna', to: 'Ben', amount: -2, reason: 'r', created_at: 't', canDecide: false, canWithdraw: true, proofs: [] }
  );
});

test('savedPointEffect: open points wait, approved ones count', async () => {
  const { savedPointEffect } = await load();
  assert.equal(savedPointEffect({ status: 'offen' }), 'open');
  assert.equal(savedPointEffect({ status: 'bestätigt' }), 'counted');
});
