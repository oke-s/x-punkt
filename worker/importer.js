// Einmaliger Umzug: Import-Aktionen, nur mit IMPORT_KEY und nur bis `importFinish`.
import * as q from './db.js';
import { nameKey } from './rules.js';

const ok = (data) => ({ ok: true, data });
const fail = (error, detail) => (detail ? { ok: false, error, detail } : { ok: false, error });

const TABLES = ['users', 'categories', 'points', 'proofs'];
const str = (v) => (v == null ? '' : String(v));

// Konstante Laufzeit: beide Seiten werden gehasht und vollständig verglichen.
async function keyMatches(given, expected, deps) {
  if (typeof expected !== 'string' || !expected || typeof given !== 'string') return false;
  const [a, b] = await Promise.all([deps.sha256Hex(given), deps.sha256Hex(expected)]);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function userStatement(db, row, deps) {
  const username = str(row.username).trim();
  if (!username) return null;
  let { salt, hash } = { salt: str(row.salt), hash: str(row.hash) };
  if (!hash && str(row.password)) {
    // Klartext nie speichern: neuer Salt, nur der Hash bleibt.
    salt = deps.uuid();
    hash = await deps.sha256Hex(salt + ':' + str(row.password));
  }
  return db
    .prepare('INSERT OR REPLACE INTO users (username, name_key, salt, hash, token, is_admin) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(username, nameKey(username), salt, hash, str(row.token), row.admin === true ? 1 : 0);
}

function categoryStatement(db, row) {
  const name = str(row.name).trim();
  if (!str(row.id) || !name) return null;
  return db
    .prepare('INSERT OR REPLACE INTO categories (id, name, name_key, created_by, created_at, emoji) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(str(row.id), name, nameKey(name), str(row.created_by), str(row.created_at), str(row.emoji));
}

function pointStatement(db, row) {
  const amount = Number(row.amount);
  if (!str(row.id) || !Number.isInteger(amount)) return null;
  return db
    .prepare(
      'INSERT OR REPLACE INTO points (id, category_id, from_user, to_user, amount, reason, created_at, status, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      str(row.id), str(row.category_id), str(row.from_user), str(row.to_user), amount, str(row.reason),
      str(row.created_at), str(row.status), str(row.decided_by), str(row.decided_at)
    );
}

function proofStatement(db, row) {
  if (!str(row.id) || !str(row.point_id) || !str(row.data)) return null;
  return db
    .prepare('INSERT OR REPLACE INTO proofs (id, point_id, uploaded_by, created_at, data) VALUES (?, ?, ?, ?, ?)')
    .bind(str(row.id), str(row.point_id), str(row.uploaded_by), str(row.created_at), str(row.data));
}

async function put(body, db, deps) {
  if (!TABLES.includes(body.table) || !Array.isArray(body.rows)) return fail('invalid_input');
  const stmts = [];
  for (const row of body.rows) {
    if (!row || typeof row !== 'object') return fail('invalid_input', { table: body.table, id: null });
    const s =
      body.table === 'users' ? await userStatement(db, row, deps)
      : body.table === 'categories' ? categoryStatement(db, row)
      : body.table === 'points' ? pointStatement(db, row)
      : proofStatement(db, row);
    if (!s) return fail('invalid_input', { table: body.table, id: str(body.table === 'users' ? row.username : row.id) });
    stmts.push(s);
  }
  if (stmts.length) await db.batch(stmts); // alles oder nichts je Portion
  return ok({ table: body.table, count: stmts.length });
}

async function count(db) {
  const out = {};
  for (const t of TABLES) out[t] = (await db.prepare(`SELECT count(*) AS n FROM ${t}`).first()).n;
  return out;
}

// true, wenn `body.action` eine Import-Aktion ist.
export const isImportAction = (action) => typeof action === 'string' && action.startsWith('import');

export async function handleImport(body, env, deps) {
  try {
    const db = env.DB;
    if (!(await keyMatches(body.importKey, env.IMPORT_KEY, deps))) return fail('not_allowed');
    if ((await q.getMeta(db, 'import_done')) === '1') return fail('not_allowed');
    switch (body.action) {
      case 'importReset':
        await db.batch(TABLES.map((t) => db.prepare(`DELETE FROM ${t}`)));
        return ok({});
      case 'importPut':
        return await put(body, db, deps);
      case 'importCount':
        return ok(await count(db));
      case 'importFinish':
        await q.setMeta(db, 'import_done', '1');
        return ok({});
      default:
        return fail('unknown_action');
    }
  } catch (e) {
    console.error('import server_error:', e && e.message); // nie Anfrage-Inhalt loggen
    return fail('server_error');
  }
}
