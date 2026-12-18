// Lädt app/sw.js mit nachgebautem Service-Worker-Scope und prüft die fetch-Strategie.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSw(cacheNames = []) {
  const listeners = {};
  const deleted = [];
  const fetchCalls = [];
  const ctx = {
    URL,
    Promise,
    self: {
      location: { origin: 'https://example.github.io' },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      skipWaiting() {},
      clients: { claim() {} },
    },
    caches: {
      open: async () => ({ put() {}, addAll: async () => {} }),
      match: async () => undefined,
      keys: async () => cacheNames,
      delete: async (k) => { deleted.push(k); return true; },
    },
    fetch: (req, init) => {
      fetchCalls.push({ req, init });
      return Promise.resolve({ ok: true, clone() { return this; } });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'sw.js'), 'utf8'), ctx);
  return { listeners, fetchCalls, deleted, ctx };
}

test('same-origin GET bypasses the HTTP cache so module versions never mix after a deploy', async () => {
  const { listeners, fetchCalls } = loadSw();
  let responded;
  listeners.fetch({ request: { method: 'GET', url: 'https://example.github.io/x-punkt/app.js' }, respondWith: (p) => { responded = p; } });
  await responded;
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init && fetchCalls[0].init.cache, 'no-cache');
});

test('POST and cross-origin requests are not intercepted', () => {
  const { listeners } = loadSw();
  let intercepted = false;
  const respondWith = () => { intercepted = true; };
  listeners.fetch({ request: { method: 'POST', url: 'https://example.github.io/x' }, respondWith });
  listeners.fetch({ request: { method: 'GET', url: 'https://x-punkt.x-punkt.workers.dev/' }, respondWith });
  assert.equal(intercepted, false);
});

test('activate keeps x-punkt-proofs and the current shell cache, deletes others', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'sw.js'), 'utf8');
  const current = src.match(/const CACHE = '([^']+)'/)[1];
  const { listeners, deleted } = loadSw(['x-punkt-v1', current, 'x-punkt-proofs']);
  let done;
  listeners.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.deepEqual(deleted, ['x-punkt-v1']);
});

test('sw shell lists admin.js and reactions.js and invite.js, news.js, shareimage.js and the cache is v19', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'sw.js'), 'utf8');
  assert.match(src, /const CACHE = 'x-punkt-v19'/);
  assert.match(src, /^\s*'admin\.js',$/m);
  assert.match(src, /^\s*'reactions\.js',$/m);
  assert.match(src, /^\s*'members\.js',$/m);
  assert.match(src, /^\s*'invite\.js',$/m);
  assert.match(src, /^\s*'news\.js',$/m);
  assert.match(src, /^\s*'shareimage\.js',$/m);
});
