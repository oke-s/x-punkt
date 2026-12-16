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

// Frisch gelesen (deps.isReadOnly), damit auch ein Flag, das erst beim Warten auf den Lock
// gesetzt wurde, greift. deps.readOnly (fester Wert) gilt als Ersatz, z. B. in Tests.
function isReadOnly(deps) {
  return deps.isReadOnly ? !!deps.isReadOnly() : !!deps.readOnly;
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

  // Nur-lesen-Modus (Umzug): Login geht nur, wenn nichts geschrieben werden muss.
  if (isReadOnly(deps) && (!user.hash || !user.token)) return fail('maintenance');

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
        emoji: c.emoji || '',
        openForMe: open.filter((p) => String(p.category_id) === String(c.id)).length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }))
  );
}

// Genau ein Emoji (auch Flaggen, Hautfarben, ZWJ-Kombinationen, Tasten wie 1️⃣).
const EMOJI_RE = /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?)*)$/u;
// Tiere sind für Personen-Avatare reserviert (inkl. Tiergesichter, Katzen-Smileys, die drei Affen,
// Koralle, Fabelwesen). Stand: Unicode 17.
const ANIMAL_RANGES = [
  [0x1f400, 0x1f43f], [0x1f54a, 0x1f54a], [0x1f577, 0x1f578], [0x1f638, 0x1f640], [0x1f648, 0x1f64a],
  [0x1f980, 0x1f9ae], [0x1fab0, 0x1fab3], [0x1fab6, 0x1fab6], [0x1fab8, 0x1fab8], [0x1fabc, 0x1fabd], [0x1fabf, 0x1fabf],
  [0x1fac8, 0x1fac8], [0x1facd, 0x1facf],
];
const MAX_EMOJI = 32;

// '' = kein Emoji, null = ungültig
function cleanEmoji(raw) {
  if (raw == null) return '';
  if (typeof raw !== 'string') return null;
  const e = raw.trim();
  if (!e) return '';
  if (e.length > MAX_EMOJI || !EMOJI_RE.test(e)) return null;
  for (const ch of e) {
    const cp = ch.codePointAt(0);
    if (ANIMAL_RANGES.some(([a, b]) => cp >= a && cp <= b)) return null;
  }
  return e;
}

function actionCreateCategory(body, store, deps, me) {
  const name = cleanCategoryName(body.name);
  if (!name || name.length > MAX_CATEGORY_NAME) return fail('invalid_input');
  const emoji = cleanEmoji(body.emoji);
  if (emoji === null) return fail('invalid_emoji');
  if (store.getCategories().some((c) => normName(c.name) === normName(name))) return fail('duplicate');
  const category = { id: deps.uuid(), name, created_by: me.username, created_at: deps.now(), emoji };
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

const MAX_PROOFS = 5;
const MAX_PROOF_CHARS = 700000;
const JPEG_BASE64 = /^\/9j\/[A-Za-z0-9+/]*={0,2}$/;

function proofsOf(store, pointId) {
  return store.getProofs().filter((b) => String(b.point_id) === String(pointId));
}

function publicProof(b) {
  return { id: b.id, uploaded_by: b.uploaded_by, created_at: b.created_at };
}

function findProof(store, id) {
  const wanted = String(id == null ? '' : id);
  if (!wanted) return null;
  return store.getProofs().find((b) => String(b.id) === wanted) || null;
}

// Drive-Zugriff ohne Lock (langsam), Sheet-Zugriff unter Lock.
function actionAddProof(body, store, deps, me) {
  const data = typeof body.data === 'string' ? body.data : '';
  if (!JPEG_BASE64.test(data)) return fail('invalid_input');
  if (data.length > MAX_PROOF_CHARS) return fail('too_large');
  const point = findPoint(store, body.pointId);
  if (!point || !(point.status === OPEN || isCounted(point))) return fail('not_found');
  if (proofsOf(store, point.id).length >= MAX_PROOFS) return fail('too_many_proofs');
  const proof = { id: deps.uuid(), point_id: point.id, file_id: '', uploaded_by: me.username, created_at: deps.now() };
  proof.file_id = deps.saveFile(point.id + '_' + proof.id + '.jpg', data);
  const added = deps.withLock(() => {
    if (isReadOnly(deps)) return 'maintenance';
    if (proofsOf(store, point.id).length >= MAX_PROOFS) return false;
    store.addProof(proof);
    return true;
  });
  if (added !== true) {
    deps.trashFile(proof.file_id);
    return fail(added === 'maintenance' ? 'maintenance' : 'too_many_proofs');
  }
  return ok(publicProof(proof));
}

function actionGetProof(body, store, deps, me) {
  const proof = findProof(store, body.id);
  if (!proof) return fail('not_found');
  return ok({ id: proof.id, mime: 'image/jpeg', data: deps.readFile(proof.file_id) });
}

function actionDeleteProof(body, store, deps, me) {
  const result = deps.withLock(() => {
    if (isReadOnly(deps)) return fail('maintenance');
    const proof = findProof(store, body.id);
    if (!proof) return fail('not_found');
    if (normName(proof.uploaded_by) !== normName(me.username)) return fail('not_allowed');
    store.deleteProof(proof.id);
    return ok(proof);
  });
  if (!result.ok) return result;
  deps.trashFile(result.data.file_id);
  return ok({ id: result.data.id });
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
  const proofs = store.getProofs();
  const proofList = (p) =>
    proofs
      .filter((b) => String(b.point_id) === String(p.id))
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
      .map(publicProof);
  const base = (p) => ({ from: p.from_user, to: p.to_user, amount: Number(p.amount), reason: p.reason || '', created_at: p.created_at });
  return ok({
    category: { id: category.id, name: category.name, label: labelOf(category.name), emoji: category.emoji || '' },
    ranking: computeRanking(usernames, counted),
    history: newestFirst(counted).map((p) => ({ id: p.id, ...base(p), approved_by: p.decided_by || '', proofs: proofList(p) })),
    open: newestFirst(all.filter((p) => p.status === OPEN)).map((p) => ({
      id: p.id,
      ...base(p),
      canDecide: !isInvolved(p, me.username),
      canWithdraw: normName(p.from_user) === normName(me.username),
      proofs: proofList(p),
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
  // Beweise nehmen den Lock selbst, nur um den Sheet-Teil (Drive-Zugriff bleibt außerhalb).
  addProof: [actionAddProof, true, false],
  getProof: [actionGetProof, true, false],
  deleteProof: [actionDeleteProof, true, false],
};

// Beweise nehmen den Lock selbst (writes = false), schreiben aber trotzdem.
const WRITES_PROOFS = ['addProof', 'deleteProof'];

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
    if (isReadOnly(deps) && body.action !== 'login' && (writes || WRITES_PROOFS.includes(body.action))) return fail('maintenance');
    const run = () => {
      let me = null;
      if (writes && body.action !== 'login' && isReadOnly(deps)) return fail('maintenance');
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

if (typeof module !== 'undefined') module.exports = { handleRequest, computeRanking, cleanEmoji };
