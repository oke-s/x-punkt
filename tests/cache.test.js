const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/cache.js');

function fakeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}

test('writeCache/readCache roundtrip; missing or broken entry reads as undefined', async () => {
  const { readCache, writeCache } = await load();
  const s = fakeStorage({ 'xp_c:bad': '{nope' });
  assert.equal(readCache(s, 'x'), undefined);
  assert.equal(readCache(s, 'bad'), undefined);
  writeCache(s, 'x', { a: [1, 2] });
  assert.deepEqual(readCache(s, 'x'), { a: [1, 2] });
  assert.ok(s._map.has('xp_c:x'));
});

test('writeCache swallows storage errors (e.g. quota)', async () => {
  const { writeCache } = await load();
  const s = fakeStorage();
  s.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.doesNotThrow(() => writeCache(s, 'x', 1));
});

test('clearCache removes only xp_c: entries', async () => {
  const { clearCache } = await load();
  const s = fakeStorage({ 'xp_c:a': '1', 'xp_c:b': '2', xp_token: 't', xp_last_to: 'Ben' });
  clearCache(s);
  assert.deepEqual([...s._map.keys()].sort(), ['xp_last_to', 'xp_token']);
});

test('loadWithCache: cached value shown first as stale, then fresh value stored and shown', async () => {
  const { loadWithCache, readCache } = await load();
  const s = fakeStorage({ 'xp_c:k': JSON.stringify('old') });
  const calls = [];
  await loadWithCache({
    storage: s,
    key: 'k',
    fetcher: async () => 'new',
    onData: (v, info) => calls.push([v, info.stale]),
    onError: () => calls.push(['error']),
  });
  assert.deepEqual(calls, [['old', true], ['new', false]]);
  assert.equal(readCache(s, 'k'), 'new');
});

test('loadWithCache without cache: only fresh value', async () => {
  const { loadWithCache } = await load();
  const calls = [];
  await loadWithCache({
    storage: fakeStorage(),
    key: 'k',
    fetcher: async () => 'new',
    onData: (v, info) => calls.push([v, info.stale]),
    onError: () => calls.push(['error']),
  });
  assert.deepEqual(calls, [['new', false]]);
});

test('loadWithCache fetch error: onError gets the error and whether cached data was shown', async () => {
  const { loadWithCache } = await load();
  const err = new Error('network');
  const seen = [];
  await loadWithCache({
    storage: fakeStorage({ 'xp_c:k': JSON.stringify('old') }),
    key: 'k',
    fetcher: async () => { throw err; },
    onData: (v) => seen.push(v),
    onError: (e, info) => seen.push([e, info.hadCache]),
  });
  assert.deepEqual(seen, ['old', [err, true]]);

  const seen2 = [];
  await loadWithCache({
    storage: fakeStorage(),
    key: 'k',
    fetcher: async () => { throw err; },
    onData: (v) => seen2.push(v),
    onError: (e, info) => seen2.push([e, info.hadCache]),
  });
  assert.deepEqual(seen2, [[err, false]]);
});

test('loadWithCache does not store or show a fresh value when isCurrent() turned false', async () => {
  const { loadWithCache, readCache } = await load();
  const s = fakeStorage();
  const seen = [];
  await loadWithCache({
    storage: s,
    key: 'k',
    fetcher: async () => 'new',
    isCurrent: () => false,
    onData: (v) => seen.push(v),
    onError: () => seen.push('error'),
  });
  assert.deepEqual(seen, []);
  assert.equal(readCache(s, 'k'), 'new', 'fresh data is still worth caching');
});
