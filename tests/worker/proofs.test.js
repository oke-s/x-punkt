const test = require('node:test');
const assert = require('node:assert/strict');
const { setupAs } = require('./helpers.js');

const JPEG = '/9j/' + 'A'.repeat(20);

async function setup() {
  let clock = 0;
  const ctx = await setupAs({
    users: ['Anna', 'Ben', 'Carla'].map((username) => ({ username, password: 'pw' })),
    categories: [{ id: 'c1', name: 'Bier', created_by: 'Anna', created_at: '2026-01-01T00:00:00.000Z' }],
    now: () => new Date(Date.UTC(2026, 11, 15, 12, 0, clock++)).toISOString(),
  });
  const give = async (from, to, amount) =>
    (await ctx.as(from)('addPoints', { categoryId: 'c1', to, amount })).data;
  const proofCount = async (pointId) =>
    (await ctx.db.prepare('SELECT count(*) AS n FROM proofs WHERE point_id = ?').bind(pointId).first()).n;
  return { ...ctx, give, proofCount };
}

test('addProof stores the image and lists the proof on the point for everyone', async () => {
  const { as, give, db } = await setup();
  const p = await give('Anna', 'Ben', 3);
  const res = await as('Carla')('addProof', { pointId: p.id, data: JPEG });
  assert.equal(res.ok, true);
  assert.equal(res.data.uploaded_by, 'Carla');
  assert.deepEqual(Object.keys(res.data).sort(), ['created_at', 'id', 'uploaded_by']);
  const row = await db.prepare('SELECT data FROM proofs WHERE id = ?').bind(res.data.id).first();
  assert.equal(row.data, JPEG);
  const open = (await as('Anna')('getCategory', { id: 'c1' })).data.open[0];
  assert.deepEqual(open.proofs, [{ id: res.data.id, uploaded_by: 'Carla', created_at: res.data.created_at }]);
});

test('addProof rejects bad input without storing anything', async () => {
  const { as, give, db } = await setup();
  const p = await give('Anna', 'Ben', 3);
  for (const data of ['', undefined, 'iVBORw0KGgo=', '/9j/abc$def', '/9j/AA===']) {
    assert.deepEqual(await as('Carla')('addProof', { pointId: p.id, data }), { ok: false, error: 'invalid_input' });
  }
  assert.deepEqual(await as('Carla')('addProof', { pointId: p.id, data: '/9j/' + 'A'.repeat(699997) }), { ok: false, error: 'too_large' });
  assert.deepEqual(await as('Carla')('addProof', { pointId: 'nope', data: JPEG }), { ok: false, error: 'not_found' });
  const rejected = await give('Anna', 'Ben', 1);
  await as('Carla')('decidePoint', { id: rejected.id, decision: 'reject' });
  const withdrawn = await give('Anna', 'Ben', 1);
  await as('Anna')('withdrawPoint', { id: withdrawn.id });
  for (const id of [rejected.id, withdrawn.id]) {
    assert.deepEqual(await as('Carla')('addProof', { pointId: id, data: JPEG }), { ok: false, error: 'not_found' });
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM proofs').first()).n, 0);
  assert.equal((await as('Carla')('addProof', { pointId: p.id, data: '/9j/' + 'A'.repeat(699996) })).ok, true);
});

test('addProof allows a 5th but not a 6th proof', async () => {
  const { as, give, proofCount } = await setup();
  const p = await give('Anna', 'Ben', 3);
  for (let i = 0; i < 5; i++) assert.equal((await as('Ben')('addProof', { pointId: p.id, data: JPEG })).ok, true);
  assert.deepEqual(await as('Carla')('addProof', { pointId: p.id, data: JPEG }), { ok: false, error: 'too_many_proofs' });
  assert.equal(await proofCount(p.id), 5);
});

test('six parallel uploads on a point with 4 proofs: exactly one succeeds', async () => {
  const { as, give, proofCount } = await setup();
  const p = await give('Anna', 'Ben', 3);
  for (let i = 0; i < 4; i++) await as('Ben')('addProof', { pointId: p.id, data: JPEG });
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) => as(['Anna', 'Ben', 'Carla'][i % 3])('addProof', { pointId: p.id, data: JPEG }))
  );
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.deepEqual(results.filter((r) => !r.ok), Array(5).fill({ ok: false, error: 'too_many_proofs' }));
  assert.equal(await proofCount(p.id), 5);
});

test('getProof returns the image data', async () => {
  const { as, give } = await setup();
  const p = await give('Anna', 'Ben', 3);
  const { id } = (await as('Carla')('addProof', { pointId: p.id, data: JPEG })).data;
  assert.deepEqual(await as('Ben')('getProof', { id }), { ok: true, data: { id, mime: 'image/jpeg', data: JPEG } });
  assert.deepEqual(await as('Ben')('getProof', { id: 'nope' }), { ok: false, error: 'not_found' });
});

test('deleteProof: only the uploader (case-insensitive), row with data is gone', async () => {
  const { as, give, db } = await setup();
  const p = await give('Anna', 'Ben', 3);
  const { id } = (await as('Carla')('addProof', { pointId: p.id, data: JPEG })).data;
  assert.deepEqual(await as('Anna')('deleteProof', { id }), { ok: false, error: 'not_allowed' });
  await db.prepare('UPDATE proofs SET uploaded_by = ? WHERE id = ?').bind('carla', id).run();
  assert.deepEqual(await as('Carla')('deleteProof', { id }), { ok: true, data: { id } });
  assert.deepEqual((await as('Anna')('getCategory', { id: 'c1' })).data.open[0].proofs, []);
  assert.equal(await db.prepare('SELECT id FROM proofs WHERE id = ?').bind(id).first(), null);
  assert.deepEqual(await as('Carla')('deleteProof', { id }), { ok: false, error: 'not_found' });
});

test('history entries carry point id and proofs, oldest proof first', async () => {
  const { as, give } = await setup();
  const p = await give('Anna', 'Ben', 3);
  await as('Carla')('decidePoint', { id: p.id, decision: 'approve' });
  const a = (await as('Ben')('addProof', { pointId: p.id, data: JPEG })).data;
  const b = (await as('Anna')('addProof', { pointId: p.id, data: JPEG })).data;
  const h = (await as('Carla')('getCategory', { id: 'c1' })).data.history[0];
  assert.equal(h.id, p.id);
  assert.deepEqual(h.proofs.map((x) => x.id), [a.id, b.id]);
});

test('getCategory proofs never carry data', async () => {
  const { as, give } = await setup();
  const open = await give('Anna', 'Ben', 3);
  const done = await give('Anna', 'Ben', 2);
  await as('Carla')('decidePoint', { id: done.id, decision: 'approve' });
  await as('Carla')('addProof', { pointId: open.id, data: JPEG });
  await as('Carla')('addProof', { pointId: done.id, data: JPEG });
  const cat = (await as('Ben')('getCategory', { id: 'c1' })).data;
  const proofs = [...cat.open, ...cat.history].flatMap((p) => p.proofs);
  assert.equal(proofs.length, 2);
  for (const pr of proofs) assert.deepEqual(Object.keys(pr).sort(), ['created_at', 'id', 'uploaded_by']);
  assert.ok(!JSON.stringify(cat).includes(JPEG));
});

test('proof actions require login', async () => {
  const { call } = await setup();
  for (const action of ['addProof', 'getProof', 'deleteProof']) {
    assert.deepEqual(await call(action, { id: 'x', pointId: 'x', data: JPEG }), { ok: false, error: 'unauthorized' });
  }
});
