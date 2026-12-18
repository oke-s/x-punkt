// Admin-Aktionen. Jede Aktion prüft zuerst is_admin, vor jedem Lesen oder Schreiben.
import * as q from './db.js';
import {
  cleanCategoryName, labelOf, cleanEmoji, parseAmount, newestFirst, MAX_CATEGORY_NAME, OPEN, APPROVED,
  MAX_USERNAME, cleanPassword,
} from './rules.js';
import { inviteUser, createLink, hashPassword } from './invites.js';

const ok = (data) => ({ ok: true, data });
const fail = (error) => ({ ok: false, error });

const ADMIN_STATUS = [OPEN, APPROVED, 'abgelehnt'];

const guard = (fn) => (body, env, deps, me) => (me && me.is_admin ? fn(body, env, deps, me) : fail('not_allowed'));

async function overview(body, { DB: db }) {
  const [users, categories, counts] = await Promise.all([q.listUsers(db), q.listCategories(db), q.pointCountsByCategory(db)]);
  const members = await Promise.all(categories.map((c) => q.membersOf(db, c.id)));
  const membersBy = Object.fromEntries(categories.map((c, i) => [c.id, members[i]]));
  return ok({
    users: users.map((u) => ({ username: u.username, admin: !!u.is_admin, loggedIn: !!u.token, invited: !u.hash })),
    categories: categories
      .map((c) => ({ id: c.id, name: c.name, label: labelOf(c.name), emoji: c.emoji || '', points: counts[c.id] || 0, members: membersBy[c.id] }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })),
  });
}

async function createUser(body, { DB: db }, deps) {
  const username = String(body.username == null ? '' : body.username).trim();
  const password = cleanPassword(body.password);
  if (!username || username.length > MAX_USERNAME || password === null) return fail('invalid_input');
  const { salt, hash } = await hashPassword(deps, password);
  if (!(await q.insertUser(db, { username, salt, hash, token: '', is_admin: 0 }))) return fail('duplicate');
  return ok({ username });
}

async function setPassword(body, { DB: db }, deps) {
  const password = cleanPassword(body.password);
  if (password === null) return fail('invalid_input');
  const user = await q.userByName(db, body.username);
  if (!user) return fail('not_found');
  const { salt, hash } = await hashPassword(deps, password);
  await q.updateUser(db, user.username, { salt, hash, token: '' });
  return ok({ username: user.username });
}

async function logout(body, { DB: db }) {
  const user = await q.userByName(db, body.username);
  if (!user) return fail('not_found');
  await q.updateUser(db, user.username, { token: '' });
  return ok({ username: user.username });
}

async function listPoints(body, { DB: db }) {
  const category = await q.categoryById(db, body.categoryId);
  if (!category) return fail('not_found');
  const [points, proofs] = await Promise.all([q.pointsOfCategory(db, category.id), q.proofsOfCategory(db, category.id)]);
  const byPoint = {};
  proofs.forEach((b) => {
    (byPoint[b.point_id] = byPoint[b.point_id] || []).push({ id: b.id, uploaded_by: b.uploaded_by, created_at: b.created_at });
  });
  return ok(
    newestFirst(points).map((p) => ({
      id: p.id,
      from: p.from_user,
      to: p.to_user,
      amount: Number(p.amount),
      reason: p.reason || '',
      created_at: p.created_at,
      status: p.status || APPROVED,
      decided_by: p.decided_by || '',
      proofs: byPoint[p.id] || [],
    }))
  );
}

