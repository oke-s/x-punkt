import { call, login, redeemInvite, logout, isLoggedIn, isAdmin, refreshAdmin, currentUser, ApiError } from './api.js';
import { escapeHtml, errorMessage, formatAmount, formatTime, groupByDay, initial, animal, dayLabel, categoryTile } from './format.js';
import { emojiPickerHtml, bindEmojiPicker } from './emojis.js';
import { renderAdmin } from './admin.js';
import { readCache, writeCache, clearCache, loadWithCache } from './cache.js';
import { applyPending, openFromPoint, savedPointEffect } from './optimistic.js';
import { recipientsOf } from './members.js';
import { inviteFromHash } from './invite.js';
import { newsHeadline, newsLine, sumText, shouldCheck } from './news.js';
import { shareNews } from './shareimage.js';
import { createProofCache, prepareImage, base64ToBlob } from './proofs.js';
import { reactionRow, toggleReaction, summarize, myEmoji, serialByKey } from './reactions.js';

const view = document.getElementById('view');
const topbar = document.getElementById('topbar');
const store = localStorage;
let notice = '';
let renderId = 0; // verhindert, dass eine langsame alte Antwort eine neuere Ansicht überschreibt
let usersCache = null;
const pendingByCat = new Map(); // categoryId -> noch nicht bestätigte Vergaben
let shown = null; // { categoryId, data } der aktuell angezeigten Kategorie (Serverstand)
let flash = ''; // Fehlermeldung einer gescheiterten Vergabe
const proofCache = createProofCache({ caches: globalThis.caches, storage: localStorage });
const MAX_PROOFS = 5;
const UPLOAD_FAILED = 'Bild konnte nicht hochgeladen werden – du kannst es nachreichen.';
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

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
  lastNewsCheck = 0;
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

// ---------- Glückwunsch-Dialog ----------

let lastNewsCheck = 0;
let newsBusy = false;
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Neue, für mich zählende Punkte holen – höchstens einmal pro Minute, nie über einem offenen Dialog.
async function checkNews() {
  if (newsBusy || !isLoggedIn() || inviteFromHash(location.hash) || document.querySelector('dialog[open]')) return;
  const now = Date.now();
  if (!shouldCheck(lastNewsCheck, now)) return;
  lastNewsCheck = now;
  newsBusy = true;
  try {
    const data = await call('news');
    if (data.points.length && isLoggedIn() && !document.querySelector('dialog[open]')) showNews(data);
  } catch {
    // offline o. ä.: beim nächsten Check erneut
  } finally {
    newsBusy = false;
  }
}

function confettiHtml() {
  const bits = ['🎉', '✨', '🎊', '⭐'];
  return `<div class="confetti" aria-hidden="true">${Array.from({ length: 18 }, (_, i) =>
    `<span style="left:${(i * 37) % 100}%;animation-delay:${(i % 6) * 0.12}s">${bits[i % bits.length]}</span>`).join('')}</div>`;
}

function showNews(data) {
  const head = newsHeadline(data.points);
  const sheet = openSheet(`<div class="stack news">
      ${head.tone === 'plus' && head.sum > 0 && !reduceMotion() ? confettiHtml() : ''}
      <h2>${escapeHtml(head.title)}</h2>
      <p class="news-sum ${head.sum < 0 ? 'neg' : 'pos'}">${escapeHtml(sumText(head.sum))}</p>
      ${data.rank ? `<p class="muted">Du bist jetzt auf Platz ${data.rank.rank} von ${data.rank.of}.</p>` : ''}
      <ul class="news-list">${data.points.map((p) => `<li><b>${escapeHtml(newsLine(p))}</b>${p.reason ? `<span class="muted">${escapeHtml(p.reason)}</span>` : ''}</li>`).join('')}</ul>
      ${data.more ? `<p class="muted">und ${data.more} weitere</p>` : ''}
      <button type="button" class="btn block" id="n-open">Ansehen</button>
      <button type="button" class="btn soft block" id="n-share">Teilen</button>
      <button type="button" class="btn secondary block" id="n-close">Schließen</button>
      <p class="error" id="n-error"></p>
    </div>`);
  sheet.addEventListener('close', () => {
    call('markSeen', { until: data.until }, { keepalive: true }).catch(() => {});
  });
  sheet.querySelector('#n-close').addEventListener('click', () => sheet.close());
  sheet.querySelector('#n-share').addEventListener('click', async (e) => {
    sheet.querySelector('#n-error').textContent = '';
    try {
      await busy(e.currentTarget, 'Einen Moment …', () => shareNews(data, currentUser()));
    } catch {
      sheet.querySelector('#n-error').textContent = 'Teilen hat nicht geklappt.';
    }
  });
  sheet.querySelector('#n-open').addEventListener('click', () => {
    sheet.close();
    location.hash = `#/k/${encodeURIComponent(data.points[0].categoryId)}`;
  });
  return sheet;
}

