const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setupAs } = require('./helpers.js');
const { createD1 } = require('../../dev/d1.js');

const cat = (id, name) => ({ id, name, created_by: 'Anna', created_at: '2026-12-01', emoji: '' });

async function setup(extra = {}) {
  const ctx = await setupAs({
    users: [
      { username: 'Anna', password: 'pw', is_admin: 1 },
      { username: 'Ben', password: 'pw' },
      { username: 'Carla', password: 'pw' },
      { username: 'Dora', password: 'pw' },
    ],
    categories: [cat('c1', 'Bier'), cat('c2', 'Kaffee')],
    members: { c1: ['Anna', 'Ben', 'Carla'], c2: ['Anna', 'Ben'], ...extra },
  });
  return ctx;
}

const give = (as, user, categoryId, to, amount = 1) => as(user)('addPoints', { categoryId, to, amount, reason: '' });
const memberRows = async (db, categoryId) =>
  (await db.prepare('SELECT username FROM members WHERE category_id = ?').bind(categoryId).all()).results.map((r) => r.username);

test('migration seeds all users into existing categories', async () => {
  const db = createD1();
  const dir = path.join(__dirname, '..', '..', 'worker', 'migrations');
  const run = (f) => db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  await run('0001_init.sql');
  await run('0002_reactions.sql');
  await db.exec(`INSERT INTO users (username, name_key) VALUES ('Anna','anna'), ('Ben','ben');
    INSERT INTO categories (id, name, name_key) VALUES ('a','A','a'), ('b','B','b');`);
  await run('0003_members.sql');
  const { n } = await db.prepare('SELECT count(*) AS n FROM members').first();
  assert.equal(n, 4);
});

test('non-member cannot give points', async () => {
  const { as } = await setup();
  assert.deepEqual(await give(as, 'Dora', 'c1', 'Anna'), { ok: false, error: 'not_member' });
});

test('cannot give points to a non-member', async () => {
  const { as } = await setup();
  assert.deepEqual(await give(as, 'Anna', 'c1', 'Dora'), { ok: false, error: 'not_member' });
});

test('recipient name is matched case-insensitively', async () => {
  const { as } = await setup();
  const res = await give(as, 'Anna', 'c1', 'ben');
  assert.equal(res.ok, true);
  assert.equal(res.data.to_user, 'Ben');
  assert.equal(res.data.status, 'offen');
});

test('non-member cannot decide', async () => {
  const { as } = await setup();
  const p = (await give(as, 'Anna', 'c1', 'Ben')).data;
  assert.deepEqual(await as('Dora')('decidePoint', { id: p.id, decision: 'approve' }), { ok: false, error: 'not_member' });
  assert.equal((await as('Carla')('decidePoint', { id: p.id, decision: 'approve' })).ok, true);
});

test('two members: point counts immediately', async () => {
  const { as } = await setup();
  const res = await give(as, 'Anna', 'c2', 'Ben', 3);
  assert.equal(res.data.status, 'bestätigt');
  assert.equal(res.data.decided_by, '');
  const data = (await as('Anna')('getCategory', { id: 'c2' })).data;
  assert.deepEqual(data.open, []);
  assert.equal(data.history[0].approved_by, '');
  assert.equal(data.ranking.find((r) => r.username === 'Ben').points, 3);
  assert.equal(data.needsApproval, false);
});

test('ranking lists only members', async () => {
  const { as } = await setup();
  await give(as, 'Anna', 'c1', 'Ben');
  const mine = (await as('Anna')('getCategory', { id: 'c1' })).data;
  assert.deepEqual(mine.members, ['Anna', 'Ben', 'Carla']);
  assert.deepEqual(mine.ranking.map((r) => r.username).sort(), ['Anna', 'Ben', 'Carla']);
  assert.equal(mine.isMember, true);
  assert.equal(mine.needsApproval, true);
  const dora = (await as('Dora')('getCategory', { id: 'c1' })).data;
  assert.equal(dora.isMember, false);
  assert.equal(dora.open.length, 1);
  assert.equal(dora.open.every((o) => o.canDecide === false), true);
});

