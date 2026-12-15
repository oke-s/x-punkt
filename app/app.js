import { call, login, logout, isLoggedIn, currentUser, ApiError } from './api.js';
import { escapeHtml, errorMessage, formatAmount, formatTime, groupByDay, initial } from './format.js';
import { readCache, writeCache, loadWithCache } from './cache.js';
import { applyPending, openFromPoint } from './optimistic.js';

const view = document.getElementById('view');
const topbar = document.getElementById('topbar');
const store = localStorage;
let notice = '';
let renderId = 0; // verhindert, dass eine langsame alte Antwort eine neuere Ansicht überschreibt
let usersCache = null;
const pendingByCat = new Map(); // categoryId -> noch nicht bestätigte Vergaben
let shown = null; // { categoryId, data } der aktuell angezeigten Kategorie (Serverstand)
let flash = ''; // Fehlermeldung einer gescheiterten Vergabe

function errText(err) {
  return errorMessage(err instanceof ApiError ? err.code : 'server_error');
}

// Kleiner Hinweis unten (blockiert nichts): „aktualisiere …“ bis fertig, Warnungen verschwinden nach 4 s.
let toastTimer = 0;
function setStatus(text, kind = 'busy') {
  const el = document.getElementById('toast');
  clearTimeout(toastTimer);
  if (text) {
    el.textContent = text;
    el.className = `toast show ${kind}`;
    if (kind === 'warn') toastTimer = setTimeout(() => setStatus(''), 4000);
  } else {
    el.classList.remove('show');
  }
}

// ---------- Skeletons (Platzhalter beim ersten Laden) ----------

const SKEL_ITEM = '<li><div class="item skel-item"><span class="tile skel"></span><span class="skel skel-line" style="width:45%"></span></div></li>';
const SKEL_HOME = `<ul class="list" aria-busy="true" aria-label="Lade">${SKEL_ITEM.repeat(3)}</ul>`;
const SKEL_ROW = '<li><span class="skel skel-line" style="width:1.2em"></span><span class="avatar skel"></span><span class="skel skel-line" style="flex:1;max-width:40%"></span><span class="skel skel-line" style="width:2em;margin-left:auto"></span></li>';
const SKEL_CATEGORY = `<div aria-busy="true" aria-label="Lade">
  <div class="hero"><span class="tile big skel"></span><div class="skel skel-line" style="width:50%;height:1.6rem;margin:14px auto 0"></div></div>
  <div class="stats">${'<div class="card stat"><span class="skel skel-line" style="width:60%"></span><span class="skel skel-line" style="width:30%;height:1.4rem;margin-top:10px"></span></div>'.repeat(2)}</div>
  <h2>Rangliste</h2><ol class="ranking">${SKEL_ROW.repeat(3)}</ol>
  <h2>Verlauf</h2><ul class="history">${'<li><span class="avatar skel"></span><div class="main"><span class="skel skel-line" style="width:55%"></span><span class="skel skel-line" style="width:35%;margin-top:8px"></span></div></li>'.repeat(2)}</ul>
</div>`;

function staleErrorText(err) {
  return err instanceof ApiError && err.code === 'network'
    ? 'Offline – gespeicherter Stand.'
    : `${errText(err)} (gespeicherter Stand)`;
}

function resetSession() {
  usersCache = null;
  pendingByCat.clear();
  shown = null;
  flash = '';
}

async function busy(button, label, fn) {
  const old = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.textContent = old;
  }
}

// ---------- Bottom-Sheet ----------

function openSheet(innerHtml) {
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet';
  dialog.innerHTML = `<button type="button" class="close" aria-label="Schließen">✕</button>${innerHtml}`;
  document.body.appendChild(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('.close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // Tipp auf den Hintergrund
  dialog.showModal();
  return dialog;
}

// ---------- Login ----------

function renderLogin() {
  topbar.hidden = true;
  view.innerHTML = `
    <section class="login">
      <h1>X<span>-Punkt</span></h1>
      <p class="tagline">Ranglisten für dich und deine Freunde</p>
      ${notice ? `<p class="notice">${escapeHtml(notice)}</p>` : ''}
      <form class="stack" id="login-form">
        <div><label for="u">Nutzername</label><input id="u" name="username" autocomplete="username" autocapitalize="none" required></div>
        <div><label for="p">Passwort</label><input id="p" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn block" type="submit">Einloggen</button>
        <p class="error" id="login-error"></p>
      </form>
    </section>`;
  notice = '';
  const form = document.getElementById('login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await busy(form.querySelector('button'), 'Einen Moment …', () => login(form.username.value, form.password.value));
      resetSession();
      if (location.hash === '#/' || !location.hash) route();
      else location.hash = '#/';
    } catch (err) {
      document.getElementById('login-error').textContent = errText(err);
    }
  });
}

