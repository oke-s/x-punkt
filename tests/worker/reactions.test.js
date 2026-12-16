const test = require('node:test');
const assert = require('node:assert/strict');
const { setupAs } = require('./helpers.js');

const pt = (id, status, extra = {}) => ({
  id, category_id: 'c1', from_user: 'Anna', to_user: 'Ben', amount: 1, reason: '',
  created_at: '2026-12-0' + (extra.day || 2), status, decided_by: '', decided_at: '', ...extra.row,
});

async function setup() {
  const ctx = await setupAs({
    users: [
      { username: 'Anna', password: 'pw', is_admin: 1 },
      { username: 'Ben', password: 'pw' },
      { username: 'Carla', password: 'pw' },
    ],
    categories: [{ id: 'c1', name: 'Bier', created_by: 'Anna', created_at: '2026-12-01', emoji: '' }],
    points: [
      pt('p-ok', 'bestätigt', { day: 3 }),
      pt('p-legacy', '', { day: 4 }),
      pt('p-open', 'offen', { day: 5 }),
      pt('p-rej', 'abgelehnt'),
      pt('p-wd', 'zurückgezogen'),
    ],
  });
  return ctx;
}

const rows = async (db, where = '') =>
  (await db.prepare(`SELECT point_id, username, emoji FROM reactions ${where} ORDER BY point_id, username`).all()).results;

test('react setzt, ersetzt und entfernt die eigene Reaktion', async () => {
  const { as } = await setup();
  const ben = as('Ben');
  let res = await ben('react', { pointId: 'p-ok', emoji: '😂' });
  assert.deepEqual(res, { ok: true, data: { pointId: 'p-ok', reactions: [{ emoji: '😂', username: 'Ben' }] } });
  res = await ben('react', { pointId: 'p-ok', emoji: '🔥' });
  assert.deepEqual(res.data.reactions, [{ emoji: '🔥', username: 'Ben' }]);
  res = await ben('react', { pointId: 'p-ok', emoji: '' });
  assert.deepEqual(res.data.reactions, []);
});

test('Beteiligte und Unbeteiligte dürfen reagieren, je eine Zeile', async () => {
  const { as, db, dbm } = await setup();
  await as('Anna')('react', { pointId: 'p-ok', emoji: '😂' });
  await as('Ben')('react', { pointId: 'p-ok', emoji: '😂' });
  await as('Carla')('react', { pointId: 'p-ok', emoji: '👎' });
  const r = await dbm.reactionsOfPoint(db, 'p-ok');
  assert.equal(r.length, 3);
  assert.deepEqual(r.map((x) => x.username).sort(), ['Anna', 'Ben', 'Carla']);
});

test('zwei gleichzeitige Reaktionen verschiedener Personen bleiben beide', async () => {
  const { as, db } = await setup();
  await Promise.all([as('Anna')('react', { pointId: 'p-ok', emoji: '😂' }), as('Ben')('react', { pointId: 'p-ok', emoji: '🔥' })]);
  assert.deepEqual(await rows(db), [
    { point_id: 'p-ok', username: 'Anna', emoji: '😂' },
    { point_id: 'p-ok', username: 'Ben', emoji: '🔥' },
  ]);
});

test('doppelter Tipp derselben Person ergibt höchstens eine Zeile', async () => {
  const { as, db } = await setup();
  const results = await Promise.all([as('Ben')('react', { pointId: 'p-ok', emoji: '😂' }), as('Ben')('react', { pointId: 'p-ok', emoji: '😂' })]);
  results.forEach((r) => assert.equal(r.ok, true));
  assert.ok((await rows(db, "WHERE username = 'Ben'")).length <= 1);
});

test('offene und alte (leerer Status) Vergaben: erlaubt', async () => {
  const { as } = await setup();
  assert.equal((await as('Carla')('react', { pointId: 'p-open', emoji: '🔥' })).ok, true);
  assert.equal((await as('Carla')('react', { pointId: 'p-legacy', emoji: '🔥' })).ok, true);
});

test('abgelehnt oder zurückgezogen: not_allowed, nichts gespeichert', async () => {
  const { as, db } = await setup();
  for (const id of ['p-rej', 'p-wd']) {
    assert.deepEqual(await as('Carla')('react', { pointId: id, emoji: '😂' }), { ok: false, error: 'not_allowed' });
  }
  assert.deepEqual(await rows(db), []);
});

test('Fehlerfälle: not_found, invalid_input, unauthorized', async () => {
  const { as, call, db } = await setup();
  assert.equal((await as('Ben')('react', { pointId: 'gibts-nicht', emoji: '😂' })).error, 'not_found');
  for (const emoji of ['❤️', 'x', undefined, null, 5]) {
    assert.equal((await as('Ben')('react', { pointId: 'p-ok', emoji })).error, 'invalid_input', String(emoji));
  }
  assert.equal((await as('Ben')('react', { emoji: '😂' })).error, 'invalid_input');
  assert.equal((await call('react', { pointId: 'p-ok', emoji: '😂' })).error, 'unauthorized');
  assert.deepEqual(await rows(db), []);
});

test('getCategory liefert reactions an history und open', async () => {
  const { as } = await setup();
  await as('Ben')('react', { pointId: 'p-ok', emoji: '😂' });
  await as('Carla')('react', { pointId: 'p-open', emoji: '👎' });
  const { data } = await as('Anna')('getCategory', { id: 'c1' });
  const byId = Object.fromEntries([...data.history, ...data.open].map((e) => [e.id, e.reactions]));
  assert.deepEqual(byId['p-ok'], [{ emoji: '😂', username: 'Ben' }]);
  assert.deepEqual(byId['p-open'], [{ emoji: '👎', username: 'Carla' }]);
  assert.deepEqual(byId['p-legacy'], []);
});

test('Admin-Löschen nimmt Reaktionen mit', async () => {
  const { as, db } = await setup();
  // direkt einfügen, damit der Test nicht von der Aktion react abhängt
  for (const id of ['p-ok', 'p-open']) {
    await db.prepare("INSERT INTO reactions (point_id, username, emoji) VALUES (?, 'Ben', '😂')").bind(id).run();
  }
  assert.equal((await rows(db)).length, 2);
  assert.equal((await as('Anna')('adminDeletePoint', { id: 'p-ok' })).ok, true);
  assert.deepEqual(await rows(db, "WHERE point_id = 'p-ok'"), []);
  assert.equal((await as('Anna')('adminDeleteCategory', { id: 'c1' })).ok, true);
  assert.deepEqual(await rows(db), []);
});
