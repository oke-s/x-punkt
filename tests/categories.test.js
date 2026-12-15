const test = require('node:test');
const assert = require('node:assert/strict');
const { handleRequest } = require('../backend/logic.js');
const { createMemoryStore } = require('../backend/memoryStore.js');
const { makeDeps, loginAs } = require('./helpers.js');

function setup() {
  const store = createMemoryStore({ users: [{ username: 'Anna', password: 'geheim' }] });
  const deps = makeDeps();
  const token = loginAs(store, deps, 'Anna', 'geheim');
  const call = (action, params = {}) => handleRequest({ action, token, ...params }, store, deps);
  return { store, deps, token, call };
}

test('create and list', () => {
  const { call } = setup();
  const res = call('createCategory', { name: '  Bier ' });
  assert.equal(res.ok, true);
  assert.equal(res.data.name, 'Bier');
  assert.equal(res.data.label, 'Bier-Punkt');
  assert.equal(res.data.created_by, 'Anna');
  assert.equal(res.data.created_at, '2026-12-15T12:00:00.000Z');
  assert.ok(res.data.id);
  const list = call('listCategories');
  assert.deepEqual(list, {
    ok: true,
    data: [{ id: res.data.id, name: 'Bier', label: 'Bier-Punkt', created_by: 'Anna', emoji: '', openForMe: 0 }],
  });
});

test('strips -Punkt suffix', () => {
  const { call } = setup();
  assert.equal(call('createCategory', { name: 'Kaffee-Punkt' }).data.name, 'Kaffee');
  assert.equal(call('createCategory', { name: 'Tee-punkt ' }).data.name, 'Tee');
});

test('duplicate is case-insensitive', () => {
  const { call } = setup();
  call('createCategory', { name: 'Bier' });
  assert.deepEqual(call('createCategory', { name: 'bier' }), { ok: false, error: 'duplicate' });
  assert.deepEqual(call('createCategory', { name: 'Bier-Punkt' }), { ok: false, error: 'duplicate' });
  assert.equal(call('listCategories').data.length, 1);
});

test('invalid name', () => {
  const { call } = setup();
  for (const name of ['', '   ', 'x'.repeat(41), '-Punkt', undefined, null]) {
    assert.deepEqual(call('createCategory', { name }), { ok: false, error: 'invalid_input' }, `name=${name}`);
  }
  assert.equal(call('createCategory', { name: 'x'.repeat(40) }).ok, true);
});

test('sorted case-insensitively', () => {
  const { call } = setup();
  for (const name of ['Zocken', 'apfel', 'Bier']) call('createCategory', { name });
  assert.deepEqual(call('listCategories').data.map((c) => c.name), ['apfel', 'Bier', 'Zocken']);
});

test('category actions require token', () => {
  const { store, deps } = setup();
  assert.deepEqual(handleRequest({ action: 'listCategories' }, store, deps), { ok: false, error: 'unauthorized' });
  assert.deepEqual(handleRequest({ action: 'createCategory', name: 'X', token: 'nope' }, store, deps), { ok: false, error: 'unauthorized' });
});

test('create with emoji stores and lists it', () => {
  const { call } = setup();
  const res = call('createCategory', { name: 'Bier', emoji: ' 🍺 ' });
  assert.equal(res.data.emoji, '🍺');
  assert.equal(call('listCategories').data[0].emoji, '🍺');
  assert.equal(call('getCategory', { id: res.data.id }).data.category.emoji, '🍺');
});

test('create without emoji gives empty emoji', () => {
  const { call } = setup();
  const res = call('createCategory', { name: 'Bier' });
  assert.equal(res.data.emoji, '');
  assert.equal(call('getCategory', { id: res.data.id }).data.category.emoji, '');
});

test('accepts composed emojis', () => {
  const { call } = setup();
  const list = ['🏳️‍🌈', '👨🏽‍🍳', '🇩🇪', '1️⃣', '❤️‍🔥', '🏴󠁧󠁢󠁳󠁣󠁴󠁿'];
  list.forEach((emoji, i) => {
    const res = call('createCategory', { name: `K${i}`, emoji });
    assert.equal(res.ok, true, emoji);
    assert.equal(res.data.emoji, emoji);
  });
});

test('rejects animals, also inside sequences', () => {
  const { call } = setup();
  for (const emoji of ['🐶', '🐉', '🦄', '🪿', '😺', '🙈', '🐻‍❄️', '🐈‍⬛', '🐦‍🔥', '🕊️', '🪸', '\u{1FAC8}', '\u{1FACD}']) {
    assert.deepEqual(call('createCategory', { name: 'Zoo', emoji }), { ok: false, error: 'invalid_emoji' }, emoji);
  }
  assert.equal(call('listCategories').data.length, 0);
});

test('rejects text and multiple emojis', () => {
  const { call } = setup();
  for (const emoji of ['a', '🍺 Bier', '🍺🍕', '1', 'xxxxx', 42]) {
    assert.deepEqual(call('createCategory', { name: 'Test', emoji }), { ok: false, error: 'invalid_emoji' }, String(emoji));
  }
});
