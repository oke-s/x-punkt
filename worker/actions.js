// Nutzer-Aktionen. Antworten haben dieselbe Form wie im früheren Apps-Script-Backend.
import * as q from './db.js';
import { ADMIN_TABLE } from './admin.js';
import { inviteInfo, redeemInvite } from './invites.js';
import {
  nameKey, cleanCategoryName, labelOf, cleanEmoji, parseAmount, computeRanking, newestFirst,
  isCounted, isInvolved, MAX_CATEGORY_NAME, MAX_REASON, MAX_PROOFS, MAX_PROOF_CHARS, JPEG_BASE64, OPEN, APPROVED, REACTIONS,
} from './rules.js';

const ok = (data) => ({ ok: true, data });
const fail = (error) => ({ ok: false, error });
const hasMember = (members, name) => members.some((m) => nameKey(m) === nameKey(name));

async function login(body, { DB: db }, deps) {
  const user = await q.userByName(db, body.username);
  const password = String(body.password == null ? '' : body.password);
  if (!user || !password || !user.hash) return fail('bad_login');
  if ((await deps.sha256Hex(user.salt + ':' + password)) !== user.hash) return fail('bad_login');
  let token = user.token;
  if (!token) {
    token = deps.uuid() + deps.uuid();
    if (!(await q.setTokenIfEmpty(db, user.username, token))) {
      token = (await q.userByName(db, user.username)).token;
    }
  }
  return ok({ token, username: user.username, admin: !!user.is_admin });
}

async function whoami(body, { DB: db }, deps, me) {
  return ok({ username: me.username, admin: !!me.is_admin });
}

async function listUsers(body, { DB: db }) {
  return ok((await q.listUsers(db)).map((u) => u.username));
}

async function listCategories(body, { DB: db }, deps, me) {
  const [categories, open, mine] = await Promise.all([
    q.listCategories(db),
    q.openCountsFor(db, me.username),
    q.memberCategoryIds(db, me.username),
  ]);
  return ok(
    categories
      .map((c) => ({
        id: c.id,
        name: c.name,
        label: labelOf(c.name),
        created_by: c.created_by,
        emoji: c.emoji || '',
        openForMe: mine.has(c.id) ? open[c.id] || 0 : 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }))
  );
}

async function createCategory(body, { DB: db }, deps, me) {
  const name = cleanCategoryName(body.name);
  if (!name || name.length > MAX_CATEGORY_NAME) return fail('invalid_input');
  const emoji = cleanEmoji(body.emoji);
  if (emoji === null) return fail('invalid_emoji');
  const invited = body.members === undefined ? [] : await q.resolveUsers(db, body.members);
  if (!invited) return fail('invalid_input');
  const category = { id: deps.uuid(), name, created_by: me.username, created_at: deps.now(), emoji };
  if (!(await q.insertCategory(db, category))) return fail('duplicate');
  await q.addMembers(db, category.id, [me.username, ...invited], me.username, category.created_at);
  return ok({ ...category, label: labelOf(name), members: await q.membersOf(db, category.id) });
}

async function addPoints(body, { DB: db }, deps, me) {
  const category = await q.categoryById(db, body.categoryId);
  if (!category) return fail('not_found');
  const to = await q.userByName(db, body.to);
  if (!to) return fail('invalid_input');
  if (nameKey(to.username) === nameKey(me.username)) return fail('self_points');
  const members = await q.membersOf(db, category.id);
  if (!hasMember(members, me.username) || !hasMember(members, to.username)) return fail('not_member');
  // Ohne unbeteiligtes Mitglied kann niemand bestätigen: dann zählt der Punkt sofort.
  const needsApproval = members.some((m) => nameKey(m) !== nameKey(me.username) && nameKey(m) !== nameKey(to.username));
  const amount = parseAmount(body.amount);
  if (amount === null) return fail('invalid_input');
  const reason = String(body.reason == null ? '' : body.reason).trim();
  if (reason.length > MAX_REASON) return fail('invalid_input');
  const now = deps.now();
  const point = {
    id: deps.uuid(),
    category_id: category.id,
    from_user: me.username,
    to_user: to.username,
    amount,
    reason,
    created_at: now,
    status: needsApproval ? OPEN : APPROVED,
    decided_by: '',
    decided_at: needsApproval ? '' : now,
  };
  await q.insertPoint(db, point);
  return ok(point);
}

// Bedingtes UPDATE: nur aus `offen`, sonst hat jemand anderes schneller entschieden.
async function decide(db, deps, me, point, status) {
  const fields = { status, decided_by: me.username, decided_at: deps.now() };
  if (!(await q.decidePoint(db, point.id, status, fields.decided_by, fields.decided_at))) return fail('already_decided');
  return ok({ ...point, ...fields });
}

