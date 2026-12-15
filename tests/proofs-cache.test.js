const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/proofs.js');

function fakeCaches() {
  const stores = new Map();
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        put: async (key, res) => { m.set(key, res); },
        match: async (key) => (m.has(key) ? m.get(key).clone() : undefined), // wie echt: jedes Mal frische Response
        delete: async (key) => m.delete(key),
      };
    },
    async delete(name) { return stores.delete(name); },
  };
}

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

const B64 = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]).toString('base64');

test('put then get returns a jpeg blob with the same bytes', async () => {
  const { createProofCache } = await load();
  const cache = createProofCache({ caches: fakeCaches(), storage: fakeStorage() });
  await cache.put('b1', B64);
  const blob = await cache.get('b1');
  assert.equal(blob.type, 'image/jpeg');
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString('base64'), B64);
});

test('get of unknown id is undefined', async () => {
  const { createProofCache } = await load();
  const cache = createProofCache({ caches: fakeCaches(), storage: fakeStorage() });
  assert.equal(await cache.get('nope'), undefined);
});

test('evicts the least recently viewed beyond max', async () => {
  const { createProofCache } = await load();
  const cache = createProofCache({ caches: fakeCaches(), storage: fakeStorage(), max: 2 });
  await cache.put('a', B64);
  await cache.put('b', B64);
  await cache.get('a');
  await cache.put('c', B64);
  assert.equal(await cache.get('b'), undefined);
  assert.ok(await cache.get('a'));
  assert.ok(await cache.get('c'));
});

test('clearProofCache removes the cache and the index', async () => {
  const { createProofCache, clearProofCache, PROOF_CACHE } = await load();
  const caches = fakeCaches();
  const storage = fakeStorage();
  await createProofCache({ caches, storage }).put('a', B64);
  assert.ok(caches.stores.has(PROOF_CACHE));
  await clearProofCache({ caches, storage });
  assert.equal(caches.stores.has(PROOF_CACHE), false);
  assert.equal(storage.getItem('xp_proofs_lru'), null);
});

test('without Cache Storage (old browser) the cache is a no-op', async () => {
  const { createProofCache, clearProofCache } = await load();
  const storage = fakeStorage();
  const cache = createProofCache({ caches: undefined, storage });
  await cache.put('a', B64);
  assert.equal(await cache.get('a'), undefined);
  await clearProofCache({ caches: undefined, storage });
});