// ---------- Startseite: Kategorien ----------

const SUGGESTIONS = ['Bier', 'Pünktlichkeit', 'Sport', 'Kochen', 'Ausreden'];

async function renderHome() {
  const id = ++renderId;
  view.innerHTML = `
    <h1>Kategorien</h1>
    <p id="flash"></p>
    <div id="cats">${SKEL_HOME}</div>
    <div class="actions-bottom"><button class="btn soft block" id="new-cat">＋ Kategorie erstellen</button></div>`;
  showFlash();
  document.getElementById('new-cat').addEventListener('click', openNewCategory);

  await loadWithCache({
    storage: store,
    key: 'cats',
    fetcher: () => call('listCategories'),
    isCurrent: () => id === renderId,
    onData: (cats, { stale }) => {
      document.getElementById('cats').innerHTML = cats.length
        ? `<ul class="list">${cats
            .map(
              (c) => `<li><a class="item" href="#/k/${encodeURIComponent(c.id)}">
                <span class="tile">${escapeHtml(initial(c.name))}</span>
                <span class="main">${escapeHtml(c.label)}</span>
                ${c.openForMe ? `<span class="badge">${c.openForMe} offen</span>` : ''}
                <span class="chev">›</span></a></li>`
            )
            .join('')}</ul>`
        : '<p class="empty">Noch keine Kategorien – erstell die erste.</p>';
      setStatus(stale ? 'aktualisiere …' : '');
    },
    onError: (err, { hadCache }) => {
      if (hadCache) setStatus(staleErrorText(err), 'warn');
      else document.getElementById('cats').innerHTML = `<p class="error">${escapeHtml(errText(err))}</p>`;
    },
  });
}

function openNewCategory() {
  const sheet = openSheet(`
    <form id="cat-form">
      <h2>Wie soll die Kategorie heißen?</h2>
      <div class="row-input" style="display:flex;gap:10px;align-items:center">
        <span class="tile" id="cat-tile">?</span>
        <input name="name" maxlength="40" placeholder="Name der Kategorie" aria-label="Name der Kategorie" required>
      </div>
      <p class="muted" id="cat-preview" style="margin:10px 4px 14px;min-height:1.2em"></p>
      <div class="chips">${SUGGESTIONS.map((s) => `<button type="button" class="chip" data-name="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}</div>
      <p class="error" id="cat-error"></p>
      <button class="btn block" type="submit">Erstellen</button>
    </form>`);
  const form = sheet.querySelector('form');
  const update = () => {
    const n = form.name.value.trim().replace(/-punkt$/i, '').trim();
    sheet.querySelector('#cat-preview').textContent = n ? `Punkte heißen dann „${n}-Punkt“.` : '';
    sheet.querySelector('#cat-tile').textContent = n ? initial(n) : '?';
  };
  form.name.addEventListener('input', update);
  sheet.querySelectorAll('[data-name]').forEach((b) =>
    b.addEventListener('click', () => { form.name.value = b.dataset.name; update(); form.name.focus(); })
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = sheet.querySelector('#cat-error');
    errEl.textContent = '';
    try {
      const cat = await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () =>
        call('createCategory', { name: form.name.value })
      );
      const cats = readCache(store, 'cats');
      if (cats) {
        writeCache(store, 'cats', [...cats, cat].sort((a, b) => a.name.localeCompare(b.name, 'de')));
      }
      sheet.close();
      location.hash = `#/k/${encodeURIComponent(cat.id)}`;
    } catch (err) {
      errEl.textContent = errText(err);
    }
  });
}

// ---------- Kategorie: Rangliste, Verlauf, Vergabe ----------