async function decidePoint(body, { DB: db }, deps, me) {
  const status = body.decision === 'approve' ? APPROVED : body.decision === 'reject' ? 'abgelehnt' : null;
  if (!status) return fail('invalid_input');
  const point = await q.pointById(db, body.id);
  if (!point) return fail('not_found');
  if (point.status !== OPEN) return fail('already_decided');
  if (!hasMember(await q.membersOf(db, point.category_id), me.username)) return fail('not_member');
  if (isInvolved(point, me.username)) return fail('not_allowed');
  return decide(db, deps, me, point, status);
}

async function withdrawPoint(body, { DB: db }, deps, me) {
  const point = await q.pointById(db, body.id);
  if (!point) return fail('not_found');
  if (point.status !== OPEN) return fail('already_decided');
  if (nameKey(point.from_user) !== nameKey(me.username)) return fail('not_allowed');
  return decide(db, deps, me, point, 'zurückgezogen');
}

async function getCategory(body, { DB: db }, deps, me) {
  const category = await q.categoryById(db, body.id);
  if (!category) return fail('not_found');
  const [all, members, proofs, reactions] = await Promise.all([
    q.pointsOfCategory(db, category.id),
    q.membersOf(db, category.id),
    q.proofsOfCategory(db, category.id),
    q.reactionsOfCategory(db, category.id),
  ]);
  const byPoint = {};
  proofs.forEach((b) => {
    (byPoint[b.point_id] = byPoint[b.point_id] || []).push({ id: b.id, uploaded_by: b.uploaded_by, created_at: b.created_at });
  });
  const reactionsBy = {};
  reactions.forEach((r) => {
    (reactionsBy[r.point_id] = reactionsBy[r.point_id] || []).push({ emoji: r.emoji, username: r.username });
  });
  const counted = all.filter(isCounted);
  const isMember = hasMember(members, me.username);
  const base = (p) => ({ from: p.from_user, to: p.to_user, amount: Number(p.amount), reason: p.reason || '', created_at: p.created_at });
  return ok({
    category: { id: category.id, name: category.name, label: labelOf(category.name), emoji: category.emoji || '' },
    members,
    isMember,
    needsApproval: members.length >= 3,
    ranking: computeRanking(members, counted),
    history: newestFirst(counted).map((p) => ({
      id: p.id, ...base(p), approved_by: p.decided_by || '', proofs: byPoint[p.id] || [], reactions: reactionsBy[p.id] || [],
    })),
    open: newestFirst(all.filter((p) => p.status === OPEN)).map((p) => ({
      id: p.id,
      ...base(p),
      canDecide: isMember && !isInvolved(p, me.username),
      canWithdraw: nameKey(p.from_user) === nameKey(me.username),
      proofs: byPoint[p.id] || [],
      reactions: reactionsBy[p.id] || [],
    })),
  });
}

const publicProof = (b) => ({ id: b.id, uploaded_by: b.uploaded_by, created_at: b.created_at });

async function addProof(body, { DB: db }, deps, me) {
  const data = typeof body.data === 'string' ? body.data : '';
  if (!JPEG_BASE64.test(data)) return fail('invalid_input');
  if (data.length > MAX_PROOF_CHARS) return fail('too_large');
  const point = await q.pointById(db, body.pointId);
  if (!point || !(point.status === OPEN || isCounted(point))) return fail('not_found');
  const proof = { id: deps.uuid(), point_id: point.id, uploaded_by: me.username, created_at: deps.now(), data };
  // Die Obergrenze entscheidet das bedingte INSERT, nicht eine vorherige Zählung.
  if (!(await q.insertProofLimited(db, proof, MAX_PROOFS))) return fail('too_many_proofs');
  return ok(publicProof(proof));
}

async function getProof(body, { DB: db }) {
  const proof = await q.proofById(db, body.id, true);
  if (!proof) return fail('not_found');
  return ok({ id: proof.id, mime: 'image/jpeg', data: proof.data });
}

async function deleteProof(body, { DB: db }, deps, me) {
  const proof = await q.proofById(db, body.id);
  if (!proof) return fail('not_found');
  if (nameKey(proof.uploaded_by) !== nameKey(me.username)) return fail('not_allowed');
  if (!(await q.deleteProof(db, proof.id))) return fail('not_found');
  return ok({ id: proof.id });
}

