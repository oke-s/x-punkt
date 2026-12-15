// Reine Backend-Logik. Läuft in Google Apps Script (globaler Scope) und in Node.

function normName(s) {
  return String(s == null ? '' : s).trim().toLowerCase();
}

function findUser(store, username) {
  const wanted = normName(username);
  if (!wanted) return null;
  return store.getUsers().find((u) => normName(u.username) === wanted) || null;
}

function requireUser(store, token) {
  const t = String(token == null ? '' : token).trim();
  if (!t) return null;
  return store.getUsers().find((u) => String(u.token || '') === t) || null;
}

function actionLogin(body, store, deps) {
  const user = findUser(store, body.username);
  const password = String(body.password == null ? '' : body.password);
  if (!user || !password) return fail('bad_login');

  if (user.hash) {
    if (deps.sha256Hex(user.salt + ':' + password) !== user.hash) return fail('bad_login');
  } else if (!user.password || user.password !== password) {
    return fail('bad_login');
  }

  const fields = {};
  if (!user.hash) {
    const salt = deps.uuid();
    fields.salt = salt;
    fields.hash = deps.sha256Hex(salt + ':' + password);
    fields.password = '';
  }
  const token = user.token || deps.uuid() + deps.uuid();
  if (!user.token) fields.token = token;
  if (Object.keys(fields).length) store.updateUser(user.username, fields);
  return ok({ token, username: user.username });
}

function actionListUsers(body, store, deps, me) {
  return ok(store.getUsers().map((u) => u.username));
}

const MAX_CATEGORY_NAME = 40;

function labelOf(name) {
  return name + '-Punkt';
}

function cleanCategoryName(raw) {
  return String(raw == null ? '' : raw).trim().replace(/-punkt$/i, '').trim();
}

const OPEN = 'offen';
const APPROVED = 'bestätigt';

// Leerer Status = Vergabe von vor der Bestätigungspflicht: gilt als bestätigt.
function isCounted(p) {
  return !p.status || p.status === APPROVED;
}

function isInvolved(p, username) {
  return normName(p.from_user) === normName(username) || normName(p.to_user) === normName(username);
}

function actionListCategories(body, store, deps, me) {
  const open = store.getPoints().filter((p) => p.status === OPEN && !isInvolved(p, me.username));
  return ok(
    store
      .getCategories()
      .map((c) => ({
        id: c.id,
        name: c.name,
        label: labelOf(c.name),
        created_by: c.created_by,
        openForMe: open.filter((p) => String(p.category_id) === String(c.id)).length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }))
  );
}

function actionCreateCategory(body, store, deps, me) {
  const name = cleanCategoryName(body.name);
  if (!name || name.length > MAX_CATEGORY_NAME) return fail('invalid_input');
  if (store.getCategories().some((c) => normName(c.name) === normName(name))) return fail('duplicate');
  const category = { id: deps.uuid(), name, created_by: me.username, created_at: deps.now() };
  store.addCategory(category);
  return ok({ ...category, label: labelOf(name) });
}

const MAX_AMOUNT = 1000;
const MAX_REASON = 140;

function parseAmount(raw) {
  let n;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string' && /^\s*[+-]?\d+\s*$/.test(raw)) n = Number(raw);
  else return null;
  if (!Number.isInteger(n) || n === 0 || Math.abs(n) > MAX_AMOUNT) return null;
  return n;
}

function computeRanking(usernames, points) {
  const totals = {};
  usernames.forEach((u) => { totals[u] = 0; });
  points.forEach((p) => {
    if (Object.prototype.hasOwnProperty.call(totals, p.to_user)) totals[p.to_user] += Number(p.amount) || 0;
  });
  const rows = usernames
    .map((username) => ({ username, points: totals[username] }))
    .sort((a, b) => b.points - a.points || a.username.localeCompare(b.username, 'de', { sensitivity: 'base' }));
  // Wettkampf-Ranking: Rang = 1 + Anzahl der Personen mit mehr Punkten (1, 1, 3).
  return rows.map((r) => ({
    rank: 1 + rows.filter((o) => o.points > r.points).length,
    username: r.username,
    points: r.points,
  }));
}

function findCategory(store, id) {
  const wanted = String(id == null ? '' : id);
  return store.getCategories().find((c) => String(c.id) === wanted) || null;
}

