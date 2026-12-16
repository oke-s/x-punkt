const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDb, uid } = require('./helpers.js');
const dbm = require('../../worker/db.js');

const cat = (name) => ({ id: uid('c'), name, created_by: 'Anna', created_at: '2026-01-01', emoji: '' });
const point = (o) => ({
  id: uid('p'), category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: 1, reason: '',
  created_at: '2026-01-01', status: 'offen', decided_by: '', decided_at: '', ...o,
});

test('adapter batch rolls back on error', async () => {
  const db = await freshDb();
  const ins = (k) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').bind(k, 'x');
  await assert.rejects(db.batch([ins('a'), ins('b'), ins('a')]));
  assert.equal(await dbm.getMeta(db, 'a'), null);
  assert.equal(await dbm.getMeta(db, 'b'), null);
});

test('adapter bind(undefined) throws', async () => {
  const db = await freshDb();
  assert.throws(() => db.prepare('SELECT ?').bind(undefined));
});

test('insertCategory rejects same name_key incl. umlauts', async () => {
  const db = await freshDb();
  assert.equal(await dbm.insertCategory(db, cat('Äpfel')), true);
  assert.equal(await dbm.insertCategory(db, cat('äpfel')), false);
  assert.equal((await dbm.listCategories(db)).length, 1);
});

test('insertUser rejects duplicates by name_key', async () => {
  const db = await freshDb();
  assert.equal(await dbm.insertUser(db, { username: 'Änne' }), true);
  assert.equal(await dbm.insertUser(db, { username: 'änne' }), false);
  assert.equal((await dbm.userByName(db, ' ÄNNE ')).username, 'Änne');
});

test('decidePoint only from offen', async () => {
  const db = await freshDb();
  const p = point({});
  await dbm.insertPoint(db, p);
  assert.equal(await dbm.decidePoint(db, p.id, 'bestätigt', 'Carla', 'now'), true);
  assert.equal(await dbm.decidePoint(db, p.id, 'abgelehnt', 'Carla', 'now'), false);
  assert.equal((await dbm.pointById(db, p.id)).status, 'bestätigt');
});

test('concurrent decidePoint: exactly one wins', async () => {
  const db = await freshDb();
  const p = point({});
  await dbm.insertPoint(db, p);
  const r = await Promise.all([
    dbm.decidePoint(db, p.id, 'bestätigt', 'C', 'n'),
    dbm.decidePoint(db, p.id, 'abgelehnt', 'D', 'n'),
  ]);
  assert.equal(r.filter(Boolean).length, 1);
});

test('insertProofLimited stops at 5', async () => {
  const db = await freshDb();
  const results = [];
  for (let i = 0; i < 6; i++) {
    results.push(await dbm.insertProofLimited(db, { id: uid('b'), point_id: 'p1', uploaded_by: 'Anna', created_at: 't', data: '/9j/AA' }));
  }
  assert.deepEqual(results, [true, true, true, true, true, false]);
});

test('proof lists never include data', async () => {
  const db = await freshDb();
  await dbm.insertCategory(db, { ...cat('Foto'), id: 'c1' });
  const p = point({});
  await dbm.insertPoint(db, p);
  const proof = { id: uid('b'), point_id: p.id, uploaded_by: 'Anna', created_at: 't', data: '/9j/AAAA' };
  await dbm.insertProofLimited(db, proof);
  const list = await dbm.proofsOfCategory(db, 'c1');
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ['created_at', 'id', 'point_id', 'uploaded_by']);
  assert.equal('data' in (await dbm.proofById(db, proof.id)), false);
  assert.equal((await dbm.proofById(db, proof.id, true)).data, '/9j/AAAA');
  assert.equal(await dbm.deleteProof(db, proof.id), true);
  assert.equal(await dbm.proofById(db, proof.id), null);
});

test('openCountsFor excludes own involvement', async () => {
  const db = await freshDb();
  await dbm.insertPoint(db, point({ from_user: 'Anna', to_user: 'Ben' }));
  await dbm.insertPoint(db, point({ from_user: 'Ben', to_user: 'Carla' }));
  await dbm.insertPoint(db, point({ from_user: 'Carla', to_user: 'Ben', category_id: 'c2' }));
  await dbm.insertPoint(db, point({ from_user: 'Anna', to_user: 'Ben', status: 'bestätigt' }));
  assert.deepEqual(await dbm.openCountsFor(db, 'Anna'), { c1: 1, c2: 1 });
  assert.deepEqual(await dbm.openCountsFor(db, 'Carla'), { c1: 1 });
  assert.deepEqual(await dbm.openCountsFor(db, 'Dora'), { c1: 2, c2: 1 });
});

test('meta get/set and token lookup', async () => {
  const db = await freshDb();
  await dbm.setMeta(db, 'import_done', '1');
  await dbm.setMeta(db, 'import_done', '2');
  assert.equal(await dbm.getMeta(db, 'import_done'), '2');
  await dbm.insertUser(db, { username: 'Anna', token: 'tok', is_admin: true });
  assert.equal((await dbm.userByToken(db, 'tok')).is_admin, 1);
  await dbm.updateUser(db, 'Anna', { token: 'neu' });
  assert.equal(await dbm.userByToken(db, 'tok'), null);
  assert.equal(await dbm.userByToken(db, ''), null);
});
