// call(): Anfragen an den Worker; markSeen muss einen Reload überleben (keepalive).
const test = require('node:test');
const assert = require('node:assert/strict');

test('call passes keepalive through to fetch', async () => {
  const store = new Map([['xp_token', 't1']]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push(init); return { json: async () => ({ ok: true, data: {} }) }; };
  const { call } = await import('../app/api.js');
  await call('markSeen', { until: 'x' }, { keepalive: true });
  await call('news');
  assert.equal(seen[0].keepalive, true);
  assert.notEqual(seen[1].keepalive, true);
  assert.deepEqual(JSON.parse(seen[0].body), { until: 'x', action: 'markSeen', token: 't1' });
});
