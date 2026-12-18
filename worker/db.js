// Alle SQL-Abfragen. `db` ist D1 (Cloudflare) oder der Adapter aus dev/d1.js.
import { nameKey, OPEN, APPROVED } from './rules.js';

const USER_COLS = 'username, name_key, salt, hash, token, is_admin, seen_until';
const POINT_COLS = 'id, category_id, from_user, to_user, amount, reason, created_at, status, decided_by, decided_at';

export async function userByToken(db, token) {
  const t = String(token == null ? '' : token).trim();
  if (!t) return null;
  return db.prepare(`SELECT ${USER_COLS} FROM users WHERE token = ?`).bind(t).first();
}

export async function userByName(db, name) {
  const key = nameKey(name);
  if (!key) return null;
  return db.prepare(`SELECT ${USER_COLS} FROM users WHERE name_key = ?`).bind(key).first();
}

export async function listUsers(db) {
  const { results } = await db.prepare(`SELECT ${USER_COLS} FROM users ORDER BY rowid`).all();
  return results;
}

const USER_FIELDS = ['salt', 'hash', 'token', 'is_admin'];

export async function updateUser(db, username, fields) {
  const keys = Object.keys(fields).filter((k) => USER_FIELDS.includes(k));
  if (!keys.length) return false;
  const sql = `UPDATE users SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE username = ?`;
  const r = await db.prepare(sql).bind(...keys.map((k) => fields[k]), username).run();
  return r.meta.changes > 0;
}

// Bedingt: setzt das Token nur, solange noch keines existiert. false = jemand war schneller.
export async function setTokenIfEmpty(db, username, token) {
  const r = await db.prepare("UPDATE users SET token = ? WHERE username = ? AND token = ''").bind(token, username).run();
  return r.meta.changes > 0;
}

export async function insertUser(db, u) {
  const r = await db
    .prepare(
      'INSERT INTO users (username, name_key, salt, hash, token, is_admin) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING'
    )
    .bind(u.username, nameKey(u.username), u.salt || '', u.hash || '', u.token || '', u.is_admin ? 1 : 0)
    .run();
  return r.meta.changes > 0;
}

export async function listCategories(db) {
  const { results } = await db
    .prepare('SELECT id, name, name_key, created_by, created_at, emoji FROM categories')
    .all();
  return results;
}

export async function categoryById(db, id) {
  const v = String(id == null ? '' : id);
  if (!v) return null;
  return db
    .prepare('SELECT id, name, name_key, created_by, created_at, emoji FROM categories WHERE id = ?')
    .bind(v)
    .first();
}

export async function insertCategory(db, c) {
  const r = await db
    .prepare(
      'INSERT INTO categories (id, name, name_key, created_by, created_at, emoji) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(name_key) DO NOTHING'
    )
    .bind(c.id, c.name, nameKey(c.name), c.created_by || '', c.created_at || '', c.emoji || '')
    .run();
  return r.meta.changes > 0;
}

// Offene Punkte pro Kategorie, an denen `username` nicht beteiligt ist.
// Vergleich in JS (nameKey), weil SQL lower() nur ASCII kann.
export async function openCountsFor(db, username) {
  const key = nameKey(username);
  const { results } = await db
    .prepare('SELECT category_id, from_user, to_user FROM points WHERE status = ?')
    .bind(OPEN)
    .all();
  const out = {};
  results.forEach((r) => {
    if (nameKey(r.from_user) === key || nameKey(r.to_user) === key) return;
    out[r.category_id] = (out[r.category_id] || 0) + 1;
  });
  return out;
}

export async function pointsOfCategory(db, categoryId) {
  const { results } = await db
    .prepare(`SELECT ${POINT_COLS} FROM points WHERE category_id = ? ORDER BY created_at, rowid`)
    .bind(String(categoryId))
    .all();
  return results;
}

export async function pointById(db, id) {
  const v = String(id == null ? '' : id);
  if (!v) return null;
  return db.prepare(`SELECT ${POINT_COLS} FROM points WHERE id = ?`).bind(v).first();
}

