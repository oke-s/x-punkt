const crypto = require('node:crypto');
const { createD1, applyMigrations } = require('../../dev/d1.js');

async function freshDb() {
  const db = createD1();
  await applyMigrations(db);
  return db;
}

let n = 0;
const uid = (p) => p + '-' + ++n;

const sha256Hex = async (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

// users: [{ username, password, is_admin?, token? }] (Passwort wird gehasht gespeichert)
// categories / points: Zeilen wie in der Datenbank.
// members: { [categoryId]: [usernames] } legt die Mitglieder fest; ohne Angabe ist jeder
// Nutzer Mitglied jeder Kategorie (wie nach der Migration 0003).
async function setupWorker({ users = [], categories = [], points = [], members = {}, now } = {}) {
  const { handle } = await import('../../worker/actions.js');
  const dbm = await import('../../worker/db.js');
  const db = await freshDb();
  let k = 0;
  const deps = {
    now: now || (() => '2026-12-15T12:00:00.000Z'),
    uuid: () => `id-${++k}`,
    sha256Hex,
  };
  for (const u of users) {
    const salt = 'salt-' + u.username;
    await dbm.insertUser(db, {
      username: u.username,
      salt,
      hash: await sha256Hex(salt + ':' + u.password),
      token: u.token || '',
      is_admin: u.is_admin ? 1 : 0,
    });
  }
  for (const c of categories) await dbm.insertCategory(db, c);
  for (const c of categories) {
    const names = Object.prototype.hasOwnProperty.call(members, c.id) ? members[c.id] : users.map((u) => u.username);
    await dbm.addMembers(db, c.id, names, '', '');
  }
  for (const p of points) await dbm.insertPoint(db, p);
  const call = (action, params = {}, token) => handle({ action, token, ...params }, { DB: db }, deps);
  const loginAs = async (username, password) => {
    const res = await call('login', { username, password });
    if (!res.ok) throw new Error(`login failed: ${res.error}`);
    return res.data.token;
  };
  return { db, deps, call, loginAs, dbm };
}

// Eine Funktion pro Nutzer: as(user)(action, params).
async function setupAs(opts, password = 'pw') {
  const ctx = await setupWorker(opts);
  const tokens = {};
  for (const u of opts.users) tokens[u.username] = await ctx.loginAs(u.username, u.password || password);
  const as = (user) => (action, params = {}) => ctx.call(action, params, tokens[user]);
  return { ...ctx, tokens, as };
}

module.exports = { freshDb, uid, sha256Hex, setupWorker, setupAs };
