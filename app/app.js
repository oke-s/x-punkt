import { call, login, logout, isLoggedIn, currentUser, ApiError } from './api.js';
import { escapeHtml, errorMessage } from './format.js';

const view = document.getElementById('view');
const topbar = document.getElementById('topbar');
let notice = '';

function errText(err) {
  return errorMessage(err instanceof ApiError ? err.code : 'server_error');
}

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
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Einen Moment …';
    try {
      await login(form.username.value, form.password.value);
      location.hash = '#/';
      route();
    } catch (err) {
      document.getElementById('login-error').textContent = errText(err);
      btn.disabled = false;
      btn.textContent = 'Einloggen';
    }
  });
}

function renderHome() {
  view.innerHTML = `<p>Eingeloggt als ${escapeHtml(currentUser())}</p>`;
}

function route() {
  if (!isLoggedIn()) return renderLogin();
  topbar.hidden = false;
  document.getElementById('me').textContent = currentUser();
  renderHome();
}

document.getElementById('logout').addEventListener('click', () => {
  logout();
  route();
});
window.addEventListener('xp:logout', () => {
  notice = errorMessage('unauthorized');
  route();
});
window.addEventListener('hashchange', route);
route();