async function renderCategory(categoryId) {
  const id = ++renderId;
  shown = null;
  view.innerHTML = `<a class="back" href="#/">‹ Zurück</a>
    <p id="flash"></p>
    <div id="cat-body">${SKEL_CATEGORY}</div>`;
  showFlash();
  loadUsers();
  await loadWithCache({
    storage: store,
    key: `cat:${categoryId}`,
    fetcher: () => call('getCategory', { id: categoryId }),
    isCurrent: () => id === renderId,
    onData: (data, { stale }) => {
      shown = { categoryId, data };
      drawCategory();
      setStatus(stale ? 'aktualisiere …' : '');
    },
    onError: (err, { hadCache }) => {
      if (hadCache) setStatus(staleErrorText(err), 'warn');
      else document.getElementById('cat-body').innerHTML = `<p class="error">${escapeHtml(errText(err))}</p>`;
    },
  });
}

function showFlash() {
  const el = document.getElementById('flash');
  if (!el) return;
  el.textContent = flash;
  flash = '';
}

function historyItem(h, label, me) {
  const amtClass = h.amount > 0 ? 'pos' : 'neg';
  const parts = [];
  if (h.reason) parts.push(escapeHtml(h.reason));
  if (h.approved_by) parts.push(`bestätigt von ${escapeHtml(h.approved_by)}`);
  const sub = parts.length ? parts.join(' · ') : `${escapeHtml(h.from)} hat ${escapeHtml(label)} vergeben`;
  return `<li>
    <span class="avatar ${h.to === me ? 'me' : ''}">${escapeHtml(initial(h.to))}</span>
    <div class="main">
      <div class="who">${escapeHtml(h.from)} → ${escapeHtml(h.to)}</div>
      <div class="why">${sub}</div>
    </div>
    <div class="side">
      <div class="amt ${amtClass}">${formatAmount(h.amount)}</div>
      <time datetime="${escapeHtml(h.created_at)}">${escapeHtml(formatTime(h.created_at))}</time>
    </div></li>`;
}

function openItem(o, me) {
  const amtClass = o.amount > 0 ? 'pos' : 'neg';
  let actions = '';
  if (o.saving) actions = '<span class="muted">wird gesendet …</span>';
  else if (o.canDecide)
    actions = `<button class="btn secondary small" data-decide="reject" data-id="${escapeHtml(o.id)}">Ablehnen</button>
      <button class="btn small" data-decide="approve" data-id="${escapeHtml(o.id)}">Bestätigen</button>`;
  else if (o.canWithdraw)
    actions = `<span class="muted">wartet auf Bestätigung</span>
      <button class="btn secondary small" data-withdraw data-id="${escapeHtml(o.id)}">Zurückziehen</button>`;
  else actions = '<span class="muted">wartet auf Bestätigung durch andere</span>';
  return `<li class="open-item ${o.saving ? 'pending' : ''}">
    <div class="open-top">
      <span class="avatar ${o.to === me ? 'me' : ''}">${escapeHtml(initial(o.to))}</span>
      <div class="main">
        <div class="who">${escapeHtml(o.from)} → ${escapeHtml(o.to)}</div>
        ${o.reason ? `<div class="why">${escapeHtml(o.reason)}</div>` : ''}
      </div>
      <div class="side"><div class="amt ${amtClass}">${formatAmount(o.amount)}</div></div>
    </div>
    <div class="open-actions">${actions}</div></li>`;
}

