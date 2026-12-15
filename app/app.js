import { call, login, logout, isLoggedIn, currentUser, ApiError } from './api.js';
import { escapeHtml, errorMessage, formatHistoryLine, formatRelativeDate } from './format.js';

const view = document.getElementById('view');
const topbar = document.getElementById('topbar');
let notice = '';
let renderId = 0; // verhindert, dass eine langsame alte Antwort eine neuere Ansicht überschreibt
let usersCache = null;

function errText(err) {
  return errorMessage(err instanceof ApiError ? err.code : 'server_error');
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
      usersCache = null;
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
      location.hash = `#/k/${encodeURIComponent(cat.id)}`;
    } catch (err) {
      errEl.textContent = errText(err);
    }
  });

  try {
    const cats = await call('listCategories');
    if (id !== renderId) return;
    document.getElementById('cats').innerHTML = cats.length
      ? `<ul class="list">${cats
          .map((c) => `<li><a href="#/k/${encodeURIComponent(c.id)}">${escapeHtml(c.label)}</a></li>`)
          .join('')}</ul>`
      : '<p class="muted">Noch keine Kategorien – leg unten die erste an.</p>';
  } catch (err) {
    if (id === renderId) document.getElementById('cats').innerHTML = `<p class="error">${escapeHtml(errText(err))}</p>`;
  }
}

// ---------- Kategorie: Rangliste, Verlauf, Vergabe ----------

async function renderCategory(categoryId) {
  const id = ++renderId;
  view.innerHTML = `<a class="back" href="#/">‹ Alle Kategorien</a><p class="loading">Lade …</p>`;
  let data;
  try {
    [data] = await Promise.all([call('getCategory', { id: categoryId }), loadUsers()]);
  } catch (err) {
    if (id === renderId) view.innerHTML = `<a class="back" href="#/">‹ Alle Kategorien</a><p class="error">${escapeHtml(errText(err))}</p>`;
    return;
  }
  if (id !== renderId) return;

  const me = currentUser();
  const { category, ranking, history } = data;
  const now = new Date().toISOString();
  view.innerHTML = `
    <a class="back" href="#/">‹ Alle Kategorien</a>
    <h1>${escapeHtml(category.label)}</h1>
    <table class="ranking"><tbody>
      ${ranking
        .map(
          (r) => `<tr class="${r.username === me ? 'mine' : ''}">
            <td class="rank">${r.rank}.</td><td>${escapeHtml(r.username)}</td><td class="pts">${r.points}</td></tr>`
        )
        .join('')}
    </tbody></table>
    <p><button class="btn block" id="give">+ ${escapeHtml(category.label)} vergeben</button></p>
    <h2>Verlauf</h2>
    ${
      history.length
        ? `<ul class="history">${history
            .map(
              (h) => `<li>${formatHistoryLine(h, category.label)}<time datetime="${escapeHtml(h.created_at)}">${escapeHtml(
                formatRelativeDate(h.created_at, now)
              )}</time></li>`
            )
            .join('')}</ul>`
        : '<p class="muted">Noch keine Punkte vergeben.</p>'
    }`;
  document.getElementById('give').addEventListener('click', () => openGiveDialog(category));
}

async function loadUsers() {
  if (!usersCache) usersCache = await call('listUsers');
  return usersCache;
}

function openGiveDialog(category) {
  const last = localStorage.getItem('xp_last_to');
  const dialog = document.createElement('dialog');
  dialog.innerHTML = `
    <form method="dialog" class="stack" id="give-form">
      <h2 style="margin-top:0;color:inherit">${escapeHtml(category.label)} vergeben</h2>
      <div><label for="g-to">An</label>
        <select id="g-to" name="to">${usersCache
          .map((u) => `<option ${u === last ? 'selected' : ''}>${escapeHtml(u)}</option>`)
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
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = dialog.querySelector('#g-error');
    errEl.textContent = '';
    if (Number(form.amount.value) === 0) {
      errEl.textContent = 'Bitte eine Anzahl ungleich 0 eingeben.';
      return;
    }
    try {
      await busy(dialog.querySelector('#g-save'), 'Speichere …', () =>
        call('addPoints', {
          categoryId: category.id,
          to: form.to.value,
          amount: form.amount.value,
          reason: form.reason.value,
        })
      );
      localStorage.setItem('xp_last_to', form.to.value);
      dialog.close();
      renderCategory(category.id);
    } catch (err) {
      errEl.textContent = errText(err);
    }
  });
  dialog.showModal();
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
  usersCache = null;
  route();
});
window.addEventListener('xp:logout', () => {
  notice = errorMessage('unauthorized');
  usersCache = null;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  route();
});
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