test('removed member keeps history but leaves ranking', async () => {
  const { as } = await setup();
  const p = (await give(as, 'Anna', 'c1', 'Ben', 2)).data;
  await as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  const res = await as('Anna')('adminRemoveMember', { categoryId: 'c1', username: 'ben' });
  assert.deepEqual(res.data.members, ['Anna', 'Carla']);
  const data = (await as('Anna')('getCategory', { id: 'c1' })).data;
  assert.equal(data.ranking.some((r) => r.username === 'Ben'), false);
  assert.equal(data.history.length, 1);
  assert.equal(data.history[0].to, 'Ben');
  assert.equal(data.history[0].amount, 2);
  assert.deepEqual(await as('Anna')('adminRemoveMember', { categoryId: 'c1', username: 'Ben' }), { ok: false, error: 'not_found' });
});

test('addMembers: members only, idempotent, parallel-safe', async () => {
  const { as, db } = await setup();
  assert.deepEqual(await as('Dora')('addMembers', { categoryId: 'c1', usernames: ['Dora'] }), { ok: false, error: 'not_member' });
  const res = await as('Ben')('addMembers', { categoryId: 'c1', usernames: ['dora'] });
  assert.deepEqual(res.data.members, ['Anna', 'Ben', 'Carla', 'Dora']);
  const both = await Promise.all([
    as('Anna')('addMembers', { categoryId: 'c2', usernames: ['Dora'] }),
    as('Ben')('addMembers', { categoryId: 'c2', usernames: ['DORA'] }),
  ]);
  assert.deepEqual(both.map((r) => r.ok), [true, true]);
  assert.deepEqual((await memberRows(db, 'c2')).filter((u) => u === 'Dora'), ['Dora']);
  assert.deepEqual(await as('Anna')('addMembers', { categoryId: 'c1', usernames: ['Niemand'] }), { ok: false, error: 'invalid_input' });
  assert.deepEqual(await as('Anna')('addMembers', { categoryId: 'c1', usernames: [] }), { ok: false, error: 'invalid_input' });
  assert.deepEqual(await as('Anna')('addMembers', { categoryId: 'nope', usernames: ['Dora'] }), { ok: false, error: 'not_found' });
});

test('createCategory with members', async () => {
  const { as } = await setup();
  const res = await as('Anna')('createCategory', { name: 'Tee', members: ['ben'] });
  assert.deepEqual(res.data.members, ['Anna', 'Ben']);
  const before = (await as('Anna')('listCategories')).data.length;
  assert.deepEqual(await as('Anna')('createCategory', { name: 'Wein', members: ['Niemand'] }), { ok: false, error: 'invalid_input' });
  assert.equal((await as('Anna')('listCategories')).data.length, before);
  const solo = await as('Ben')('createCategory', { name: 'Saft' });
  assert.deepEqual(solo.data.members, ['Ben']);
});

test('openForMe only counts member categories', async () => {
  const { as } = await setup();
  await give(as, 'Anna', 'c1', 'Ben');
  const forDora = (await as('Dora')('listCategories')).data.find((c) => c.id === 'c1');
  assert.equal(forDora.openForMe, 0);
  const forCarla = (await as('Carla')('listCategories')).data.find((c) => c.id === 'c1');
  assert.equal(forCarla.openForMe, 1);
});

test('admin adds members and overview lists them', async () => {
  const { as } = await setup();
  assert.deepEqual((await as('Anna')('adminAddMembers', { categoryId: 'c2', usernames: ['Carla'] })).data.members, ['Anna', 'Ben', 'Carla']);
  const ov = (await as('Anna')('adminOverview')).data;
  assert.deepEqual(ov.categories.find((c) => c.id === 'c2').members, ['Anna', 'Ben', 'Carla']);
  assert.equal((await as('Ben')('adminAddMembers', { categoryId: 'c2', usernames: ['Dora'] })).ok, false);
});

test('admin delete category removes members', async () => {
  const { as, db } = await setup();
  assert.equal((await as('Anna')('adminDeleteCategory', { id: 'c1' })).ok, true);
  assert.deepEqual(await memberRows(db, 'c1'), []);
});
