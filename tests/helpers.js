const crypto = require('node:crypto');
const { handleRequest } = require('../backend/logic.js');

function makeDeps(overrides = {}) {
  let n = 0;
  let f = 0;
  const files = new Map(); // fileId -> { name, data, trashed }
  return {
    files,
    saveFile: (name, data) => {
      const id = `file-${++f}`;
      files.set(id, { name, data, trashed: false });
      return id;
    },
    readFile: (id) => files.get(id).data,
    trashFile: (id) => { files.get(id).trashed = true; },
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
