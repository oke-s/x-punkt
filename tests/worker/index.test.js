const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDb } = require('./helpers.js');

async function setup() {
  const { default: worker } = await import('../../worker/index.js');
  const dbm = await import('../../worker/db.js');
  const db = await freshDb();
  await dbm.setMeta(db, 'import_done', '1');
  return { worker, env: { DB: db } };
}

const post = (body) => new Request('https://x.test/', { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } });

test('OPTIONS answers CORS', async () => {
  const { worker, env } = await setup();
  const res = await worker.fetch(new Request('https://x.test/', { method: 'OPTIONS' }), env);
  assert.ok(res.status === 200 || res.status === 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(res.headers.get('Access-Control-Allow-Methods'), /POST/);
  assert.match(res.headers.get('Access-Control-Allow-Headers'), /Content-Type/);
});

test('invalid JSON gives invalid_input', async () => {
  const { worker, env } = await setup();
  for (const raw of ['{kaputt', '', '[1]', 'null', '"x"']) {
    const res = await worker.fetch(post(raw), env);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: false, error: 'invalid_input' });
  }
});

test('POST routes to handler with CORS header', async () => {
  const { worker, env } = await setup();
  const res = await worker.fetch(post(JSON.stringify({ action: 'whoami', token: 'nope' })), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(res.headers.get('Content-Type'), /json/);
  assert.deepEqual(await res.json(), { ok: false, error: 'unauthorized' });
});

test('uncaught exception in the worker logs the message and returns server_error JSON', async () => {
  const { worker, env } = await setup();
  env.DB.prepare = () => { throw new Error('kaputt'); };
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  let res;
  try {
    res = await worker.fetch(post(JSON.stringify({ action: 'login', username: 'Anna', password: 'streng-geheim' })), env);
  } finally { console.error = orig; }
  assert.deepEqual(await res.json(), { ok: false, error: 'server_error' });
  assert.ok(logged.some((l) => l.includes('kaputt')));
  assert.ok(!logged.some((l) => l.includes('streng-geheim')));
});