async function updatePoint(body, { DB: db }, deps, me) {
  const fields = {};
  if (body.amount !== undefined) {
    const amount = parseAmount(body.amount);
    if (amount === null) return fail('invalid_input');
    fields.amount = amount;
  }
  if (body.status !== undefined && !ADMIN_STATUS.includes(body.status)) return fail('invalid_input');
  if (body.amount === undefined && body.status === undefined) return fail('invalid_input');
  if (body.status !== undefined) {
    const point = await q.pointById(db, String(body.id == null ? '' : body.id));
    if (!point) return fail('not_found');
    // Gleicher Status: nichts neu entscheiden (sonst gäbe es z. B. erneut einen Glückwunsch).
    if (point.status !== body.status) {
      fields.status = body.status;
      fields.decided_by = body.status === OPEN ? '' : me.username;
      fields.decided_at = body.status === OPEN ? '' : deps.now();
    }
  }
  if (!Object.keys(fields).length) return ok({ ...(await q.pointById(db, body.id)) });
  if (!(await q.updatePoint(db, String(body.id == null ? '' : body.id), fields))) return fail('not_found');
  return ok({ ...(await q.pointById(db, body.id)) });
}

async function deletePoint(body, { DB: db }) {
  const id = String(body.id == null ? '' : body.id);
  if (!(await q.deletePointWithProofs(db, id))) return fail('not_found');
  return ok({ id });
}

async function deleteProof(body, { DB: db }) {
  const id = String(body.id == null ? '' : body.id);
  if (!(await q.deleteProof(db, id))) return fail('not_found');
  return ok({ id });
}

async function renameCategory(body, { DB: db }) {
  const name = cleanCategoryName(body.name);
  if (!name || name.length > MAX_CATEGORY_NAME) return fail('invalid_input');
  const category = await q.categoryById(db, body.id);
  if (!category) return fail('not_found');
  if (!(await q.renameCategory(db, category.id, name))) return fail('duplicate');
  return ok({ id: category.id, name, label: labelOf(name) });
}

async function setEmoji(body, { DB: db }) {
  const emoji = cleanEmoji(body.emoji);
  if (emoji === null) return fail('invalid_emoji');
  const category = await q.categoryById(db, body.id);
  if (!category) return fail('not_found');
  await q.setCategoryEmoji(db, category.id, emoji);
  return ok({ id: category.id, emoji });
}

async function deleteCategory(body, { DB: db }) {
  const id = String(body.id == null ? '' : body.id);
  if (!(await q.deleteCategoryCascade(db, id))) return fail('not_found');
  return ok({ id });
}

async function addMembersAdmin(body, { DB: db }, deps, me) {
  const category = await q.categoryById(db, body.categoryId);
  if (!category) return fail('not_found');
  const names = Array.isArray(body.usernames) && body.usernames.length ? await q.resolveUsers(db, body.usernames) : null;
  if (!names) return fail('invalid_input');
  await q.addMembers(db, category.id, names, me.username, deps.now());
  return ok({ members: await q.membersOf(db, category.id) });
}

// Vergaben der Person bleiben im Verlauf; sie fällt nur aus der Rangliste.
async function removeMember(body, { DB: db }) {
  const category = await q.categoryById(db, body.categoryId);
  if (!category) return fail('not_found');
  const user = typeof body.username === 'string' ? await q.userByName(db, body.username) : null;
  if (!user || !(await q.removeMember(db, category.id, user.username))) return fail('not_found');
  return ok({ members: await q.membersOf(db, category.id) });
}

export const ADMIN_ACTIONS = {
  adminOverview: overview,
  adminCreateUser: createUser,
  adminSetPassword: setPassword,
  adminLogout: logout,
  adminListPoints: listPoints,
  adminUpdatePoint: updatePoint,
  adminDeletePoint: deletePoint,
  adminDeleteProof: deleteProof,
  adminRenameCategory: renameCategory,
  adminSetEmoji: setEmoji,
  adminDeleteCategory: deleteCategory,
  adminAddMembers: addMembersAdmin,
  adminRemoveMember: removeMember,
  adminInviteUser: inviteUser,
  adminCreateLink: createLink,
};

// name -> [guarded handler, needsAuth] für die Tabelle in actions.js
export const ADMIN_TABLE = Object.fromEntries(Object.entries(ADMIN_ACTIONS).map(([k, fn]) => [k, [guard(fn), true]]));