// ---------- Einladungs- bzw. Passwort-Link ----------

async function renderInvite(invite) {
  const id = ++renderId;
  topbar.hidden = true;
  view.innerHTML = `<section class="login"><h1>X<span>-Punkt</span></h1><p class="loading">Lade …</p></section>`;
  let info;
  try {
    info = await call('inviteInfo', { invite });
  } catch (err) {
    if (id !== renderId) return;
    view.innerHTML = `<section class="login"><h1>X<span>-Punkt</span></h1>
      <p class="notice">${escapeHtml(errText(err))}</p>
      <a class="btn block" href="#/">Zur Anmeldung</a></section>`;
    return;
  }
  if (id !== renderId) return;
  view.innerHTML = `
    <section class="login">
      <h1>Hallo ${escapeHtml(info.username)}</h1>
      <p class="tagline">${info.reset ? 'Setz ein neues Passwort.' : 'Setz dein Passwort für X-Punkt.'}</p>
      <form class="stack" id="invite-form">
        <input type="text" name="username" autocomplete="username" value="${escapeHtml(info.username)}" hidden readonly>
        <div><label for="p1">Passwort</label><input id="p1" name="p1" type="password" autocomplete="new-password" maxlength="100" required></div>
        <div><label for="p2">Passwort wiederholen</label><input id="p2" name="p2" type="password" autocomplete="new-password" maxlength="100" required></div>
        <button class="btn block" type="submit">Passwort speichern</button>
        <p class="error" id="invite-error"></p>
      </form>
    </section>`;
  const form = document.getElementById('invite-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('invite-error');
    errEl.textContent = '';
    if (form.p1.value !== form.p2.value) {
      errEl.textContent = 'Die Passwörter stimmen nicht überein.';
      return;
    }
    try {
      await busy(form.querySelector('button'), 'Einen Moment …', () => redeemInvite(invite, form.p1.value));
      resetSession();
      history.replaceState(null, '', '#/');
      route();
    } catch (err) {
      errEl.textContent = errText(err);
    }
  });
}

// ---------- Startseite: Kategorien ----------

