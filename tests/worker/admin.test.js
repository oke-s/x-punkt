const test = require('node:test');
const assert = require('node:assert/strict');
const { setupAs } = require('./helpers.js');

const JPEG = '/9j/' + 'A'.repeat(20);

async function setup() {
  const ctx = await setupAs({
    users: [
      { username: 'Anna', password: 'pw', is_admin: 1 },
      { username: 'Ben', password: 'pw' },
      { username: 'Carla', password: 'pw' },
    ],
    categories: [{ id: 'c1', name: 'Bier', created_by: 'Anna', created_at: '2026-12-01', emoji: '' }],
    points: [
      { id: 'p1', category_id: 'c1', from_user: 'Ben', to_user: 'Carla', amount: 2, reason: 'x', created_at: '2026-12-02', status: 'offen', decided_by: '', decided_at: '' },
      { id: 'p2', category_id: 'c1', from_user: 'Carla', to_user: 'Ben', amount: 1, reason: 'y', created_at: '2026-12-03', status: 'bestätigt', decided_by: 'Anna', decided_at: '2026-12-03' },
    ],
  });
  await ctx.dbm.insertProofLimited(ctx.db, { id: 'b1', point_id: 'p1', uploaded_by: 'Ben', created_at: '2026-12-02', data: JPEG });
  await ctx.dbm.insertProofLimited(ctx.db, { id: 'b2', point_id: 'p2', uploaded_by: 'Carla', created_at: '2026-12-03', data: JPEG });
  return { ...ctx, admin: ctx.as('Anna'), user: ctx.as('Ben') };
}

const count = async (db, t) => (await db.prepare(`SELECT count(*) AS n FROM ${t}`).first()).n;

test('adminOverview', async () => {
  const { admin } = await setup();
  const res = await admin('adminOverview');
  assert.deepEqual(res.data.users, [
    { username: 'Anna', admin: true, loggedIn: true, invited: false },
    { username: 'Ben', admin: false, loggedIn: true, invited: false },
    { username: 'Carla', admin: false, loggedIn: true, invited: false },
  ]);
  assert.deepEqual(res.data.categories, [{ id: 'c1', name: 'Bier', label: 'Bier-Punkt', emoji: '', points: 2, members: ['Anna', 'Ben', 'Carla'] }]);
});

test('createUser', async () => {
  const { admin, call } = await setup();
  assert.equal((await admin('adminCreateUser', { username: '  Dora ', password: 'abc' })).ok, true);
  assert.equal((await call('login', { username: 'dora', password: 'abc' })).data.username, 'Dora');
  assert.equal((await admin('adminCreateUser', { username: '', password: 'abc' })).error, 'invalid_input');
  assert.equal((await admin('adminCreateUser', { username: 'x'.repeat(31), password: 'abc' })).error, 'invalid_input');
  assert.equal((await admin('adminCreateUser', { username: 'Eve', password: '' })).error, 'invalid_input');
  assert.equal((await admin('adminCreateUser', { username: 'Eve', password: 'p'.repeat(101) })).error, 'invalid_input');
});

test('createUser duplicate with umlauts', async () => {
  const { admin } = await setup();
  assert.equal((await admin('adminCreateUser', { username: 'Äpfel', password: 'a' })).ok, true);
  assert.equal((await admin('adminCreateUser', { username: 'äpfel', password: 'a' })).error, 'duplicate');
  assert.equal((await admin('adminCreateUser', { username: 'ben', password: 'a' })).error, 'duplicate');
});

test('setPassword logs the person out and new password works', async () => {
  const { admin, call, tokens, db } = await setup();
  assert.equal((await admin('adminSetPassword', { username: 'ben', password: 'neu' })).ok, true);
  assert.equal((await call('whoami', {}, tokens.Ben)).error, 'unauthorized');
  assert.equal((await call('login', { username: 'Ben', password: 'pw' })).error, 'bad_login');
  assert.equal((await call('login', { username: 'Ben', password: 'neu' })).ok, true);
  const row = await db.prepare("SELECT salt, hash FROM users WHERE username = 'Ben'").first();
  assert.ok(!JSON.stringify(row).includes('neu'));
  assert.equal((await admin('adminSetPassword', { username: 'Nobody', password: 'x' })).error, 'not_found');
  assert.equal((await admin('adminSetPassword', { username: 'Ben', password: '' })).error, 'invalid_input');
});

test('logout clears the token', async () => {
  const { admin, call, tokens } = await setup();
  assert.equal((await admin('adminLogout', { username: 'Ben' })).ok, true);
  assert.equal((await call('whoami', {}, tokens.Ben)).error, 'unauthorized');
  assert.equal((await admin('adminLogout', { username: 'Nobody' })).error, 'not_found');
  const ov = await admin('adminOverview');
  assert.equal(ov.data.users.find((u) => u.username === 'Ben').loggedIn, false);
});

test('listPoints newest first with proofs', async () => {
  const { admin } = await setup();
  const res = await admin('adminListPoints', { categoryId: 'c1' });
  assert.deepEqual(res.data.map((p) => p.id), ['p2', 'p1']);
  assert.deepEqual(res.data[1], {
    id: 'p1', from: 'Ben', to: 'Carla', amount: 2, reason: 'x', created_at: '2026-12-02',
    status: 'offen', decided_by: '', proofs: [{ id: 'b1', uploaded_by: 'Ben', created_at: '2026-12-02' }],
  });
  assert.equal((await admin('adminListPoints', { categoryId: 'nope' })).error, 'not_found');
});

