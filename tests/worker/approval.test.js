const test = require('node:test');
const assert = require('node:assert/strict');
const { setupAs } = require('./helpers.js');

async function setup(points = []) {
  let clock = 0;
  const ctx = await setupAs({
    users: ['Anna', 'Ben', 'Carla'].map((username) => ({ username, password: 'pw' })),
    categories: [{ id: 'c1', name: 'Bier', created_by: 'Anna', created_at: '2026-01-01T00:00:00.000Z' }],
    points,
    now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, clock++)).toISOString(),
  });
  const give = async (from, to, amount, reason) =>
    (await ctx.as(from)('addPoints', { categoryId: 'c1', to, amount, reason })).data;
  return { ...ctx, give };
}

test('points to yourself are rejected (case-insensitive)', async () => {
  const { as } = await setup();
  for (const to of ['Anna', ' anna ']) {
    assert.deepEqual(await as('Anna')('addPoints', { categoryId: 'c1', to, amount: 1 }), { ok: false, error: 'self_points' });
  }
});

test('a new point is open: not counted, not in history, listed as open per viewer', async () => {
  const { as, give } = await setup();
  const p = await give('Anna', 'Ben', 3, 'Runde');
  assert.equal(p.status, 'offen');
  const forCarla = (await as('Carla')('getCategory', { id: 'c1' })).data;
  assert.ok(forCarla.ranking.every((r) => r.points === 0));
  assert.deepEqual(forCarla.history, []);
  assert.deepEqual(forCarla.open, [
    { id: p.id, from: 'Anna', to: 'Ben', amount: 3, reason: 'Runde', created_at: p.created_at, canDecide: true, canWithdraw: false, proofs: [], reactions: [] },
  ]);
  const forAnna = (await as('Anna')('getCategory', { id: 'c1' })).data.open[0];
  assert.equal(forAnna.canDecide, false);
  assert.equal(forAnna.canWithdraw, true);
  const forBen = (await as('Ben')('getCategory', { id: 'c1' })).data.open[0];
  assert.equal(forBen.canDecide, false);
  assert.equal(forBen.canWithdraw, false);
});

test('giver and recipient may not decide; an uninvolved user approves', async () => {
  const { as, give } = await setup();
  const p = await give('Anna', 'Ben', 3);
  for (const who of ['Anna', 'Ben']) {
    assert.deepEqual(await as(who)('decidePoint', { id: p.id, decision: 'approve' }), { ok: false, error: 'not_allowed' });
  }
  const res = await as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 'bestätigt');
  const data = (await as('Anna')('getCategory', { id: 'c1' })).data;
  assert.deepEqual(data.open, []);
  assert.equal(data.ranking.find((r) => r.username === 'Ben').points, 3);
  assert.equal(data.history.length, 1);
  assert.equal(data.history[0].approved_by, 'Carla');
});

test('rejected points disappear and do not count', async () => {
  const { as, give, dbm, db } = await setup();
  const p = await give('Anna', 'Ben', 3);
  assert.equal((await as('Carla')('decidePoint', { id: p.id, decision: 'reject' })).data.status, 'abgelehnt');
  const data = (await as('Anna')('getCategory', { id: 'c1' })).data;
  assert.deepEqual(data.open, []);
  assert.deepEqual(data.history, []);
  assert.ok(data.ranking.every((r) => r.points === 0));
  const row = await dbm.pointById(db, p.id);
  assert.equal(row.status, 'abgelehnt');
  assert.equal(row.decided_by, 'Carla');
  assert.ok(row.decided_at);
});

test('first decision wins', async () => {
  const { as, give } = await setup();
  const p = await give('Anna', 'Ben', 3);
  await as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  assert.deepEqual(await as('Carla')('decidePoint', { id: p.id, decision: 'reject' }), { ok: false, error: 'already_decided' });
  assert.deepEqual(await as('Anna')('withdrawPoint', { id: p.id }), { ok: false, error: 'already_decided' });
});

test('parallel decisions: exactly one wins', async () => {
  const { as, give, dbm, db } = await setup();
  const p = await give('Anna', 'Ben', 3);
  const results = await Promise.all([
    as('Carla')('decidePoint', { id: p.id, decision: 'approve' }),
    as('Carla')('decidePoint', { id: p.id, decision: 'reject' }),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.deepEqual(results.find((r) => !r.ok), { ok: false, error: 'already_decided' });
  const winner = results.find((r) => r.ok);
  assert.equal((await dbm.pointById(db, p.id)).status, winner.data.status);
});

test('only the giver can withdraw an open point', async () => {
  const { as, give, dbm, db } = await setup();
  const p = await give('Anna', 'Ben', 3);
  for (const who of ['Ben', 'Carla']) {
    assert.deepEqual(await as(who)('withdrawPoint', { id: p.id }), { ok: false, error: 'not_allowed' });
  }
  assert.equal((await as('Anna')('withdrawPoint', { id: p.id })).data.status, 'zurückgezogen');
  assert.deepEqual((await as('Carla')('getCategory', { id: 'c1' })).data.open, []);
  assert.equal((await dbm.pointById(db, p.id)).status, 'zurückgezogen');
  assert.deepEqual(await as('Carla')('decidePoint', { id: p.id, decision: 'approve' }), { ok: false, error: 'already_decided' });
});

test('decide/withdraw input errors', async () => {
  const { as, give } = await setup();
  const p = await give('Anna', 'Ben', 3);
  assert.deepEqual(await as('Carla')('decidePoint', { id: 'nope', decision: 'approve' }), { ok: false, error: 'not_found' });
  assert.deepEqual(await as('Anna')('withdrawPoint', { id: 'nope' }), { ok: false, error: 'not_found' });
  for (const decision of [undefined, '', 'yes', 'APPROVE']) {
    assert.deepEqual(await as('Carla')('decidePoint', { id: p.id, decision }), { ok: false, error: 'invalid_input' });
  }
});

test('legacy points (empty status) stay counted, including old self points', async () => {
  const t = '2026-11-01T00:00:00.000Z';
  const { as } = await setup([
    { id: 'a', category_id: 'c1', from_user: 'Anna', to_user: 'Anna', amount: 2, reason: '', created_at: t },
    { id: 'b', category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: 1, reason: '', created_at: t, status: '' },
  ]);
  const data = (await as('Carla')('getCategory', { id: 'c1' })).data;
  assert.equal(data.ranking.find((r) => r.username === 'Anna').points, 2);
  assert.equal(data.ranking.find((r) => r.username === 'Ben').points, 1);
  assert.equal(data.history.length, 2);
  assert.ok(data.history.every((h) => h.approved_by === ''));
  assert.deepEqual(data.open, []);
});

test('listCategories reports how many open points I may decide', async () => {
  const { as, give } = await setup();
  await give('Anna', 'Ben', 1);
  await give('Anna', 'Ben', 2);
  await give('Ben', 'Carla', 1);
  const count = async (who) => (await as(who)('listCategories')).data[0].openForMe;
  assert.equal(await count('Carla'), 2);
  assert.equal(await count('Anna'), 1);
  assert.equal(await count('Ben'), 0);
});

test('decide and withdraw require a token', async () => {
  const { call, give } = await setup();
  const p = await give('Anna', 'Ben', 1);
  assert.deepEqual(await call('decidePoint', { id: p.id, decision: 'approve' }), { ok: false, error: 'unauthorized' });
  assert.deepEqual(await call('withdrawPoint', { id: p.id }), { ok: false, error: 'unauthorized' });
});