function drawCategory() {
  const body = document.getElementById('cat-body');
  if (!shown || !body) return;
  const me = currentUser();
  const data = applyPending(shown.data, pendingByCat.get(shown.categoryId) || []);
  const { category, ranking, history } = data;
  const open = data.open || [];
  const mine = ranking.find((r) => r.username === me);
  const groups = groupByDay(history);
  body.innerHTML = `
    <div class="hero"><span class="tile big">${escapeHtml(initial(category.name))}</span><h1>${escapeHtml(category.label)}</h1></div>
    ${
      open.length
        ? `<h2>Wartet auf Bestätigung</h2><ul class="history">${open.map((o) => openItem(o, me)).join('')}</ul>`
        : ''
    }
    <div class="stats">
      <div class="card stat"><span>Deine ${escapeHtml(category.label)}e</span><b>${String(mine ? mine.points : 0).replace("-", "−")}</b></div>
      <div class="card stat"><span>Dein Platz</span><b>${mine ? `${mine.rank}.` : '–'} <small class="muted" style="font-size:.9rem">von ${ranking.length}</small></b></div>
    </div>
    <h2>Rangliste</h2>
    <ol class="ranking">
      ${ranking
        .map(
          (r) => `<li class="${r.username === me ? 'mine' : ''}">
            <span class="rank">${r.rank}.</span>
            <span class="avatar ${r.username === me ? 'me' : ''}">${escapeHtml(initial(r.username))}</span>
            <span class="name">${escapeHtml(r.username)}</span>
            <span class="pts">${String(r.points).replace("-", "−")}</span></li>`
        )
        .join('')}
    </ol>
    <h2>Verlauf</h2>
    ${
      groups.length
        ? groups
            .map(
              (g) => `<p class="day">${escapeHtml(g.label)}</p>
                <ul class="history">${g.items.map((h) => historyItem(h, category.label, me)).join('')}</ul>`
            )
            .join('')
        : '<p class="empty">Noch keine Punkte vergeben.</p>'
    }
    <button class="fab" id="give" ${usersCache ? '' : 'disabled'}>＋ ${escapeHtml(category.label)} vergeben</button>`;
  document.getElementById('give').addEventListener('click', () => openGiveDialog(category));
  body.querySelectorAll('[data-decide]').forEach((b) =>
    b.addEventListener('click', () => resolveOpen(b, 'decidePoint', { id: b.dataset.id, decision: b.dataset.decide }))
  );
  body.querySelectorAll('[data-withdraw]').forEach((b) =>
    b.addEventListener('click', () => resolveOpen(b, 'withdrawPoint', { id: b.dataset.id }))
  );
}

// Bestätigen, Ablehnen, Zurückziehen: auf das Backend warten, dann neu laden.
async function resolveOpen(button, action, params) {
  const categoryId = shown && shown.categoryId;
  button.closest('.open-actions').querySelectorAll('button').forEach((b) => { b.disabled = true; });
  button.textContent = '…';
  try {
    await call(action, params);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') return;
    flash = errText(err);
  }
  // Eintrag aus dem gespeicherten Stand nehmen, damit er nicht kurz wieder auftaucht.
  const key = `cat:${categoryId}`;
  const cached = readCache(store, key);
  if (cached && cached.open) {
    writeCache(store, key, { ...cached, open: cached.open.filter((o) => o.id !== params.id) });
  }
  if (shown && shown.categoryId === categoryId) renderCategory(categoryId);
  else showFlash();
}

function loadUsers() {
  return loadWithCache({
    storage: store,
    key: 'users',
    fetcher: () => call('listUsers'),
    onData: (users) => {
      usersCache = users;
      const give = document.getElementById('give');
      if (give) give.disabled = false;
    },
    onError: () => {}, // Hinweis kommt schon über die Kategorie-Anfrage
  });
}

