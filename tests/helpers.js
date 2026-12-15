const crypto = require('node:crypto');
const { handleRequest } = require('../backend/logic.js');

function makeDeps(overrides = {}) {
  let n = 0;
  return {
    sha256Hex: (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex'),
    uuid: () => `id-${++n}`,
    now: () => '2026-12-15T12:00:00.000Z',
    withLock: (fn) => fn(),
    ...overrides,
  };
}

function loginAs(store, deps, username, password) {
  const res = handleRequest({ action: 'login', username, password }, store, deps);
  if (!res.ok) throw new Error(`login failed: ${res.error}`);
  return res.data.token;
}

module.exports = { makeDeps, loginAs };
