const test = require('node:test');
const assert = require('node:assert/strict');
const { setupWorker } = require('./helpers.js');

async function setup() {
  const ctx = await setupWorker({ users: [{ username: 'Anna', password: 'geheim' }] });
  const token = await ctx.loginAs('Anna', 'geheim');
  const call = (action, params = {}) => ctx.call(action, params, token);
  return { ...ctx, token, call, callRaw: ctx.call };
}

test('create and list', async () => {
  const { call } = await setup();
  const res = await call('createCategory', { name: '  Bier ' });
  assert.equal(res.ok, true);
  assert.equal(res.data.name, 'Bier');
  assert.equal(res.data.label, 'Bier-Punkt');
  assert.equal(res.data.created_by, 'Anna');
  assert.equal(res.data.created_at, '2026-12-15T12:00:00.000Z');
  assert.ok(res.data.id);
  const list = await call('listCategories');
  assert.deepEqual(list, {
    ok: true,
    data: [{ id: res.data.id, name: 'Bier', label: 'Bier-Punkt', created_by: 'Anna', emoji: '', openForMe: 0 }],
  });
});

test('strips -Punkt suffix', async () => {
  const { call } = await setup();
  assert.equal((await call('createCategory', { name: 'Kaffee-Punkt' })).data.name, 'Kaffee');
  assert.equal((await call('createCategory', { name: 'Tee-punkt ' })).data.name, 'Tee');
});

test('duplicate is case-insensitive', async () => {
  const { call } = await setup();
  await call('createCategory', { name: 'Bier' });
  assert.deepEqual(await call('createCategory', { name: 'bier' }), { ok: false, error: 'duplicate' });
  assert.deepEqual(await call('createCategory', { name: 'Bier-Punkt' }), { ok: false, error: 'duplicate' });
  assert.equal((await call('listCategories')).data.length, 1);
});

test('category duplicate with umlauts', async () => {
  const { call } = await setup();
  assert.equal((await call('createCategory', { name: 'Äpfel' })).ok, true);
  assert.deepEqual(await call('createCategory', { name: 'äpfel' }), { ok: false, error: 'duplicate' });
});

test('parallel createCategory with same name: one duplicate', async () => {
  const { call } = await setup();
  const results = await Promise.all([call('createCategory', { name: 'Bier' }), call('createCategory', { name: 'bier' })]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.deepEqual(results.find((r) => !r.ok), { ok: false, error: 'duplicate' });
  assert.equal((await call('listCategories')).data.length, 1);
});

test('invalid name', async () => {
  const { call } = await setup();
  for (const name of ['', '   ', 'x'.repeat(41), '-Punkt', undefined, null]) {
    assert.deepEqual(await call('createCategory', { name }), { ok: false, error: 'invalid_input' }, `name=${name}`);
  }
  assert.equal((await call('createCategory', { name: 'x'.repeat(40) })).ok, true);
});

test('sorted case-insensitively', async () => {
  const { call } = await setup();
  for (const name of ['Zocken', 'apfel', 'Bier']) await call('createCategory', { name });
  assert.deepEqual((await call('listCategories')).data.map((c) => c.name), ['apfel', 'Bier', 'Zocken']);
});

test('category actions require token', async () => {
  const ctx = await setup();
  assert.deepEqual(await ctx.callRaw('listCategories'), { ok: false, error: 'unauthorized' });
  assert.deepEqual(await ctx.callRaw('createCategory', { name: 'X' }, 'nope'), { ok: false, error: 'unauthorized' });
});

test('create with emoji stores and lists it', async () => {
  const { call } = await setup();
  const res = await call('createCategory', { name: 'Bier', emoji: ' 🍺 ' });
  assert.equal(res.data.emoji, '🍺');
  assert.equal((await call('listCategories')).data[0].emoji, '🍺');
  assert.equal((await call('getCategory', { id: res.data.id })).data.category.emoji, '🍺');
});

test('create without emoji gives empty emoji', async () => {
  const { call } = await setup();
  const res = await call('createCategory', { name: 'Bier' });
  assert.equal(res.data.emoji, '');
  assert.equal((await call('getCategory', { id: res.data.id })).data.category.emoji, '');
});

test('accepts composed emojis', async () => {
  const { call } = await setup();
  const list = ['🏳️‍🌈', '👨🏽‍🍳', '🇩🇪', '1️⃣', '❤️‍🔥', '🏴󠁧󠁢󠁳󠁣󠁴󠁿'];
  for (const [i, emoji] of list.entries()) {
    const res = await call('createCategory', { name: `K${i}`, emoji });
    assert.equal(res.ok, true, emoji);
    assert.equal(res.data.emoji, emoji);
  }
});

test('rejects animals, also inside sequences', async () => {
  const { call } = await setup();
  for (const emoji of ['🐶', '🐉', '🦄', '🪿', '😺', '🙈', '🐻‍❄️', '🐈‍⬛', '🐦‍🔥', '🕊️', '🪸', '\u{1FAC8}', '\u{1FACD}']) {
    assert.deepEqual(await call('createCategory', { name: 'Zoo', emoji }), { ok: false, error: 'invalid_emoji' }, emoji);
  }
  assert.equal((await call('listCategories')).data.length, 0);
});

test('rejects text and multiple emojis', async () => {
  const { call } = await setup();
  for (const emoji of ['a', '🍺 Bier', '🍺🍕', '1', 'xxxxx', 42]) {
    assert.deepEqual(await call('createCategory', { name: 'Test', emoji }), { ok: false, error: 'invalid_emoji' }, String(emoji));
  }
});