function openGiveDialog(category) {
  const me = currentUser();
  const others = usersCache.filter((u) => u.trim().toLowerCase() !== String(me).trim().toLowerCase());
  const last = localStorage.getItem('xp_last_to');
  const preselect = others.includes(last) ? last : others[0];
  const sheet = openSheet(`
    <form id="give-form" class="stack">
      <h2>${escapeHtml(category.label)} vergeben</h2>
      <div><label>An wen?</label>
        <div class="chips">${others
          .map(
            (u) => `<label class="chip"><input type="radio" name="to" value="${escapeHtml(u)}" ${u === preselect ? 'checked' : ''}>${escapeHtml(u)}</label>`
          )
          .join('')}</div></div>
      <div><label for="g-amount">Wie viele?</label>
        <div class="amount">
          <button type="button" class="step" data-add="-1" aria-label="eins weniger">−</button>
          <input id="g-amount" name="amount" type="number" inputmode="numeric" step="1" min="-1000" max="1000" value="1" required>
          <button type="button" class="step" data-add="1" aria-label="eins mehr">+</button>
        </div>
        <div class="quick">
          <button type="button" data-set="-1">−1</button>
          <button type="button" data-set="1">+1</button>
          <button type="button" data-set="5">+5</button>
          <button type="button" data-set="10">+10</button>
        </div></div>
      <div><label for="g-reason">Wofür? (optional)</label><input id="g-reason" name="reason" maxlength="140" placeholder="z. B. Runde geschmissen"></div>
      <p class="muted" style="margin:0 4px">Zählt, sobald jemand Unbeteiligtes bestätigt.</p>
      <p class="error" id="g-error"></p>
      <button type="submit" class="btn block" id="g-save">Vergeben</button>
    </form>`);
  const form = sheet.querySelector('form');
  sheet.querySelectorAll('[data-set]').forEach((b) =>
    b.addEventListener('click', () => { form.amount.value = b.dataset.set; })
  );
  sheet.querySelectorAll('[data-add]').forEach((b) =>
    b.addEventListener('click', () => {
      let v = (parseInt(form.amount.value, 10) || 0) + Number(b.dataset.add);
      if (v === 0) v += Number(b.dataset.add); // 0 überspringen
      form.amount.value = Math.max(-1000, Math.min(1000, v));
    })
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = Number(form.amount.value);
    if (!form.amount.value.trim() || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1000) {
      sheet.querySelector('#g-error').textContent = 'Bitte eine ganze Zahl zwischen −1000 und 1000, ungleich 0.';
      return;
    }
    const to = form.querySelector('input[name=to]:checked');
    if (!to) {
      sheet.querySelector('#g-error').textContent = 'Bitte auswählen, an wen.';
      return;
    }
    const entry = {
      from: currentUser(),
      to: to.value,
      amount,
      reason: form.reason.value.trim(),
      created_at: new Date().toISOString(),
    };
    localStorage.setItem('xp_last_to', entry.to);
    sheet.close();
    savePoints(category.id, entry);
  });
}

// Sofort anzeigen, im Hintergrund speichern; bei Fehler wieder entfernen und melden.
async function savePoints(categoryId, entry) {
  const list = pendingByCat.get(categoryId) || [];
  list.push(entry);
  pendingByCat.set(categoryId, list);
  if (shown && shown.categoryId === categoryId) drawCategory();

  let saved = null;
  try {
    saved = await call('addPoints', { categoryId, to: entry.to, amount: entry.amount, reason: entry.reason });
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') return; // Logout räumt auf
    flash = `Nicht gespeichert (${formatAmount(entry.amount)} an ${entry.to}): ${errText(err)}`;
  }
  const rest = (pendingByCat.get(categoryId) || []).filter((p) => p !== entry);
  if (rest.length) pendingByCat.set(categoryId, rest);
  else pendingByCat.delete(categoryId);

  if (saved) {
    // Offenen Eintrag in den gespeicherten Stand übernehmen, damit nichts flackert.
    const key = `cat:${categoryId}`;
    const cached = readCache(store, key);
    if (cached) writeCache(store, key, { ...cached, open: [openFromPoint(saved), ...(cached.open || [])] });
  }
  if (!shown || shown.categoryId !== categoryId) {
    showFlash(); // anderer Bildschirm: Meldung dort zeigen (oder beim nächsten Aufruf)
    return;
  }
  if (!pendingByCat.has(categoryId)) {
    renderCategory(categoryId); // gespeicherter Stand sofort, frischer Stand vom Backend danach
    return;
  }
  // weitere Vergaben laufen noch: nur neu zeichnen
  const cached = readCache(store, `cat:${categoryId}`);
  if (cached) shown.data = cached;
  drawCategory();
  showFlash();
}

// ---------- Router ----------

function route() {
  setStatus('');
  if (!isLoggedIn()) {
    renderId++;
    return renderLogin();
  }
  topbar.hidden = false;
  const meEl = document.getElementById('me');
  meEl.textContent = currentUser();
  meEl.dataset.initial = initial(currentUser());
  const m = location.hash.match(/^#\/k\/(.+)$/);
  if (m) return renderCategory(decodeURIComponent(m[1]));
  return renderHome();
}

document.getElementById('logout').addEventListener('click', () => {
  logout();
  resetSession();
  route();
});
window.addEventListener('xp:logout', () => {
  notice = errorMessage('unauthorized');
  resetSession();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  route();
});
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
