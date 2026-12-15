import { call, login, logout, isLoggedIn, currentUser, ApiError } from './api.js';
import { escapeHtml, errorMessage, formatAmount, formatHistoryLine, formatRelativeDate } from './format.js';
import { readCache, writeCache, loadWithCache } from './cache.js';
import { applyPending } from './optimistic.js';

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

function setStatus(text) {
  const el = document.getElementById('status');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
}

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

// ---------- Login ----------

function renderLogin() {
  topbar.hidden = true;
  view.innerHTML = `
    <section class="login">
      <h1>X<span>-Punkt</span></h1>
      ${notice ? `<p class="notice">${escapeHtml(notice)}</p>` : ''}
      <form class="card stack" id="login-form">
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

async function renderHome() {
  const id = ++renderId;
  view.innerHTML = `
    <h1>Kategorien</h1>
    <p class="error" id="flash"></p>
    <p class="status" id="status" hidden></p>
    <div id="cats"><p class="loading">Lade …</p></div>
    <h2>Neue Kategorie</h2>
    <form class="card" id="new-cat">
      <div class="row">
        <input name="name" maxlength="40" placeholder="z. B. Bier" aria-label="Name der Kategorie" required>
        <button class="btn" type="submit">Anlegen</button>
      </div>
      <p class="muted" id="cat-preview" style="margin:8px 0 0"></p>
      <p class="error" id="cat-error"></p>
    </form>`;

  showFlash();
  const form = document.getElementById('new-cat');
  const preview = document.getElementById('cat-preview');
  form.name.addEventListener('input', () => {
    const n = form.name.value.trim().replace(/-punkt$/i, '').trim();
    preview.textContent = n ? `Punkte heißen dann „${n}-Punkt“.` : '';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('cat-error');
    errEl.textContent = '';
    try {
      const cat = await busy(form.querySelector('button'), '…', () => call('createCategory', { name: form.name.value }));
      const cats = readCache(store, 'cats');
      if (cats) {
        writeCache(store, 'cats', [...cats, cat].sort((a, b) => a.name.localeCompare(b.name, 'de')));
      }
      location.hash = `#/k/${encodeURIComponent(cat.id)}`;
    } catch (err) {
      errEl.textContent = errText(err);
    }
  });

  await loadWithCache({
    storage: store,
    key: 'cats',
    fetcher: () => call('listCategories'),
    isCurrent: () => id === renderId,
    onData: (cats, { stale }) => {
      document.getElementById('cats').innerHTML = cats.length
        ? `<ul class="list">${cats
            .map((c) => `<li><a href="#/k/${encodeURIComponent(c.id)}">${escapeHtml(c.label)}</a></li>`)
            .join('')}</ul>`
        : '<p class="muted">Noch keine Kategorien – leg unten die erste an.</p>';
      setStatus(stale ? 'aktualisiere …' : '');
    },
    onError: (err, { hadCache }) => {
      if (hadCache) setStatus(staleErrorText(err));
      else document.getElementById('cats').innerHTML = `<p class="error">${escapeHtml(errText(err))}</p>`;
    },
  });
}

// ---------- Kategorie: Rangliste, Verlauf, Vergabe ----------

const BACK = '<a class="back" href="#/">‹ Alle Kategorien</a>';

