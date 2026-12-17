// Einladungs- und Passwort-Links. Der Link-Token heißt im Request `invite` (`token` ist die Sitzung).
import * as q from './db.js';
import { nameKey, MAX_USERNAME, cleanPassword } from './rules.js';

const ok = (data) => ({ ok: true, data });
const fail = (error) => ({ ok: false, error });

const VALID_DAYS = 7;
const INVALID = fail('invite_invalid');

export async function hashPassword(deps, password) {
  const salt = deps.uuid();
  return { salt, hash: await deps.sha256Hex(salt + ':' + password) };
}

// Gültiger, unbenutzter Link samt Person – sonst null.
async function validInvite(db, deps, raw) {
  const invite = typeof raw === 'string' ? raw.trim() : '';
  if (!invite) return null;
  const row = await q.inviteByHash(db, await deps.sha256Hex(invite));
  if (!row || row.used_at || deps.now() >= row.expires_at) return null;
  const user = await q.userByName(db, row.username);
  return user ? { row, user } : null;
}

async function issueLink(db, deps, username) {
  const invite = deps.uuid() + deps.uuid();
  const now = deps.now();
  const expiresAt = new Date(Date.parse(now) + VALID_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await q.replaceInvite(db, { tokenHash: await deps.sha256Hex(invite), username, createdAt: now, expiresAt });
  return ok({ username, invite, expiresAt });
}

export async function inviteInfo(body, { DB: db }, deps) {
  const found = await validInvite(db, deps, body.invite);
  if (!found) return INVALID;
  return ok({ username: found.user.username, reset: !!found.user.hash });
}

export async function redeemInvite(body, { DB: db }, deps) {
  const found = await validInvite(db, deps, body.invite);
  if (!found) return INVALID;
  const password = cleanPassword(body.password);
  if (password === null) return fail('invalid_input');
  const { salt, hash } = await hashPassword(deps, password);
  const token = deps.uuid() + deps.uuid(); // alte Sitzungen enden damit
  const redeemed = await q.redeemInvite(db, {
    tokenHash: found.row.token_hash, at: deps.now(), redeemId: deps.uuid(), username: found.user.username, salt, hash, token,
  });
  if (!redeemed) return INVALID;
  return ok({ token, username: found.user.username, admin: !!found.user.is_admin });
}

// Admin: Person nur mit Namen anlegen (ohne Passwort), optional in Kategorien, plus Link.
export async function inviteUser(body, { DB: db }, deps, me) {
  const username = String(body.username == null ? '' : body.username).trim();
  if (!username || username.length > MAX_USERNAME) return fail('invalid_input');
  const ids = body.categoryIds == null ? [] : body.categoryIds;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return fail('invalid_input');
  const categories = await Promise.all(ids.map((id) => q.categoryById(db, id)));
  if (categories.some((c) => !c)) return fail('invalid_input');
  if (await q.userByName(db, username)) return fail('duplicate_name');
  if (!(await q.insertUser(db, { username, salt: '', hash: '', token: '', is_admin: 0 }))) return fail('duplicate_name');
  const now = deps.now();
  for (const c of new Map(categories.map((c) => [c.id, c])).values()) await q.addMembers(db, c.id, [username], me.username, now);
  return issueLink(db, deps, username);
}

// Admin: Link zum (Neu-)Setzen des Passworts für eine bestehende Person.
export async function createLink(body, { DB: db }, deps) {
  const user = typeof body.username === 'string' && nameKey(body.username) ? await q.userByName(db, body.username) : null;
  if (!user) return fail('not_found');
  return issueLink(db, deps, user.username);
}