const SUGGESTIONS = [
  { name: 'Bier', emoji: '🍺' },
  { name: 'Pünktlichkeit', emoji: '⏰' },
  { name: 'Sport', emoji: '⚽' },
  { name: 'Kochen', emoji: '🍳' },
  { name: 'Ausreden', emoji: '🤷' },
];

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
                <span class="tile">${escapeHtml(categoryTile(c))}</span>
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
      <div class="chips">${SUGGESTIONS.map((s) => `<button type="button" class="chip" data-name="${escapeHtml(s.name)}" data-emoji="${escapeHtml(s.emoji)}">${escapeHtml(s.emoji)} ${escapeHtml(s.name)}</button>`).join('')}</div>
      <h3 class="emoji-title">Emoji <span class="muted">(optional)</span></h3>
      ${emojiPickerHtml()}
      <h3 class="emoji-title">Wer macht mit?</h3>
      <p class="muted" style="margin:0 4px 8px">Du bist automatisch dabei.</p>
      <div class="chips" id="cat-people"></div>
      <p class="error" id="cat-error"></p>
      <button class="btn block" type="submit">Erstellen</button>
    </form>`);
  const form = sheet.querySelector('form');
  let emoji = '';
  const update = () => {
    const n = form.name.value.trim().replace(/-punkt$/i, '').trim();
    sheet.querySelector('#cat-preview').textContent = n ? `Punkte heißen dann „${n}-Punkt“.` : '';
    sheet.querySelector('#cat-tile').textContent = emoji || (n ? initial(n) : '?');
  };
  const pick = bindEmojiPicker(sheet, form, (e) => { emoji = e; update(); });
  const invited = new Set();
  const drawPeople = () => {
    const el = sheet.querySelector('#cat-people');
    if (!usersCache) { el.innerHTML = '<span class="muted">lade …</span>'; return; }
    el.innerHTML = peopleChips(usersCache.filter((u) => !sameName(u, currentUser())), invited);
    bindPeopleChips(el, invited);
  };
  drawPeople();
  if (!usersCache) loadUsers().then(drawPeople);
  form.name.addEventListener('input', update);
  sheet.querySelectorAll('[data-name]').forEach((b) =>
    b.addEventListener('click', () => { form.name.value = b.dataset.name; form.ownEmoji.value = ''; pick(b.dataset.emoji); form.name.focus(); })
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = sheet.querySelector('#cat-error');
    errEl.textContent = '';
    try {
      const cat = await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () =>
        call('createCategory', { name: form.name.value, emoji, members: [...invited] })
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

function camBadge(entry) {
  const n = (entry.proofs || []).length;
  return n ? `<span class="cam" aria-label="${n} Beweisbild${n === 1 ? '' : 'er'}">📷 ${n}</span>` : '';
}

function historyItem(h, label, me) {
  const amtClass = h.amount > 0 ? 'pos' : 'neg';
  const parts = [];
  if (h.reason) parts.push(escapeHtml(h.reason));
  if (h.approved_by) parts.push(`bestätigt von ${escapeHtml(h.approved_by)}`);
  const sub = parts.length ? parts.join(' · ') : `${escapeHtml(h.from)} hat ${escapeHtml(label)} vergeben`;
  return `<li ${h.id ? `class="tappable" data-point="${escapeHtml(h.id)}"` : ''}>
    <span class="avatar ${h.to === me ? 'me' : ''}">${animal(h.to)}</span>
    <div class="main">
      <div class="who">${escapeHtml(h.from)} → ${escapeHtml(h.to)}</div>
      <div class="why">${sub}</div>
      ${h.id && !h.saving ? reactionRow(h.id, h.reactions, me) : ''}
    </div>
    <div class="side">
      <div class="amt ${amtClass}">${formatAmount(h.amount)}</div>
      ${camBadge(h)}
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
  const tap = o.id && !o.saving ? ` tappable" data-point="${escapeHtml(o.id)}` : '';
  return `<li class="open-item ${o.saving ? 'pending' : ''}${tap}">
    <div class="open-top">
      <span class="avatar ${o.to === me ? 'me' : ''}">${animal(o.to)}</span>
      <div class="main">
        <div class="who">${escapeHtml(o.from)} → ${escapeHtml(o.to)}</div>
        ${o.reason ? `<div class="why">${escapeHtml(o.reason)}</div>` : ''}
        ${o.id && !o.saving ? reactionRow(o.id, o.reactions, me) : ''}
      </div>
      <div class="side"><div class="amt ${amtClass}">${formatAmount(o.amount)}</div>${camBadge(o)}</div>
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
  // Ältere Antworten (Cache, alter Worker) kennen keine Mitglieder: dann wie bisher alle.
  const isMember = data.isMember !== false;
  const outsiders = data.members && usersCache ? usersCache.filter((u) => !data.members.some((m) => sameName(m, u))) : [];
  // Allein in der Kategorie: niemand, an den man vergeben könnte.
  const alone = Boolean(data.members) && !recipientsOf(data.members, usersCache, me).length;
  const mine = ranking.find((r) => r.username === me);
  const groups = groupByDay(history);
  body.innerHTML = `
    <div class="hero"><span class="tile big">${escapeHtml(categoryTile(category))}</span><h1>${escapeHtml(category.label)}</h1></div>
    ${isMember ? '' : '<p class="notice">Du bist in dieser Kategorie kein Mitglied – du kannst zuschauen und reagieren.</p>'}
    ${isMember && alone ? '<p class="notice">Du bist noch allein hier – füg Leute hinzu, um Punkte zu vergeben.</p>' : ''}
    ${
      open.length
        ? `<h2>Wartet auf Bestätigung</h2><ul class="history">${open.map((o) => openItem(o, me)).join('')}</ul>`
        : ''
    }
    ${isMember ? `<div class="stats">
      <div class="card stat"><span>Deine ${escapeHtml(category.label)}e</span><b>${String(mine ? mine.points : 0).replace("-", "−")}</b></div>
      <div class="card stat"><span>Dein Platz</span><b>${mine ? `${mine.rank}.` : '–'} <small class="muted" style="font-size:.9rem">von ${ranking.length}</small></b></div>
    </div>` : ''}
    <h2>Rangliste</h2>
    <ol class="ranking">
      ${ranking
        .map(
          (r) => `<li class="${r.username === me ? 'mine' : ''}">
            <span class="rank">${r.rank}.</span>
            <span class="avatar ${r.username === me ? 'me' : ''}">${animal(r.username)}</span>
            <span class="name">${escapeHtml(r.username)}</span>
            <span class="pts">${String(r.points).replace("-", "−")}</span></li>`
        )
        .join('')}
    </ol>
    ${isMember && outsiders.length ? '<div class="actions-bottom"><button class="btn soft block" id="add-people">＋ Leute hinzufügen</button></div>' : ''}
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
    ${isMember && !alone ? `<button class="fab" id="give" ${data.members || usersCache ? '' : 'disabled'}>＋ ${escapeHtml(category.label)} vergeben</button>` : ''}`;
  const give = document.getElementById('give');
  if (give) give.addEventListener('click', () => openGiveDialog(category, data));
  const add = document.getElementById('add-people');
  if (add) add.addEventListener('click', () => openAddPeople(shown.categoryId, outsiders));
  body.querySelectorAll('[data-decide]').forEach((b) =>
    b.addEventListener('click', () => resolveOpen(b, 'decidePoint', { id: b.dataset.id, decision: b.dataset.decide }))
  );
  body.querySelectorAll('[data-withdraw]').forEach((b) =>
    b.addEventListener('click', () => resolveOpen(b, 'withdrawPoint', { id: b.dataset.id }))
  );
  body.querySelectorAll('[data-react]').forEach(bindReaction);
  body.querySelectorAll('li[data-point]').forEach((li) =>
    li.addEventListener('click', (e) => {
      if (e.target.closest('button')) return; // Bestätigen/Ablehnen/Zurückziehen, Reaktionen
      const entry = [...open, ...history].find((x) => x.id === li.dataset.point);
      if (entry) openProofSheet(entry, shown.categoryId);
    })
  );
}

// ---------- Reaktionen ----------
const LONG_PRESS_MS = 500;
const reactSeq = new Map(); // pointId -> laufende Nummer, nur der letzte Tipp bestimmt die Anzeige
const reactConfirmed = new Map(); // pointId -> letzter vom Server bestätigter Stand (für den Rücksprung)
const reactSerial = serialByKey(); // Anfragen pro Vergabe nacheinander, damit der Server den Endstand erhält

function bindReaction(btn) {
  let timer = null;
  let longPressed = false;
  const cancel = () => { clearTimeout(timer); timer = null; };
  btn.addEventListener('pointerdown', () => {
    longPressed = false;
    cancel();
    timer = setTimeout(() => { longPressed = true; showReactionNames(btn); }, LONG_PRESS_MS);
  });
  btn.addEventListener('pointerup', cancel);
  btn.addEventListener('pointerleave', cancel);
  btn.addEventListener('pointercancel', cancel);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (longPressed) { longPressed = false; return; }
    react(btn.dataset.point, btn.dataset.react);
  });
}

// Langes Drücken: wer hat so reagiert?
function showReactionNames(btn) {
  const entry = findShownEntry(btn.dataset.point);
  const s = entry && summarize(entry.reactions, currentUser()).find((x) => x.emoji === btn.dataset.react);
  setStatus(s && s.count ? `${s.emoji} ${s.names.join(', ')}` : `${btn.dataset.react} noch niemand`, 'warn');
}

function findShownEntry(pointId) {
  if (!shown) return null;
  return [...(shown.data.open || []), ...(shown.data.history || [])].find((x) => x.id === pointId) || null;
}

// Reaktionen eines Eintrags im angezeigten Stand und im gespeicherten Stand ersetzen.
function setReactions(categoryId, pointId, reactions) {
  const patch = (data) => {
    if (!data) return data;
    const fix = (list) => (list || []).map((x) => (x.id === pointId ? { ...x, reactions } : x));
    return { ...data, history: fix(data.history), open: fix(data.open) };
  };
  if (shown && shown.categoryId === categoryId) shown = { categoryId, data: patch(shown.data) };
  const key = `cat:${categoryId}`;
  const cached = readCache(store, key);
  if (cached) writeCache(store, key, patch(cached));
}

// Sofort anzeigen, dann speichern; bei Fehler zurückspringen.
// Anfragen pro Vergabe laufen nacheinander und senden jeweils den dann aktuellen Wunschstand,
// so landet auch bei schnellem Mehrfachtippen genau das Angezeigte auf dem Server.
async function react(pointId, emoji) {
  const entry = findShownEntry(pointId);
  if (!entry) return;
  const categoryId = shown.categoryId;
  const me = currentUser();
  const before = entry.reactions || [];
  const next = toggleReaction(before, me, emoji);
  if (!reactConfirmed.has(pointId)) reactConfirmed.set(pointId, before);
  const seq = (reactSeq.get(pointId) || 0) + 1;
  reactSeq.set(pointId, seq);
  setReactions(categoryId, pointId, next.reactions);
  drawCategory();
  const latest = () => reactSeq.get(pointId) === seq;
  try {
    const res = await reactSerial(pointId, () => {
      const now = shown && shown.categoryId === categoryId ? findShownEntry(pointId) : null;
      return call('react', { pointId, emoji: myEmoji(now ? now.reactions : next.reactions, me) });
    });
    reactConfirmed.set(pointId, res.reactions);
    if (!latest()) return; // ein neuerer Tipp folgt und bringt den Endstand
    reactConfirmed.delete(pointId);
    setReactions(categoryId, pointId, res.reactions);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') return;
    if (!latest()) return;
    setReactions(categoryId, pointId, reactConfirmed.get(pointId) || before);
    reactConfirmed.delete(pointId);
    setStatus(`Reaktion nicht gespeichert: ${errText(err)}`, 'warn');
  }
  if (shown && shown.categoryId === categoryId) drawCategory();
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
      if (shown) drawCategory(); // Vergeben-Button freigeben, „Leute hinzufügen“ zeigen
    },
    onError: () => {}, // Hinweis kommt schon über die Kategorie-Anfrage
  });
}

function openGiveDialog(category, data) {
  const me = currentUser();
  const others = recipientsOf(data.members, usersCache, me);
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
      <div><label>Beweisbild (optional)</label>
        <div class="thumbs" id="g-thumbs"></div>
        <button type="button" class="pick" id="g-pick">📷 Beweisbild hinzufügen</button>
        <input type="file" accept="image/*" multiple hidden id="g-file"></div>
      <p class="muted" style="margin:0 4px">${data.needsApproval === false ? 'Zählt sofort.' : 'Zählt, sobald jemand Unbeteiligtes bestätigt.'}</p>
      <p class="error" id="g-error"></p>
      <button type="submit" class="btn block" id="g-save">Vergeben</button>
    </form>`);
  const form = sheet.querySelector('form');
  const images = []; // { base64, url }
  const drawThumbs = () => {
    sheet.querySelector('#g-thumbs').innerHTML = images
      .map((img, i) => `<span class="thumb"><img src="${img.url}" alt=""><button type="button" data-rm="${i}" aria-label="Bild entfernen">✕</button></span>`)
      .join('');
    sheet.querySelectorAll('[data-rm]').forEach((b) =>
      b.addEventListener('click', () => {
        const [img] = images.splice(Number(b.dataset.rm), 1);
        URL.revokeObjectURL(img.url);
        drawThumbs();
      })
    );
    sheet.querySelector('#g-pick').hidden = images.length >= MAX_PROOFS;
  };
  pickImages(sheet.querySelector('#g-pick'), sheet.querySelector('#g-file'), () => MAX_PROOFS - images.length, sheet.querySelector('#g-error'), async (base64) => {
    images.push({ base64, url: URL.createObjectURL(base64ToBlob(base64)) });
    drawThumbs();
  }, sheet.querySelector('#g-save'));
  sheet.addEventListener('close', () => images.forEach((img) => URL.revokeObjectURL(img.url)));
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
    savePoints(category.id, entry, images.map((img) => img.base64));
  });
}