async function renderCategory(categoryId) {
  const id = ++renderId;
  shown = null;
  view.innerHTML = `${BACK}<p class="error" id="flash"></p><p class="status" id="status" hidden></p>
    <div id="cat-body"><p class="loading">Lade …</p></div>`;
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
      if (hadCache) setStatus(staleErrorText(err));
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

function drawCategory() {
  const body = document.getElementById('cat-body');
  if (!shown || !body) return;
  const me = currentUser();
  const data = applyPending(shown.data, pendingByCat.get(shown.categoryId) || []);
  const { category, ranking, history } = data;
  const now = new Date().toISOString();
  body.innerHTML = `
    <h1>${escapeHtml(category.label)}</h1>
    <table class="ranking"><tbody>
      ${ranking
        .map(
          (r) => `<tr class="${r.username === me ? 'mine' : ''}">
            <td class="rank">${r.rank}.</td><td>${escapeHtml(r.username)}</td><td class="pts">${r.points}</td></tr>`
        )
        .join('')}
    </tbody></table>
    <p><button class="btn block" id="give" ${usersCache ? '' : 'disabled'}>+ ${escapeHtml(category.label)} vergeben</button></p>
    <h2>Verlauf</h2>
    ${
      history.length
        ? `<ul class="history">${history
            .map((h) =>
              h.pending
                ? `<li class="pending">${formatHistoryLine(h, category.label)}<time>wird gespeichert …</time></li>`
                : `<li>${formatHistoryLine(h, category.label)}<time datetime="${escapeHtml(h.created_at)}">${escapeHtml(
                    formatRelativeDate(h.created_at, now)
                  )}</time></li>`
            )
            .join('')}</ul>`
        : '<p class="muted">Noch keine Punkte vergeben.</p>'
    }`;
  document.getElementById('give').addEventListener('click', () => openGiveDialog(category));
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
  const last = localStorage.getItem('xp_last_to');
  const dialog = document.createElement('dialog');
  dialog.innerHTML = `
    <form method="dialog" class="stack" id="give-form">
      <h2 style="margin-top:0;color:inherit">${escapeHtml(category.label)} vergeben</h2>
      <div><label for="g-to">An</label>
        <select id="g-to" name="to">${usersCache
          .map((u) => `<option value="${escapeHtml(u)}" ${u === last ? 'selected' : ''}>${escapeHtml(u)}</option>`)
          .join('')}</select></div>
      <div><label for="g-amount">Anzahl</label>
        <input id="g-amount" name="amount" type="number" inputmode="numeric" step="1" min="-1000" max="1000" value="1" required></div>
      <div class="quick">
        <button type="button" data-set="-1">−1</button>
        <button type="button" data-set="1">+1</button>
        <button type="button" data-set="5">+5</button>
      </div>
      <div><label for="g-reason">Grund (optional)</label><input id="g-reason" name="reason" maxlength="140"></div>
      <p class="error" id="g-error"></p>
      <div class="actions">
        <button type="button" class="btn secondary" id="g-cancel">Abbrechen</button>
        <button type="submit" class="btn" id="g-save">Speichern</button>
      </div>
    </form>`;
  document.body.appendChild(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  const form = dialog.querySelector('form');
  dialog.querySelectorAll('[data-set]').forEach((b) =>
    b.addEventListener('click', () => { form.amount.value = b.dataset.set; })
  );
  dialog.querySelector('#g-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = Number(form.amount.value);
    if (!form.amount.value.trim() || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1000) {
      dialog.querySelector('#g-error').textContent = 'Bitte eine ganze Zahl zwischen −1000 und 1000, ungleich 0.';
      return;
    }
    const entry = {
      from: currentUser(),
      to: form.to.value,
      amount,
      reason: form.reason.value.trim(),
      created_at: new Date().toISOString(),
    };
    localStorage.setItem('xp_last_to', entry.to);
    dialog.close();
    savePoints(category.id, entry);
  });
  dialog.showModal();
}

// Sofort anzeigen, im Hintergrund speichern; bei Fehler wieder entfernen und melden.
async function savePoints(categoryId, entry) {
  const list = pendingByCat.get(categoryId) || [];
  list.push(entry);
  pendingByCat.set(categoryId, list);
  if (shown && shown.categoryId === categoryId) drawCategory();

  let saved = false;
  try {
    await call('addPoints', { categoryId, to: entry.to, amount: entry.amount, reason: entry.reason });
    saved = true;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') return; // Logout räumt auf
    flash = `Nicht gespeichert (${formatAmount(entry.amount)} an ${entry.to}): ${errText(err)}`;
  }
  const rest = (pendingByCat.get(categoryId) || []).filter((p) => p !== entry);
  if (rest.length) pendingByCat.set(categoryId, rest);
  else pendingByCat.delete(categoryId);

  if (saved) {
    // Bestätigten Eintrag in den gespeicherten Stand übernehmen, damit nichts flackert.
    const key = `cat:${categoryId}`;
    const cached = readCache(store, key);
    if (cached) {
      const merged = applyPending(cached, [entry]);
      merged.history = merged.history.map(({ pending, ...h }) => h);
      writeCache(store, key, merged);
    }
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
  if (!isLoggedIn()) {
    renderId++;
    return renderLogin();
  }
  topbar.hidden = false;
  document.getElementById('me').textContent = currentUser();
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
