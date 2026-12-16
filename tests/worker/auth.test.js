const test = require('node:test');
const assert = require('node:assert/strict');
const { setupWorker } = require('./helpers.js');

const USERS = [
  { username: 'Anna', password: 'geheim', is_admin: 1 },
  { username: 'Ben', password: 'pw' },
];
const setup = () => setupWorker({ users: USERS });

test('first login creates a token and keeps the hash', async () => {
  const { call, db, deps } = await setup();
  const res = await call('login', { username: 'Anna', password: 'geheim' });
  assert.equal(res.ok, true);
  assert.equal(res.data.username, 'Anna');
  assert.equal(res.data.admin, true);
  assert.ok(res.data.token);
  const anna = await db.prepare('SELECT * FROM users WHERE username = ?').bind('Anna').first();
  assert.equal(anna.token, res.data.token);
  assert.equal(anna.hash, await deps.sha256Hex(anna.salt + ':geheim'));
  assert.equal((await call('login', { username: 'Ben', password: 'pw' })).data.admin, false);
});

test('second login uses hash and returns same token', async () => {
  const { loginAs } = await setup();
  const t1 = await loginAs('Anna', 'geheim');
  const t2 = await loginAs('Anna', 'geheim');
  assert.equal(t1, t2);
});

test('wrong password, unknown user, empty password', async () => {
  const { call, loginAs } = await setup();
  for (const [username, password] of [['Anna', 'falsch'], ['Zoe', 'geheim'], ['Anna', '']]) {
    assert.deepEqual(await call('login', { username, password }), { ok: false, error: 'bad_login' });
  }
  await loginAs('Anna', 'geheim');
  assert.deepEqual(await call('login', { username: 'Anna', password: 'falsch' }), { ok: false, error: 'bad_login' });
  assert.deepEqual(await call('login', { username: 'Anna', password: '' }), { ok: false, error: 'bad_login' });
});

test('username is trimmed and case-insensitive', async () => {
  const { call } = await setup();
  const res = await call('login', { username: ' anna ', password: 'geheim' });
  assert.equal(res.ok, true);
  assert.equal(res.data.username, 'Anna');
});

test('unknown action', async () => {
  const { call } = await setup();
  assert.deepEqual(await call('nope'), { ok: false, error: 'unknown_action' });
  assert.deepEqual(await call('constructor'), { ok: false, error: 'unknown_action' });
});

test('listUsers requires token', async () => {
  const { call, loginAs } = await setup();
  assert.deepEqual(await call('listUsers'), { ok: false, error: 'unauthorized' });
  assert.deepEqual(await call('listUsers', {}, 'falsch'), { ok: false, error: 'unauthorized' });
  const token = await loginAs('Anna', 'geheim');
  assert.deepEqual(await call('listUsers', {}, token), { ok: true, data: ['Anna', 'Ben'] });
});

test('cleared token is rejected', async () => {
  const { call, loginAs, dbm, db } = await setup();
  const token = await loginAs('Anna', 'geheim');
  await dbm.updateUser(db, 'Anna', { token: '' });
  assert.deepEqual(await call('listUsers', {}, token), { ok: false, error: 'unauthorized' });
});

test('empty token never matches a user without token', async () => {
  const { call } = await setup();
  assert.deepEqual(await call('listUsers', {}, ''), { ok: false, error: 'unauthorized' });
});

test('whoami reports admin flag', async () => {
  const { call, loginAs } = await setup();
  const anna = await loginAs('Anna', 'geheim');
  const ben = await loginAs('Ben', 'pw');
  assert.deepEqual(await call('whoami', {}, anna), { ok: true, data: { username: 'Anna', admin: true } });
  assert.deepEqual(await call('whoami', {}, ben), { ok: true, data: { username: 'Ben', admin: false } });
  assert.deepEqual(await call('whoami'), { ok: false, error: 'unauthorized' });
});

test('exceptions become server_error', async () => {
  const { call, db } = await setup();
  db.prepare = () => { throw new Error('boom'); };
  assert.deepEqual(await call('login', { username: 'Anna', password: 'geheim' }), { ok: false, error: 'server_error' });
});

test('parallel first logins return the same stored token', async () => {
  const { call, db } = await setup();
  const [a, b] = await Promise.all([
    call('login', { username: 'Anna', password: 'geheim' }),
    call('login', { username: 'Anna', password: 'geheim' }),
  ]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(a.data.token, b.data.token);
  const row = await db.prepare('SELECT token FROM users WHERE username = ?').bind('Anna').first();
  assert.equal(row.token, a.data.token);
});

test('listUsers keeps insert order (umlauts do not sort after z)', async () => {
  const { call, loginAs, db } = await setup();
  const token = await loginAs('Anna', 'geheim');
  const dbm = await import('../../worker/db.js');
  await dbm.insertUser(db, { username: 'Ärger', salt: '', hash: '', token: '', is_admin: 0 });
  await dbm.insertUser(db, { username: 'Zoe', salt: '', hash: '', token: '', is_admin: 0 });
  assert.deepEqual((await call('listUsers', {}, token)).data, ['Anna', 'Ben', 'Ärger', 'Zoe']);
});