// Sofort anzeigen, im Hintergrund speichern; bei Fehler wieder entfernen und melden.
async function savePoints(categoryId, entry, images = []) {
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
  // Bilder erst nach dem Punkt hochladen: ein Fehler hier kostet nie den Punkt.
  let proofs = [];
  let uploadFailed = false;
  if (saved && images.length) ({ proofs, failed: uploadFailed } = await uploadProofs(saved.id, images));
  const warnUpload = () => { if (uploadFailed) setStatus(UPLOAD_FAILED, 'warn'); };
  const rest = (pendingByCat.get(categoryId) || []).filter((p) => p !== entry);
  if (rest.length) pendingByCat.set(categoryId, rest);
  else pendingByCat.delete(categoryId);

  if (saved && savedPointEffect(saved) === 'open') {
    // Offenen Eintrag in den gespeicherten Stand übernehmen, damit nichts flackert.
    // Sofort gezählte Punkte bringt das Neuladen in Verlauf und Rangliste.
    const key = `cat:${categoryId}`;
    const cached = readCache(store, key);
    if (cached) writeCache(store, key, { ...cached, open: [{ ...openFromPoint(saved), proofs }, ...(cached.open || [])] });
  }
  if (!shown || shown.categoryId !== categoryId) {
    showFlash(); // anderer Bildschirm: Meldung dort zeigen (oder beim nächsten Aufruf)
    warnUpload();
    return;
  }
  if (!pendingByCat.has(categoryId)) {
    renderCategory(categoryId).then(warnUpload); // gespeicherter Stand sofort, frischer Stand vom Backend danach
    return;
  }
  warnUpload();
  // weitere Vergaben laufen noch: nur neu zeichnen
  const cached = readCache(store, `cat:${categoryId}`);
  if (cached) shown.data = cached;
  drawCategory();
  showFlash();
}

