// Lädt app/sw.js mit nachgebautem Service-Worker-Scope und prüft die fetch-Strategie.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSw() {
  const listeners = {};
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
    caches: { open: async () => ({ put() {}, addAll: async () => {} }), match: async () => undefined, keys: async () => [] },
    fetch: (req, init) => {
      fetchCalls.push({ req, init });
      return Promise.resolve({ ok: true, clone() { return this; } });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'sw.js'), 'utf8'), ctx);
  return { listeners, fetchCalls };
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
  listeners.fetch({ request: { method: 'GET', url: 'https://script.google.com/macros/s/x/exec' }, respondWith });
  assert.equal(intercepted, false);
});