function actionAddPoints(body, store, deps, me) {
  const category = findCategory(store, body.categoryId);
  if (!category) return fail('not_found');
  const to = findUser(store, body.to);
  if (!to) return fail('invalid_input');
  if (normName(to.username) === normName(me.username)) return fail('self_points');
  const amount = parseAmount(body.amount);
  if (amount === null) return fail('invalid_input');
  const reason = String(body.reason == null ? '' : body.reason).trim();
  if (reason.length > MAX_REASON) return fail('invalid_input');
  const point = {
    id: deps.uuid(),
    category_id: category.id,
    from_user: me.username,
    to_user: to.username,
    amount,
    reason,
    created_at: deps.now(),
    status: OPEN,
    decided_by: '',
    decided_at: '',
  };
  store.addPoint(point);
  return ok(point);
}

function findPoint(store, id) {
  const wanted = String(id == null ? '' : id);
  if (!wanted) return null;
  return store.getPoints().find((p) => String(p.id) === wanted) || null;
}

function decide(store, deps, me, point, status) {
  const fields = { status, decided_by: me.username, decided_at: deps.now() };
  store.updatePoint(point.id, fields);
  return ok({ ...point, ...fields });
}

function actionDecidePoint(body, store, deps, me) {
  const status = body.decision === 'approve' ? APPROVED : body.decision === 'reject' ? 'abgelehnt' : null;
  if (!status) return fail('invalid_input');
  const point = findPoint(store, body.id);
  if (!point) return fail('not_found');
  if (point.status !== OPEN) return fail('already_decided');
  if (isInvolved(point, me.username)) return fail('not_allowed');
  return decide(store, deps, me, point, status);
}

function actionWithdrawPoint(body, store, deps, me) {
  const point = findPoint(store, body.id);
  if (!point) return fail('not_found');
  if (point.status !== OPEN) return fail('already_decided');
  if (normName(point.from_user) !== normName(me.username)) return fail('not_allowed');
  return decide(store, deps, me, point, 'zurückgezogen');
}

function newestFirst(points) {
  return points
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.created_at < b.p.created_at ? 1 : a.p.created_at > b.p.created_at ? -1 : b.i - a.i))
    .map(({ p }) => p);
}

function actionGetCategory(body, store, deps, me) {
  const category = findCategory(store, body.id);
  if (!category) return fail('not_found');
  const all = store.getPoints().filter((p) => String(p.category_id) === String(category.id));
  const counted = all.filter(isCounted);
  const usernames = store.getUsers().map((u) => u.username);
  const base = (p) => ({ from: p.from_user, to: p.to_user, amount: Number(p.amount), reason: p.reason || '', created_at: p.created_at });
  return ok({
    category: { id: category.id, name: category.name, label: labelOf(category.name) },
    ranking: computeRanking(usernames, counted),
    history: newestFirst(counted).map((p) => ({ ...base(p), approved_by: p.decided_by || '' })),
    open: newestFirst(all.filter((p) => p.status === OPEN)).map((p) => ({
      id: p.id,
      ...base(p),
      canDecide: !isInvolved(p, me.username),
      canWithdraw: normName(p.from_user) === normName(me.username),
    })),
  });
}

// name -> [handler, needsAuth, writes]
const ACTIONS = {
  login: [actionLogin, false, true],
  listUsers: [actionListUsers, true, false],
  listCategories: [actionListCategories, true, false],
  createCategory: [actionCreateCategory, true, true],
  addPoints: [actionAddPoints, true, true],
  getCategory: [actionGetCategory, true, false],
  decidePoint: [actionDecidePoint, true, true],
  withdrawPoint: [actionWithdrawPoint, true, true],
};

function ok(data) {
  return { ok: true, data };
}

function fail(error) {
  return { ok: false, error };
}

function handleRequest(body, store, deps) {
  try {
    body = body || {};
    const entry = Object.prototype.hasOwnProperty.call(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!entry) return fail('unknown_action');
    const [handler, needsAuth, writes] = entry;
    const run = () => {
      let me = null;
      if (needsAuth) {
        me = requireUser(store, body.token);
        if (!me) return fail('unauthorized');
      }
      return handler(body, store, deps, me);
    };
    return writes ? deps.withLock(run) : run();
  } catch (e) {
    return fail('server_error');
  }
}

if (typeof module !== 'undefined') module.exports = { handleRequest, computeRanking };