// ---------- Mitglieder ----------

function peopleChips(names, selected) {
  return names
    .map((u) => `<label class="chip"><input type="checkbox" value="${escapeHtml(u)}" ${selected.has(u) ? 'checked' : ''}>${escapeHtml(u)}</label>`)
    .join('');
}

function bindPeopleChips(el, selected) {
  el.querySelectorAll('input[type=checkbox]').forEach((box) =>
    box.addEventListener('change', () => { if (box.checked) selected.add(box.value); else selected.delete(box.value); })
  );
}

function openAddPeople(categoryId, outsiders) {
  const chosen = new Set();
  const sheet = openSheet(`<form class="stack">
      <h2>Leute hinzufügen</h2>
      <p class="muted" style="margin:0 4px">Wer hinzugefügt wird, ist sofort dabei.</p>
      <div class="chips" id="add-chips">${peopleChips(outsiders, chosen)}</div>
      <p class="error" id="add-error"></p>
      <button type="submit" class="btn block">Hinzufügen</button>
    </form>`);
  bindPeopleChips(sheet.querySelector('#add-chips'), chosen);
  const form = sheet.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = sheet.querySelector('#add-error');
    if (!chosen.size) { errEl.textContent = 'Bitte mindestens eine Person auswählen.'; return; }
    try {
      await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () => call('addMembers', { categoryId, usernames: [...chosen] }));
      sheet.close();
      if (shown && shown.categoryId === categoryId) renderCategory(categoryId);
    } catch (err) {
      errEl.textContent = errText(err);
    }
  });
}

