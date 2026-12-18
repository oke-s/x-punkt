const test = require('node:test');
const assert = require('node:assert/strict');
const { setupAs } = require('./helpers.js');

const cat = (id, name, emoji) => ({ id, name, created_by: 'Anna', created_at: '2026-12-01', emoji });
const START = Date.parse('2026-12-15T12:00:00.000Z');

async function setup(members) {
  const clock = { t: START };
  const ctx = await setupAs({
    users: [
      { username: 'Anna', password: 'pw' },
      { username: 'Ben', password: 'pw' },
      { username: 'Carla', password: 'pw' },
    ],
    categories: [cat('c1', 'Bier', '🍺'), cat('c2', 'Kaffee', '☕'), cat('c3', 'Duo', '')],
    members: { c3: ['Anna', 'Ben'], ...members },
    now: () => new Date(clock.t).toISOString(),
  });
  const later = () => { clock.t += 60000; };
  const ben = ctx.as('Ben');
  // Ben startet (erstes news), dann vergeht Zeit.
  const start = async () => { await ben('news'); later(); };
  const give = async (from, categoryId, amount, reason = '') => {
    const res = await ctx.as(from)('addPoints', { categoryId, to: 'Ben', amount, reason });
    assert.equal(res.ok, true, res.error);
    later();
    return res.data;
  };
  const approve = async (by, id) => {
    const res = await ctx.as(by)('decidePoint', { id, decision: 'approve' });
    assert.equal(res.ok, true, res.error);
    later();
  };
  const seen = async () => (await ctx.db.prepare("SELECT seen_until FROM users WHERE username = 'Ben'").first()).seen_until;
  return { ...ctx, clock, later, ben, start, give, approve, seen };
}

test('first call only starts the clock', async () => {
  const ctx = await setup();
  assert.deepEqual((await ctx.ben('news')).data, { points: [], more: 0, until: '', rank: null });
  assert.equal(await ctx.seen(), '2026-12-15T12:00:00.000Z');
});

test('counted points after seen show up', async () => {
  const ctx = await setup();
  await ctx.start();
  const p = await ctx.give('Anna', 'c1', 2, 'Runde');
  await ctx.approve('Carla', p.id);
  const { data } = await ctx.ben('news');
  assert.equal(data.points.length, 1);
  const n = data.points[0];
  assert.equal(n.from, 'Anna');
  assert.equal(n.amount, 2);
  assert.equal(n.reason, 'Runde');
  assert.equal(n.categoryId, 'c1');
  assert.equal(n.category.name, 'Bier');
  assert.equal(n.category.emoji, '🍺');
  assert.deepEqual(data.rank, { rank: 1, of: 3 });
  assert.equal(data.until, n.countedAt);
  assert.equal(data.more, 0);
});

test('open, rejected and withdrawn points do not show', async () => {
  const ctx = await setup();
  await ctx.start();
  await ctx.give('Anna', 'c1', 1);
  const r = await ctx.give('Anna', 'c1', 1);
  assert.equal((await ctx.as('Carla')('decidePoint', { id: r.id, decision: 'reject' })).ok, true);
  const w = await ctx.give('Carla', 'c1', 1);
  assert.equal((await ctx.as('Carla')('withdrawPoint', { id: w.id })).ok, true);
  assert.deepEqual((await ctx.ben('news')).data.points, []);
});

test('legacy points without decided_at never show', async () => {
  const ctx = await setup();
  await ctx.start();
  await ctx.dbm.insertPoint(ctx.db, { id: 'old', category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: 5, status: '', decided_at: '' });
  assert.deepEqual((await ctx.ben('news')).data.points, []);
});

test('markSeen hides shown points and only moves forward', async () => {
  const ctx = await setup();
  await ctx.start();
  await ctx.give('Anna', 'c3', 1);
  const { until } = (await ctx.ben('news')).data;
  assert.equal((await ctx.ben('markSeen', { until })).data.until, until);
  assert.deepEqual((await ctx.ben('news')).data.points, []);
  assert.equal((await ctx.ben('markSeen', { until: '2000-01-01T00:00:00.000Z' })).data.until, until);
  const now = new Date(ctx.clock.t).toISOString();
  assert.equal((await ctx.ben('markSeen', { until: '2999-01-01T00:00:00.000Z' })).data.until, now);
});

test('point counted while dialog open is kept', async () => {
  const ctx = await setup();
  await ctx.start();
  await ctx.give('Anna', 'c3', 1);
  await ctx.give('Anna', 'c3', 2);
  const { until, points } = (await ctx.ben('news')).data;
  assert.equal(points.length, 2);
  const third = await ctx.give('Anna', 'c3', 3);
  await ctx.ben('markSeen', { until });
  const next = (await ctx.ben('news')).data.points;
  assert.deepEqual(next.map((p) => p.id), [third.id]);
});

test('more than 20', async () => {
  const ctx = await setup();
  await ctx.start();
  for (let i = 0; i < 23; i++) await ctx.give('Anna', 'c3', 1);
  const { data } = await ctx.ben('news');
  assert.equal(data.points.length, 20);
  assert.equal(data.more, 3);
  assert.equal(data.until, data.points[0].countedAt);
});

test('two categories: no rank', async () => {
  const ctx = await setup();
  await ctx.start();
  await ctx.give('Anna', 'c3', 1);
  const p = await ctx.give('Anna', 'c2', 1);
  await ctx.approve('Carla', p.id);
  const { data } = await ctx.ben('news');
  assert.equal(data.points.length, 2);
  assert.equal(data.rank, null);
});

test('recipient spelling', async () => {
  const ctx = await setup();
  await ctx.start();
  const at = new Date(ctx.clock.t).toISOString();
  await ctx.dbm.insertPoint(ctx.db, { id: 'x', category_id: 'c1', from_user: 'Anna', to_user: 'ben', amount: 1, status: 'bestätigt', decided_at: at });
  assert.deepEqual((await ctx.ben('news')).data.points.map((p) => p.id), ['x']);
});

test('markSeen input', async () => {
  const ctx = await setup();
  assert.equal((await ctx.ben('markSeen', {})).error, 'invalid_input');
  assert.equal((await ctx.ben('markSeen', { until: 5 })).error, 'invalid_input');
  assert.equal((await ctx.ben('markSeen', { until: 'x'.repeat(41) })).error, 'invalid_input');
});

test('admin re-confirming a counted point does not congratulate again', async () => {
  const ctx = await setup({});
  await ctx.dbm.updateUser(ctx.db, 'Anna', { is_admin: 1 });
  await ctx.start();
  const p = await ctx.give('Anna', 'c3', 1);
  const { until } = (await ctx.ben('news')).data;
  await ctx.ben('markSeen', { until });
  ctx.later();
  assert.equal((await ctx.as('Anna')('adminUpdatePoint', { id: p.id, status: 'bestätigt' })).ok, true);
  assert.deepEqual((await ctx.ben('news')).data.points, []);
});
