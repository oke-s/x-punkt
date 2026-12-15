const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/optimistic.js');

const base = () => ({
  category: { id: 'c1', name: 'Bier', label: 'Bier-Punkt' },
  ranking: [
    { rank: 1, username: 'Ben', points: 3 },
    { rank: 2, username: 'Anna', points: 0 },
    { rank: 2, username: 'Carla', points: 0 },
  ],
  history: [{ from: 'Anna', to: 'Ben', amount: 3, reason: '', created_at: '2026-12-15T10:00:00.000Z' }],
});

test('applyPending with no pending returns equal data', async () => {
  const { applyPending } = await load();
  assert.deepEqual(applyPending(base(), []), base());
});

test('applyPending adds pending entries on top of history (newest first) and marks them', async () => {
  const { applyPending } = await load();
  const p1 = { from: 'Anna', to: 'Carla', amount: 1, reason: 'a', created_at: '2026-12-15T11:00:00.000Z' };
  const p2 = { from: 'Anna', to: 'Carla', amount: 2, reason: 'b', created_at: '2026-12-15T11:01:00.000Z' };
  const out = applyPending(base(), [p1, p2]);
  assert.equal(out.history.length, 3);
  assert.deepEqual(out.history[0], { ...p2, pending: true });
  assert.deepEqual(out.history[1], { ...p1, pending: true });
  assert.equal(out.history[2].pending, undefined);
});

test('applyPending updates points, re-sorts and re-ranks like the backend', async () => {
  const { applyPending } = await load();
  const out = applyPending(base(), [
    { from: 'Anna', to: 'Carla', amount: 5, reason: '', created_at: 'x' },
    { from: 'Anna', to: 'Anna', amount: 3, reason: '', created_at: 'y' },
  ]);
  assert.deepEqual(out.ranking, [
    { rank: 1, username: 'Carla', points: 5 },
    { rank: 2, username: 'Anna', points: 3 },
    { rank: 2, username: 'Ben', points: 3 },
  ]);
});

test('applyPending ignores unknown recipients in the ranking and does not mutate input', async () => {
  const { applyPending } = await load();
  const input = base();
  const out = applyPending(input, [{ from: 'Anna', to: 'Zoe', amount: 1, reason: '', created_at: 'x' }]);
  assert.deepEqual(out.ranking, base().ranking);
  assert.deepEqual(input, base());
});