// Eigene Reaktion setzen, ersetzen ('😂' usw.) oder entfernen (''); nur an offenen oder gezählten Vergaben.
// Mitglieder holen weitere Personen dazu; wer schon drin ist, bleibt es.
async function addMembers(body, { DB: db }, deps, me) {
  const category = await q.categoryById(db, body.categoryId);
  if (!category) return fail('not_found');
  if (!hasMember(await q.membersOf(db, category.id), me.username)) return fail('not_member');
  const names = Array.isArray(body.usernames) && body.usernames.length ? await q.resolveUsers(db, body.usernames) : null;
  if (!names) return fail('invalid_input');
  await q.addMembers(db, category.id, names, me.username, deps.now());
  return ok({ members: await q.membersOf(db, category.id) });
}

async function react(body, { DB: db }, deps, me) {
  const emoji = body.emoji;
  const pointId = typeof body.pointId === 'string' ? body.pointId : '';
  if (!pointId || typeof emoji !== 'string' || (emoji !== '' && !REACTIONS.includes(emoji))) return fail('invalid_input');
  const point = await q.pointById(db, pointId);
  if (!point) return fail('not_found');
  if (point.status !== OPEN && !isCounted(point)) return fail('not_allowed');
  if (emoji) await q.setReaction(db, { point_id: point.id, username: me.username, emoji, created_at: deps.now() });
  else await q.removeReaction(db, point.id, me.username);
  return ok({ pointId: point.id, reactions: await q.reactionsOfPoint(db, point.id) });
}

// name -> [handler, needsAuth]
const NEWS_MAX = 20;
const MAX_SEEN = 40;

// Neue, für mich zählende Punkte seit „gesehen bis“. Beim ersten Mal nur den Stand setzen.
async function news(body, { DB: db }, deps, me) {
  if (!me.seen_until) {
    await q.setSeenUntil(db, me.username, deps.now());
    return ok({ points: [], more: 0, until: '', rank: null });
  }
  const rows = await q.newPointsFor(db, me.username, me.seen_until);
  let rank = null;
  const ids = new Set(rows.map((r) => r.category_id));
  if (ids.size === 1) {
    const id = rows[0].category_id;
    const [members, all] = await Promise.all([q.membersOf(db, id), q.pointsOfCategory(db, id)]);
    const mine = computeRanking(members, all.filter(isCounted)).find((r) => nameKey(r.username) === nameKey(me.username));
    if (mine) rank = { rank: mine.rank, of: members.length };
  }
  return ok({
    points: rows.slice(0, NEWS_MAX).map((r) => ({
      id: r.id,
      categoryId: r.category_id,
      category: { name: r.name, label: labelOf(r.name), emoji: r.emoji || '' },
      from: r.from_user,
      amount: Number(r.amount),
      reason: r.reason || '',
      countedAt: r.decided_at,
    })),
    more: Math.max(0, rows.length - NEWS_MAX),
    until: rows.length ? rows[0].decided_at : '',
    rank,
  });
}

async function markSeen(body, { DB: db }, deps, me) {
  const until = body.until;
  if (typeof until !== 'string' || !until || until.length > MAX_SEEN) return fail('invalid_input');
  const now = deps.now();
  await q.setSeenUntil(db, me.username, until > now ? now : until);
  return ok({ until: (await q.userByName(db, me.username)).seen_until });
}

const ACTIONS = {
  login: [login, false],
  inviteInfo: [inviteInfo, false],
  redeemInvite: [redeemInvite, false],
  whoami: [whoami, true],
  listUsers: [listUsers, true],
  listCategories: [listCategories, true],
  createCategory: [createCategory, true],
  getCategory: [getCategory, true],
  addPoints: [addPoints, true],
  decidePoint: [decidePoint, true],
  withdrawPoint: [withdrawPoint, true],
  addProof: [addProof, true],
  getProof: [getProof, true],
  deleteProof: [deleteProof, true],
  react: [react, true],
  addMembers: [addMembers, true],
  news: [news, true],
  markSeen: [markSeen, true],
  ...ADMIN_TABLE,
};

export async function handle(body, env, deps) {
  try {
    body = body || {};
    const entry = Object.prototype.hasOwnProperty.call(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!entry) return fail('unknown_action');
    const [handler, needsAuth] = entry;
    let me = null;
    if (needsAuth) {
      me = await q.userByToken(env.DB, body.token);
      if (!me) return fail('unauthorized');
    }
    return await handler(body, env, deps, me);
  } catch (e) {
    console.error('server_error:', e && e.message); // nie Anfrage-Inhalt loggen
    return fail('server_error');
  }
}
