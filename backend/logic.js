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

function actionListCategories(body, store) {
  return ok(
    store
      .getCategories()
      .map((c) => ({ id: c.id, name: c.name, label: labelOf(c.name), created_by: c.created_by }))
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

// name -> [handler, needsAuth, writes]
const ACTIONS = {
  login: [actionLogin, false, true],
  listUsers: [actionListUsers, true, false],
  listCategories: [actionListCategories, true, false],
  createCategory: [actionCreateCategory, true, true],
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

if (typeof module !== 'undefined') module.exports = { handleRequest };