// ---------- Beweisbilder ----------

// Bilder nacheinander hochladen; beim ersten Fehler aufhören.
async function uploadProofs(pointId, images) {
  const proofs = [];
  for (let i = 0; i < images.length; i++) {
    setStatus(images.length > 1 ? `Bild ${i + 1}/${images.length} wird hochgeladen …` : 'Bild wird hochgeladen …');
    try {
      const proof = await call('addProof', { pointId, data: images[i] });
      await proofCache.put(proof.id, images[i]);
      proofs.push(proof);
    } catch {
      return { proofs, failed: true };
    }
  }
  setStatus('');
  return { proofs, failed: false };
}

function imageErrorText(err) {
  return err && err.message === 'too_large' ? errorMessage('too_large') : 'Dieses Bild kann nicht gelesen werden.';
}

// Knopf öffnet die Bildauswahl; jedes Bild wird verkleinert und an onImage übergeben.
// alsoDisable: z. B. „Vergeben“, damit nichts abgeschickt wird, während Bilder noch vorbereitet werden.
function pickImages(button, input, remaining, errorEl, onImage, alsoDisable = null) {
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const files = [...input.files].slice(0, Math.max(0, remaining()));
    input.value = '';
    errorEl.textContent = '';
    const label = button.textContent;
    button.disabled = true;
    if (alsoDisable) alsoDisable.disabled = true;
    button.textContent = 'Bild wird vorbereitet …';
    try {
      for (const file of files) {
        try {
          await onImage(await prepareImage(file));
        } catch (err) {
          errorEl.textContent = err instanceof ApiError ? errText(err) : imageErrorText(err);
          if (err instanceof ApiError) break;
        }
      }
    } finally {
      button.disabled = false;
      if (alsoDisable) alsoDisable.disabled = false;
      button.textContent = label;
    }
  });
}

