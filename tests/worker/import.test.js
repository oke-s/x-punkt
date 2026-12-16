const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDb, sha256Hex } = require('./helpers.js');

const KEY = 'geheimer-schluessel';

async function setup() {
  const { handleJson } = await import('../../worker/index.js');
  const db = await freshDb();
  const env = { DB: db, IMPORT_KEY: KEY };
  const call = (action, params = {}) => handleJson({ action, ...params }, env);
  const imp = (action, params = {}) => call(action, { importKey: KEY, ...params });
  return { db, env, call, imp };
}

const PUBLISHED_USERS = [
  { username: 'Anna', salt: 's-anna', hash: '', token: '', password: 'klartext' },
  { username: 'Ben', salt: 's-ben', hash: 'h', token: 'tok-ben', password: 'ignoriert' },
];

test('wrong key is not_allowed', async () => {
  const { call, db } = await setup();
  for (const importKey of [undefined, '', 'falsch', KEY + 'x']) {
    assert.deepEqual(await call('importReset', { importKey }), { ok: false, error: 'not_allowed' });
    assert.deepEqual(await call('importPut', { importKey, table: 'users', rows: [{ username: 'X', password: 'p' }] }), { ok: false, error: 'not_allowed' });
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM users').first()).n, 0);
  // Ohne konfigurierten Schlüssel ist der Import nie erlaubt.
  const { handleJson } = await import('../../worker/index.js');
  assert.deepEqual(await handleJson({ action: 'importCount', importKey: '' }, { DB: db }), { ok: false, error: 'not_allowed' });
});

test('normal actions answer maintenance before finish', async () => {
  const { call, imp } = await setup();
  const expected = { ok: false, error: 'maintenance' };
  assert.deepEqual(await call('login', { username: 'Anna', password: 'x' }), expected);
  assert.deepEqual(await call('listUsers', { token: 't' }), expected);
  assert.deepEqual(await call('nonsense'), expected);
  assert.equal((await imp('importCount')).ok, true);
});

test('put is idempotent', async () => {
  const { imp } = await setup();
  const cats = [{ id: 'c1', name: 'Kaffee', created_by: 'Anna', created_at: '2026-01-01T00:00:00.000Z', emoji: '' }];
  const points = [{ id: 'p1', category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: '3', reason: 'x', created_at: 'a', status: '', decided_by: '', decided_at: '' }];
  const proofs = [{ id: 'f1', point_id: 'p1', uploaded_by: 'Anna', created_at: 'a', data: 'QUJD' }];
  for (let i = 0; i < 2; i++) {
    assert.equal((await imp('importPut', { table: 'users', rows: PUBLISHED_USERS })).ok, true);
    assert.equal((await imp('importPut', { table: 'categories', rows: cats })).ok, true);
    assert.equal((await imp('importPut', { table: 'points', rows: points })).ok, true);
    assert.equal((await imp('importPut', { table: 'proofs', rows: proofs })).ok, true);
  }
  assert.deepEqual((await imp('importCount')).data, { users: 2, categories: 1, points: 1, proofs: 1 });
});

test('put converts amount to integer and rejects bad input', async () => {
  const { imp, db } = await setup();
  const p = { id: 'p1', category_id: 'c1', from_user: 'A', to_user: 'B', amount: '3', reason: '', created_at: '', status: '', decided_by: '', decided_at: '' };
  assert.equal((await imp('importPut', { table: 'points', rows: [p] })).ok, true);
  assert.equal((await db.prepare('SELECT amount, typeof(amount) AS t FROM points').first()).t, 'integer');
  assert.deepEqual(await imp('importPut', { table: 'points', rows: [{ ...p, id: 'p2', amount: 'abc' }] }), { ok: false, error: 'invalid_input', detail: { table: 'points', id: 'p2' } });
  assert.deepEqual(await imp('importPut', { table: 'users', rows: [{ username: ' ', password: 'x' }] }), { ok: false, error: 'invalid_input', detail: { table: 'users', id: ' ' } });
  assert.deepEqual(await imp('importPut', { table: 'proofs', rows: [{ id: 'b9', point_id: 'p1', data: '' }] }), { ok: false, error: 'invalid_input', detail: { table: 'proofs', id: 'b9' } });
  assert.deepEqual(await imp('importPut', { table: 'nope', rows: [] }), { ok: false, error: 'invalid_input' });
  assert.deepEqual(await imp('importPut', { table: 'points', rows: 'x' }), { ok: false, error: 'invalid_input' });
  assert.deepEqual(await imp('importBogus'), { ok: false, error: 'unknown_action' });
});

test('reset clears', async () => {
  const { imp } = await setup();
  await imp('importPut', { table: 'users', rows: PUBLISHED_USERS });
  await imp('importPut', { table: 'categories', rows: [{ id: 'c1', name: 'K', created_by: '', created_at: '', emoji: '' }] });
  assert.equal((await imp('importReset')).ok, true);
  assert.deepEqual((await imp('importCount')).data, { users: 0, categories: 0, points: 0, proofs: 0 });
});

test('migrated user with hash and token stays logged in', async () => {
  const { imp, call } = await setup();
  const hash = await sha256Hex('s-ben:geheim');
  await imp('importPut', { table: 'users', rows: [{ username: 'Ben', salt: 's-ben', hash, token: 'tok-ben' }] });
  await imp('importFinish');
  const who = await call('whoami', { token: 'tok-ben' });
  assert.deepEqual(who, { ok: true, data: { username: 'Ben', admin: false } });
  const login = await call('login', { username: 'ben', password: 'geheim' });
  assert.equal(login.data.token, 'tok-ben');
});

test('plaintext user is hashed and can log in', async () => {
  const { imp, call, db } = await setup();
  await imp('importPut', { table: 'users', rows: [{ username: 'Carla', salt: '', hash: '', token: '', password: 'klartext' }] });
  const row = await db.prepare('SELECT * FROM users').first();
  assert.ok(row.salt && row.hash);
  assert.notEqual(row.salt, '');
  assert.equal(row.hash, await sha256Hex(row.salt + ':klartext'));
  assert.equal(row.name_key, 'carla');
  assert.equal(JSON.stringify(row).includes('klartext'), false);
  await imp('importFinish');
  const login = await call('login', { username: 'Carla', password: 'klartext' });
  assert.equal(login.ok, true);
  assert.ok(login.data.token);
});

test('finish locks import for good', async () => {
  const { imp, call, db } = await setup();
  await imp('importPut', { table: 'users', rows: PUBLISHED_USERS });
  assert.equal((await imp('importFinish')).ok, true);
  for (const [action, params] of [['importReset'], ['importPut', { table: 'users', rows: [] }], ['importCount'], ['importFinish']]) {
    assert.deepEqual(await imp(action, params), { ok: false, error: 'not_allowed' });
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM users').first()).n, 2);
  assert.equal((await call('login', { username: 'Anna', password: 'klartext' })).ok, true);
});

test('admin flag set via import', async () => {
  const { imp, call } = await setup();
  await imp('importPut', { table: 'users', rows: [
    { username: 'Anna', password: 'pw', admin: true },
    { username: 'Ben', password: 'pw' },
  ] });
  await imp('importFinish');
  assert.equal((await call('login', { username: 'Anna', password: 'pw' })).data.admin, true);
  assert.equal((await call('login', { username: 'Ben', password: 'pw' })).data.admin, false);
});

test('import exception logs only the message and keeps the server_error shape', async () => {
  const { imp, db } = await setup();
  db.prepare = () => { throw new Error('boom'); };
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    assert.deepEqual(await imp('importCount', { secret: 'geheim-im-body' }), { ok: false, error: 'server_error' });
  } finally { console.error = orig; }
  assert.equal(logged.length, 1);
  assert.match(logged[0], /boom/);
  assert.ok(!logged[0].includes(KEY) && !logged[0].includes('geheim-im-body'));
});
