const test = require('node:test');
const assert = require('node:assert/strict');
const { handleRequest } = require('../backend/logic.js');
const { createMemoryStore } = require('../backend/memoryStore.js');
const { makeDeps, loginAs } = require('./helpers.js');

function setup() {
  const store = createMemoryStore({
    users: [
      { username: 'Anna', password: 'geheim', salt: '', hash: '', token: '' },
      { username: 'Ben', password: 'pw', salt: '', hash: '', token: '' },
    ],
  });
  return { store, deps: makeDeps() };
}

test('first login hashes password', () => {
  const { store, deps } = setup();
  const res = handleRequest({ action: 'login', username: 'Anna', password: 'geheim' }, store, deps);
  assert.equal(res.ok, true);
  assert.equal(res.data.username, 'Anna');
  assert.ok(res.data.token);
  const anna = store.getUsers().find((u) => u.username === 'Anna');
  assert.equal(anna.password, '');
  assert.notEqual(anna.salt, '');
  assert.equal(anna.hash, deps.sha256Hex(anna.salt + ':geheim'));
});

test('second login uses hash and returns same token', () => {
  const { store, deps } = setup();
  const t1 = loginAs(store, deps, 'Anna', 'geheim');
  const t2 = loginAs(store, deps, 'Anna', 'geheim');
  assert.equal(t1, t2);
});

test('wrong password, unknown user, empty password', () => {
  const { store, deps } = setup();
  for (const [username, password] of [['Anna', 'falsch'], ['Zoe', 'geheim'], ['Anna', '']]) {
    assert.deepEqual(handleRequest({ action: 'login', username, password }, store, deps), { ok: false, error: 'bad_login' });
  }
  loginAs(store, deps, 'Anna', 'geheim');
  assert.deepEqual(handleRequest({ action: 'login', username: 'Anna', password: 'falsch' }, store, deps), { ok: false, error: 'bad_login' });
  assert.deepEqual(handleRequest({ action: 'login', username: 'Anna', password: '' }, store, deps), { ok: false, error: 'bad_login' });
});

test('username is trimmed and case-insensitive', () => {
  const { store, deps } = setup();
  const res = handleRequest({ action: 'login', username: ' anna ', password: 'geheim' }, store, deps);
  assert.equal(res.ok, true);
  assert.equal(res.data.username, 'Anna');
});

test('unknown action', () => {
  const { store, deps } = setup();
  assert.deepEqual(handleRequest({ action: 'nope' }, store, deps), { ok: false, error: 'unknown_action' });
});

test('listUsers requires token', () => {
  const { store, deps } = setup();
  assert.deepEqual(handleRequest({ action: 'listUsers' }, store, deps), { ok: false, error: 'unauthorized' });
  assert.deepEqual(handleRequest({ action: 'listUsers', token: 'falsch' }, store, deps), { ok: false, error: 'unauthorized' });
  const token = loginAs(store, deps, 'Anna', 'geheim');
  assert.deepEqual(handleRequest({ action: 'listUsers', token }, store, deps), { ok: true, data: ['Anna', 'Ben'] });
});

test('cleared token is rejected', () => {
  const { store, deps } = setup();
  const token = loginAs(store, deps, 'Anna', 'geheim');
  store.updateUser('Anna', { token: '' });
  assert.deepEqual(handleRequest({ action: 'listUsers', token }, store, deps), { ok: false, error: 'unauthorized' });
});

test('empty token never matches a user without token', () => {
  const { store, deps } = setup();
  assert.deepEqual(handleRequest({ action: 'listUsers', token: '' }, store, deps), { ok: false, error: 'unauthorized' });
});

test('readOnly: login with token works', () => {
  const { store, deps } = setup();
  const token = loginAs(store, deps, 'Anna', 'geheim');
  const before = JSON.stringify(store.getUsers());
  const res = handleRequest({ action: 'login', username: 'Anna', password: 'geheim' }, store, { ...deps, readOnly: true });
  assert.deepEqual(res, { ok: true, data: { token, username: 'Anna' } });
  assert.equal(JSON.stringify(store.getUsers()), before);
  assert.deepEqual(handleRequest({ action: 'login', username: 'Anna', password: 'falsch' }, store, { ...deps, readOnly: true }), { ok: false, error: 'bad_login' });
});

test('readOnly: first login gives maintenance', () => {
  const { store, deps } = setup();
  const before = JSON.stringify(store.getUsers());
  const res = handleRequest({ action: 'login', username: 'Anna', password: 'geheim' }, store, { ...deps, readOnly: true });
  assert.deepEqual(res, { ok: false, error: 'maintenance' });
  assert.equal(JSON.stringify(store.getUsers()), before);
  // Falsches Passwort bleibt bad_login, auch im Nur-lesen-Modus.
  assert.deepEqual(handleRequest({ action: 'login', username: 'Anna', password: 'falsch' }, store, { ...deps, readOnly: true }), { ok: false, error: 'bad_login' });
  // Hash vorhanden, aber noch kein Token: Login müsste schreiben.
  store.updateUser('Ben', { salt: 's', hash: deps.sha256Hex('s:pw'), password: '', token: '' });
  assert.deepEqual(handleRequest({ action: 'login', username: 'Ben', password: 'pw' }, store, { ...deps, readOnly: true }), { ok: false, error: 'maintenance' });
});