export async function insertPoint(db, p) {
  await db
    .prepare(`INSERT INTO points (${POINT_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      p.id, p.category_id, p.from_user, p.to_user, p.amount, p.reason || '', p.created_at || '',
      p.status || '', p.decided_by || '', p.decided_at || ''
    )
    .run();
}

// Nur aus `offen`; false = schon entschieden.
export async function decidePoint(db, id, status, by, at) {
  const r = await db
    .prepare('UPDATE points SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = ?')
    .bind(status, by, at, id, OPEN)
    .run();
  return r.meta.changes > 0;
}

// Liste ohne `data`.
export async function proofsOfCategory(db, categoryId) {
  const { results } = await db
    .prepare(
      `SELECT pr.id, pr.point_id, pr.uploaded_by, pr.created_at FROM proofs pr
       JOIN points p ON p.id = pr.point_id
       WHERE p.category_id = ? ORDER BY pr.created_at, pr.rowid`
    )
    .bind(String(categoryId))
    .all();
  return results;
}

export async function reactionsOfCategory(db, categoryId) {
  const { results } = await db
    .prepare(
      `SELECT r.point_id, r.username, r.emoji FROM reactions r
       JOIN points p ON p.id = r.point_id
       WHERE p.category_id = ? ORDER BY r.created_at, r.username`
    )
    .bind(String(categoryId))
    .all();
  return results;
}

export async function reactionsOfPoint(db, pointId) {
  const { results } = await db
    .prepare('SELECT emoji, username FROM reactions WHERE point_id = ? ORDER BY created_at, username')
    .bind(String(pointId))
    .all();
  return results;
}

// Eine Reaktion pro Person und Vergabe (PRIMARY KEY): setzen oder ersetzen.
export async function setReaction(db, r) {
  await db
    .prepare(
      `INSERT INTO reactions (point_id, username, emoji, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(point_id, username) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`
    )
    .bind(r.point_id, r.username, r.emoji, r.created_at)
    .run();
}

export async function removeReaction(db, pointId, username) {
  await db.prepare('DELETE FROM reactions WHERE point_id = ? AND username = ?').bind(pointId, username).run();
}

// Atomar: höchstens `max` Bilder pro Punkt.
export async function insertProofLimited(db, proof, max = 5) {
  const r = await db
    .prepare(
      `INSERT INTO proofs (id, point_id, uploaded_by, created_at, data)
       SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM proofs WHERE point_id = ?) < ?`
    )
    .bind(proof.id, proof.point_id, proof.uploaded_by, proof.created_at, proof.data, proof.point_id, max)
    .run();
  return r.meta.changes > 0;
}

export async function proofById(db, id, withData = false) {
  const v = String(id == null ? '' : id);
  if (!v) return null;
  const cols = 'id, point_id, uploaded_by, created_at' + (withData ? ', data' : '');
  return db.prepare(`SELECT ${cols} FROM proofs WHERE id = ?`).bind(v).first();
}

export async function deleteProof(db, id) {
  const r = await db.prepare('DELETE FROM proofs WHERE id = ?').bind(id).run();
  return r.meta.changes > 0;
}

export async function getMeta(db, key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

export async function setMeta(db, key, value) {
  await db
    .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, String(value))
    .run();
}

// ---- Admin ----

export async function pointCountsByCategory(db) {
  const { results } = await db.prepare('SELECT category_id, count(*) AS n FROM points GROUP BY category_id').all();
  const out = {};
  results.forEach((r) => { out[r.category_id] = r.n; });
  return out;
}

export async function updatePoint(db, id, fields) {
  const keys = Object.keys(fields).filter((k) => ['amount', 'status', 'decided_by', 'decided_at'].includes(k));
  if (!keys.length) return false;
  const sql = `UPDATE points SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`;
  const r = await db.prepare(sql).bind(...keys.map((k) => fields[k]), id).run();
  return r.meta.changes > 0;
}

// Punkt samt Bildern in einem Batch (atomar).
export async function deletePointWithProofs(db, id) {
  const res = await db.batch([
    db.prepare('DELETE FROM proofs WHERE point_id = ?').bind(id),
    db.prepare('DELETE FROM reactions WHERE point_id = ?').bind(id),
    db.prepare('DELETE FROM points WHERE id = ?').bind(id),
  ]);
  return res[2].meta.changes > 0;
}

// Bedingt über name_key UNIQUE: false = Name vergeben (oder Kategorie fehlt).
export async function renameCategory(db, id, name) {
  const r = await db
    .prepare('UPDATE OR IGNORE categories SET name = ?, name_key = ? WHERE id = ?')
    .bind(name, nameKey(name), id)
    .run();
  return r.meta.changes > 0;
}

export async function setCategoryEmoji(db, id, emoji) {
  const r = await db.prepare('UPDATE categories SET emoji = ? WHERE id = ?').bind(emoji, id).run();
  return r.meta.changes > 0;
}

// Kategorie, Punkte und Bilder in einem Batch (atomar).
export async function deleteCategoryCascade(db, id) {
  const res = await db.batch([
    db.prepare('DELETE FROM proofs WHERE point_id IN (SELECT id FROM points WHERE category_id = ?)').bind(id),
    db.prepare('DELETE FROM reactions WHERE point_id IN (SELECT id FROM points WHERE category_id = ?)').bind(id),
    db.prepare('DELETE FROM points WHERE category_id = ?').bind(id),
    db.prepare('DELETE FROM members WHERE category_id = ?').bind(id),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
  return res[4].meta.changes > 0;
}

// ---------- Mitglieder ----------

// Mitglieder einer Kategorie, alphabetisch.
export async function membersOf(db, categoryId) {
  const { results } = await db
    .prepare('SELECT username FROM members WHERE category_id = ?')
    .bind(String(categoryId == null ? '' : categoryId))
    .all();
  return results.map((r) => r.username).sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' }));
}

// Idempotent: wer schon Mitglied ist, bleibt es (ein Eintrag pro Person).
export async function addMembers(db, categoryId, usernames, addedBy, at) {
  if (!usernames.length) return;
  await db.batch(
    usernames.map((u) =>
      db
        .prepare('INSERT INTO members (category_id, username, added_by, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(category_id, username) DO NOTHING')
        .bind(categoryId, u, addedBy || '', at || '')
    )
  );
}

export async function removeMember(db, categoryId, username) {
  const r = await db.prepare('DELETE FROM members WHERE category_id = ? AND username = ?').bind(categoryId, username).run();
  return r.meta.changes > 0;
}

export async function memberCategoryIds(db, username) {
  const { results } = await db.prepare('SELECT category_id FROM members WHERE username = ?').bind(username).all();
  return new Set(results.map((r) => r.category_id));
}

// Namen in der gespeicherten Schreibweise; null, wenn keine Liste oder ein Name unbekannt ist.
export async function resolveUsers(db, names) {
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) return null;
  const found = await Promise.all(names.map((n) => userByName(db, n)));
  if (found.some((u) => !u)) return null;
  return [...new Set(found.map((u) => u.username))];
}

// Neuer Link für eine Person; ihre unbenutzten älteren Links werden ungültig.
export async function replaceInvite(db, { tokenHash, username, createdAt, expiresAt }) {
  await db.batch([
    db.prepare("DELETE FROM invites WHERE username = ? AND used_at = ''").bind(username),
    db.prepare('INSERT INTO invites (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(tokenHash, username, createdAt, expiresAt),
  ]);
}

export async function inviteByHash(db, tokenHash) {
  return db.prepare('SELECT token_hash, username, created_at, expires_at, used_at FROM invites WHERE token_hash = ?').bind(tokenHash).first();
}

// Link einlösen und Passwort setzen in einer Transaktion: Scheitert etwas, bleibt der Link gültig.
// Nur der erste Aufruf für einen unbenutzten, nicht abgelaufenen Link gewinnt (redeem_id ist pro Aufruf eindeutig).
export async function redeemInvite(db, { tokenHash, at, redeemId, username, salt, hash, token }) {
  const res = await db.batch([
    db.prepare("UPDATE invites SET used_at = ?, redeem_id = ? WHERE token_hash = ? AND used_at = '' AND expires_at > ?").bind(at, redeemId, tokenHash, at),
    db
      .prepare('UPDATE users SET salt = ?, hash = ?, token = ? WHERE username = ? AND EXISTS (SELECT 1 FROM invites WHERE token_hash = ? AND redeem_id = ?)')
      .bind(salt, hash, token, username, tokenHash, redeemId),
  ]);
  return res[1].meta.changes === 1;
}

// Für jemanden zählende Punkte, die nach `after` gezählt wurden (neueste zuerst), samt Kategorie.
export async function newPointsFor(db, username, after) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.category_id, p.from_user, p.to_user, p.amount, p.reason, p.decided_at, c.name, c.emoji
       FROM points p JOIN categories c ON c.id = p.category_id
       WHERE p.status = ? AND p.decided_at > ? ORDER BY p.decided_at DESC, p.rowid DESC`
    )
    .bind(APPROVED, after)
    .all();
  const key = nameKey(username);
  return results.filter((r) => nameKey(r.to_user) === key);
}

// Rückt „gesehen bis“ nur vor, nie zurück.
export async function setSeenUntil(db, username, at) {
  await db.prepare('UPDATE users SET seen_until = ? WHERE username = ? AND seen_until < ?').bind(at, username, at).run();
}