test('admin status override works on involved and decided points', async () => {
  const { admin } = await setup();
  // Anna ist nicht beteiligt; p2 ist bereits bestätigt. Admin darf trotzdem.
  let res = await admin('adminUpdatePoint', { id: 'p2', status: 'abgelehnt' });
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 'abgelehnt');
  assert.equal(res.data.decided_by, 'Anna');
  assert.equal(res.data.decided_at, '2026-12-15T12:00:00.000Z');
  res = await admin('adminUpdatePoint', { id: 'p2', status: 'offen' });
  assert.equal(res.data.status, 'offen');
  assert.equal(res.data.decided_by, '');
  assert.equal(res.data.decided_at, '');
  // Admin als Beteiligter
  const ctx = await setup();
  await ctx.db.prepare("UPDATE points SET from_user = 'Anna' WHERE id = 'p1'").run();
  assert.equal((await ctx.admin('adminUpdatePoint', { id: 'p1', status: 'bestätigt' })).ok, true);
});

test('updatePoint amount and validation', async () => {
  const { admin } = await setup();
  assert.equal((await admin('adminUpdatePoint', { id: 'p1', amount: 5 })).data.amount, 5);
  const p = (await admin('adminListPoints', { categoryId: 'c1' })).data.find((x) => x.id === 'p1');
  assert.equal(p.amount, 5);
  assert.equal(p.status, 'offen');
  assert.equal((await admin('adminUpdatePoint', { id: 'p1', amount: 0 })).error, 'invalid_input');
  assert.equal((await admin('adminUpdatePoint', { id: 'p1', status: 'zurückgezogen' })).error, 'invalid_input');
  assert.equal((await admin('adminUpdatePoint', { id: 'p1' })).error, 'invalid_input');
  assert.equal((await admin('adminUpdatePoint', { id: 'nope', amount: 1 })).error, 'not_found');
});

test('deletePoint removes proofs too', async () => {
  const { admin, db } = await setup();
  assert.equal((await admin('adminDeletePoint', { id: 'p1' })).ok, true);
  assert.equal(await count(db, 'points'), 1);
  assert.equal(await count(db, 'proofs'), 1);
  assert.equal((await admin('adminDeletePoint', { id: 'p1' })).error, 'not_found');
});

test('deleteProof', async () => {
  const { admin, db } = await setup();
  assert.equal((await admin('adminDeleteProof', { id: 'b1' })).ok, true);
  assert.equal(await count(db, 'proofs'), 1);
  assert.equal((await admin('adminDeleteProof', { id: 'b1' })).error, 'not_found');
});

test('renameCategory', async () => {
  const { admin, db } = await setup();
  assert.equal((await admin('adminRenameCategory', { id: 'c1', name: ' Wein-Punkt ' })).data.name, 'Wein');
  assert.equal((await admin('adminRenameCategory', { id: 'c1', name: 'WEIN' })).ok, true);
  assert.equal((await admin('adminRenameCategory', { id: 'c1', name: '' })).error, 'invalid_input');
  assert.equal((await admin('adminRenameCategory', { id: 'c1', name: 'x'.repeat(41) })).error, 'invalid_input');
  assert.equal((await admin('adminRenameCategory', { id: 'nope', name: 'Q' })).error, 'not_found');
  await db.prepare("INSERT INTO categories (id, name, name_key, created_by, created_at, emoji) VALUES ('c2','Äpfel','äpfel','','','')").run();
  assert.equal((await admin('adminRenameCategory', { id: 'c1', name: 'äpfel' })).error, 'duplicate');
  assert.equal((await db.prepare("SELECT name FROM categories WHERE id='c1'").first()).name, 'WEIN');
});

test('setEmoji', async () => {
  const { admin } = await setup();
  assert.equal((await admin('adminSetEmoji', { id: 'c1', emoji: '🍺' })).data.emoji, '🍺');
  assert.equal((await admin('adminSetEmoji', { id: 'c1', emoji: 'abc' })).error, 'invalid_emoji');
  assert.equal((await admin('adminSetEmoji', { id: 'nope', emoji: '🍺' })).error, 'not_found');
  assert.equal((await admin('adminSetEmoji', { id: 'c1', emoji: '' })).data.emoji, '');
});

test('deleteCategory removes points and proofs', async () => {
  const { admin, db } = await setup();
  assert.equal((await admin('adminDeleteCategory', { id: 'c1' })).ok, true);
  for (const t of ['categories', 'points', 'proofs']) assert.equal(await count(db, t), 0);
  assert.equal((await admin('adminDeleteCategory', { id: 'c1' })).error, 'not_found');
});

test('every admin action is not_allowed for normal users and changes nothing', async () => {
  const { user, db } = await setup();
  const calls = {
    adminOverview: {},
    adminCreateUser: { username: 'Neu', password: 'x' },
    adminSetPassword: { username: 'Carla', password: 'x' },
    adminLogout: { username: 'Carla' },
    adminListPoints: { categoryId: 'c1' },
    adminUpdatePoint: { id: 'p1', amount: 9, status: 'bestätigt' },
    adminDeletePoint: { id: 'p1' },
    adminDeleteProof: { id: 'b1' },
    adminRenameCategory: { id: 'c1', name: 'Neu' },
    adminSetEmoji: { id: 'c1', emoji: '🍺' },
    adminDeleteCategory: { id: 'c1' },
  };
  const snap = async () => JSON.stringify(await Promise.all(
    ['users', 'categories', 'points', 'proofs'].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all())
  ));
  const before = await snap();
  for (const [name, params] of Object.entries(calls)) {
    assert.deepEqual(await user(name, params), { ok: false, error: 'not_allowed' }, name);
  }
  assert.equal(await snap(), before);
});