async function loadProofBlob(id) {
  const cached = await proofCache.get(id);
  if (cached) return cached;
  const res = await call('getProof', { id });
  await proofCache.put(id, res.data);
  return base64ToBlob(res.data);
}

function openProofSheet(entry, categoryId) {
  const me = currentUser();
  let proofs = [...(entry.proofs || [])];
  const urls = [];
  const amtClass = entry.amount > 0 ? 'pos' : 'neg';
  const sheet = openSheet(`
    <h2>Beweisbilder</h2>
    <div class="proof-head">
      <span class="avatar ${entry.to === me ? 'me' : ''}">${animal(entry.to)}</span>
      <div class="main"><div class="who">${escapeHtml(entry.from)} → ${escapeHtml(entry.to)}</div>
        ${entry.reason ? `<div class="why">${escapeHtml(entry.reason)}</div>` : ''}</div>
      <b class="amt ${amtClass}">${formatAmount(entry.amount)}</b>
    </div>
    <div id="pv-strip"></div>
    <p class="error" id="pv-error"></p>
    <button type="button" class="pick" id="pv-add">＋ Bild hinzufügen</button>
    <input type="file" accept="image/*" multiple hidden id="pv-file">`);
  const errorEl = sheet.querySelector('#pv-error');
  sheet.addEventListener('close', () => urls.forEach((u) => URL.revokeObjectURL(u)));

  const draw = () => {
    const strip = sheet.querySelector('#pv-strip');
    sheet.querySelector('#pv-add').hidden = proofs.length >= MAX_PROOFS;
    if (!proofs.length) {
      strip.innerHTML = '<p class="empty">Noch kein Beweisbild.</p>';
      return;
    }
    strip.innerHTML = `<div class="proof-strip">${proofs
      .map(
        (p) => `<figure class="proof" data-proof="${escapeHtml(p.id)}">
          <div class="proof-img skel"></div>
          <figcaption><span>von ${escapeHtml(p.uploaded_by)} · ${escapeHtml(dayLabel(p.created_at))} ${escapeHtml(formatTime(p.created_at))}</span>
            ${sameName(p.uploaded_by, me) ? `<button type="button" class="link" data-del="${escapeHtml(p.id)}">Löschen</button>` : ''}</figcaption>
        </figure>`
      )
      .join('')}</div>`;
    strip.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('Dieses Bild löschen?')) return;
        b.disabled = true;
        try {
          await call('deleteProof', { id: b.dataset.del });
          proofs = proofs.filter((p) => p.id !== b.dataset.del);
          draw();
          changed();
        } catch (err) {
          b.disabled = false;
          errorEl.textContent = errText(err);
        }
      })
    );
    strip.querySelectorAll('[data-proof]').forEach(async (fig) => {
      const box = fig.querySelector('.proof-img');
      try {
        const url = URL.createObjectURL(await loadProofBlob(fig.dataset.proof));
        urls.push(url);
        box.classList.remove('skel');
        box.innerHTML = `<img src="${url}" alt="Beweisbild">`;
      } catch (err) {
        box.classList.remove('skel');
        box.innerHTML = `<p class="muted">${escapeHtml(
          err instanceof ApiError && err.code === 'network' ? 'Offline – Bild nicht verfügbar.' : errText(err)
        )}</p>`;
      }
    });
  };
  const changed = () => {
    if (shown && shown.categoryId === categoryId) renderCategory(categoryId);
  };

  pickImages(sheet.querySelector('#pv-add'), sheet.querySelector('#pv-file'), () => MAX_PROOFS - proofs.length, errorEl, async (base64) => {
    const proof = await call('addProof', { pointId: entry.id, data: base64 });
    await proofCache.put(proof.id, base64);
    proofs.push(proof);
    draw();
    changed();
  });
  draw();
}

// ---------- Router ----------

function route() {
  setStatus('');
  setTimeout(checkNews, 0); // nach Start, Login und Seitenwechsel (gedrosselt)
  const invite = inviteFromHash(location.hash);
  if (invite) return renderInvite(invite);
  if (!isLoggedIn()) {
    renderId++;
    return renderLogin();
  }
  topbar.hidden = false;
  const meEl = document.getElementById('me');
  meEl.textContent = currentUser();
  meEl.dataset.initial = animal(currentUser());
  document.getElementById('admin-link').hidden = !isAdmin();
  if (location.hash === '#/admin') {
    renderId++; // späte Antworten von Start- oder Kategorie-Ansicht verwerfen
    return renderAdmin({ view, openSheet, busy, errText, loadProofBlob, clearCaches: () => clearCache(store), isAdmin: isAdmin() });
  }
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
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkNews();
});
if (isLoggedIn()) refreshAdmin().then(() => {
  document.getElementById('admin-link').hidden = !isAdmin();
  if (location.hash === '#/admin' && isLoggedIn()) route();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
