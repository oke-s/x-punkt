// Admin-Seite: Personen, Kategorien und Punkte verwalten. Wird von app.js über #/admin geöffnet.
import { call } from './api.js';
import { escapeHtml, errorMessage, formatAmount, formatTime, dayLabel, categoryTile, initial } from './format.js';
import { emojiPickerHtml, bindEmojiPicker } from './emojis.js';
import { inviteLink, shareText } from './invite.js';

const STATUS_LABEL = { offen: 'offen', 'bestätigt': 'bestätigt', abgelehnt: 'abgelehnt' };

// ctx: { view, openSheet, busy, errText, loadProofBlob, clearCaches, isAdmin } aus app.js
export async function renderAdmin(ctx) {
  const { view, openSheet, busy, errText, loadProofBlob, clearCaches } = ctx;
  if (!ctx.isAdmin) {
    view.innerHTML = `<a class="back" href="#/">‹ Zurück</a><h1>Verwaltung</h1><p class="error">${escapeHtml(errorMessage('not_allowed'))}</p>`;
    return;
  }
  const root = document.createElement('div');
  view.replaceChildren(root);
  const alive = () => root.isConnected;

  // Nach jeder Änderung: Lese-Caches verwerfen, damit Startseite und Kategorien neu laden.
  const act = async (button, fn) => {
    try {
      await busy(button, 'Einen Moment …', fn);
      clearCaches();
      return true;
    } catch (err) {
      showError(errText(err));
      return false;
    }
  };
  const showError = (text) => {
    const el = root.querySelector('#adm-error');
    if (el) el.textContent = text;
  };

  // ---------- Übersicht: Personen und Kategorien ----------

  async function overview() {
    root.innerHTML = `<a class="back" href="#/">‹ Zurück</a>
      <h1>Verwaltung</h1>
      <p class="error" id="adm-error"></p>
      <div id="adm-body"><p class="loading">Lade …</p></div>`;
    let data;
    try {
      data = await call('adminOverview');
    } catch (err) {
      if (alive()) root.querySelector('#adm-body').innerHTML = `<p class="error">${escapeHtml(errText(err))}</p>`;
      return;
    }
    if (!alive()) return;
    drawOverview(data);
  }

  function drawOverview({ users, categories }) {
    root.querySelector('#adm-body').innerHTML = `
      <h2>Personen</h2>
      <ul class="list">${users.map((u) => `<li class="item adm-item">
        <span class="adm-top"><span class="main">${escapeHtml(u.username)}${u.admin ? ' <span class="muted">(Admin)</span>' : ''}${u.invited ? '<small>eingeladen</small>' : u.loggedIn ? '<small>angemeldet</small>' : ''}</span></span>
        <span class="adm-actions">
          <button type="button" class="link" data-link="${escapeHtml(u.username)}">Link zum Passwort setzen</button>
          <button type="button" class="link" data-out="${escapeHtml(u.username)}">Überall abmelden</button>
        </span></li>`).join('')}</ul>
      <div class="actions-bottom"><button class="btn soft block" id="adm-new-user">＋ Person einladen</button></div>
      <h2>Kategorien</h2>
      ${categories.length ? `<ul class="list">${categories.map((c) => `<li class="item adm-item">
        <span class="adm-top"><span class="tile">${escapeHtml(categoryTile(c))}</span>
          <span class="main">${escapeHtml(c.name)}<small>${c.points} ${c.points === 1 ? 'Punkt' : 'Punkte'}</small></span></span>
        <span class="adm-actions">
          <button type="button" class="link" data-points="${escapeHtml(c.id)}">Punkte</button>
          <button type="button" class="link" data-members="${escapeHtml(c.id)}">Mitglieder (${(c.members || []).length})</button>
          <button type="button" class="link" data-rename="${escapeHtml(c.id)}">Umbenennen</button>
          <button type="button" class="link" data-emoji="${escapeHtml(c.id)}">Emoji</button>
          <button type="button" class="link danger" data-delcat="${escapeHtml(c.id)}">Löschen</button>
        </span></li>`).join('')}</ul>` : '<p class="empty">Keine Kategorien.</p>'}`;
    const find = (id) => categories.find((c) => c.id === id);
    const body = root.querySelector('#adm-body');
    body.querySelector('#adm-new-user').addEventListener('click', () => inviteSheet(categories));
    body.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => linkSheet(b.dataset.link)));
    body.querySelectorAll('[data-out]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm(`${b.dataset.out} überall abmelden?`)) return;
        if (await act(b, () => call('adminLogout', { username: b.dataset.out }))) overview();
      })
    );
    body.querySelectorAll('[data-points]').forEach((b) => b.addEventListener('click', () => pointsView(find(b.dataset.points))));
    body.querySelectorAll('[data-members]').forEach((b) => b.addEventListener('click', () => membersSheet(find(b.dataset.members), users)));
    body.querySelectorAll('[data-rename]').forEach((b) => b.addEventListener('click', () => renameSheet(find(b.dataset.rename))));
    body.querySelectorAll('[data-emoji]').forEach((b) => b.addEventListener('click', () => emojiSheet(find(b.dataset.emoji))));
    body.querySelectorAll('[data-delcat]').forEach((b) =>
      b.addEventListener('click', async () => {
        const c = find(b.dataset.delcat);
        if (!confirm(`Kategorie „${c.name}“ mit ${c.points} ${c.points === 1 ? 'Punkt' : 'Punkten'} endgültig löschen?`)) return;
        if (await act(b, () => call('adminDeleteCategory', { id: c.id }))) overview();
      })
    );
  }

  // ---------- Sheets: Personen ----------

  // Person nur mit Namen anlegen, optional direkt in Kategorien; danach den Link zeigen.
  function inviteSheet(categories) {
    const sheet = openSheet(`<form id="u-form" class="stack">
      <h2>Person einladen</h2>
      <div><label for="nu">Name</label><input id="nu" name="username" maxlength="30" autocomplete="off" autocapitalize="none" required></div>
      <h3 class="emoji-title">In welche Kategorien?</h3>
      <div class="chips">${categories.length
        ? categories.map((c) => `<label class="chip"><input type="checkbox" value="${escapeHtml(c.id)}">${escapeHtml(categoryTile(c))} ${escapeHtml(c.name)}</label>`).join('')
        : '<span class="muted">Noch keine Kategorien.</span>'}</div>
      <p class="error" id="u-error"></p>
      <button class="btn block" type="submit">Einladen</button></form>`);
    const form = sheet.querySelector('form');
    sheet.addEventListener('close', () => {
      if (!sheet.dataset.changed) return;
      clearCaches();
      if (alive()) overview();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      sheet.querySelector('#u-error').textContent = '';
      const categoryIds = [...form.querySelectorAll('.chips input:checked')].map((b) => b.value);
      try {
        const data = await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () =>
          call('adminInviteUser', { username: form.username.value, categoryIds })
        );
        sheet.dataset.changed = '1';
        showLink(sheet, data);
      } catch (err) {
        sheet.querySelector('#u-error').textContent = errText(err);
      }
    });
  }

  // Neuer Link zum (Neu-)Setzen des Passworts; ältere Links der Person werden ungültig.
  async function linkSheet(username) {
    const sheet = openSheet(`<div class="stack" id="l-body"><h2>Link für ${escapeHtml(username)}</h2><p class="loading">Lade …</p></div>`);
    try {
      const data = await call('adminCreateLink', { username });
      if (sheet.open) showLink(sheet, data);
    } catch (err) {
      const body = sheet.querySelector('#l-body');
      if (body) body.innerHTML = `<h2>Link für ${escapeHtml(username)}</h2><p class="error">${escapeHtml(errText(err))}</p>`;
    }
  }

  function showLink(sheet, { username, invite }) {
    const link = inviteLink(location.href, invite);
    const html = `<div class="stack" id="l-body">
      <h2>Link für ${escapeHtml(username)}</h2>
      <input id="l-url" type="text" readonly value="${escapeHtml(link)}">
      <p class="muted" style="margin:0 4px">Gilt 7 Tage, einmal.</p>
      <button type="button" class="btn block" id="l-copy">Kopieren</button>
      ${navigator.share ? '<button type="button" class="btn soft block" id="l-share">Teilen</button>' : ''}</div>`;
    const old = sheet.querySelector('#l-body, form');
    old.insertAdjacentHTML('afterend', html);
    old.remove();
    sheet.querySelector('#l-url').addEventListener('focus', (e) => e.target.select());
    sheet.querySelector('#l-copy').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      try {
        await navigator.clipboard.writeText(link);
        b.textContent = 'Kopiert';
      } catch {
        sheet.querySelector('#l-url').select();
        b.textContent = 'Bitte manuell kopieren';
      }
    });
    const share = sheet.querySelector('#l-share');
    if (share) share.addEventListener('click', () => navigator.share({ text: shareText(username, link) }).catch(() => {}));
  }

  // ---------- Sheets: Kategorien ----------

  // Mitglieder entfernen (Punkte bleiben im Verlauf) und weitere hinzufügen.
  function membersSheet(cat, users) {
    let members = cat.members || [];
    let changed = false;
    const sheet = openSheet(`<div class="stack">
      <h2>Mitglieder: ${escapeHtml(cat.name)}</h2>
      <ul class="list" id="m-list"></ul>
      <h3 class="emoji-title">Hinzufügen</h3>
      <div class="chips" id="m-add"></div>
      <p class="error" id="m-error"></p>
      <button type="button" class="btn block" id="m-save">Hinzufügen</button></div>`);
    const chosen = new Set();
    const errEl = sheet.querySelector('#m-error');
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const update = (res) => { members = res.members; changed = true; chosen.clear(); draw(); };
    const draw = () => {
      sheet.querySelector('#m-list').innerHTML = members.length
        ? members.map((u) => `<li class="item adm-item"><span class="adm-top"><span class="main">${escapeHtml(u)}</span></span>
            <span class="adm-actions"><button type="button" class="link danger" data-rm="${escapeHtml(u)}">Entfernen</button></span></li>`).join('')
        : '<li class="empty">Keine Mitglieder.</li>';
      const others = users.map((u) => u.username).filter((u) => !members.some((m) => same(m, u)));
      sheet.querySelector('#m-add').innerHTML = others.length
        ? others.map((u) => `<label class="chip"><input type="checkbox" value="${escapeHtml(u)}">${escapeHtml(u)}</label>`).join('')
        : '<span class="muted">Alle sind schon dabei.</span>';
      sheet.querySelector('#m-save').hidden = !others.length;
      sheet.querySelectorAll('#m-add input').forEach((box) =>
        box.addEventListener('change', () => { if (box.checked) chosen.add(box.value); else chosen.delete(box.value); })
      );
      sheet.querySelectorAll('[data-rm]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!confirm(`${b.dataset.rm} aus „${cat.name}“ entfernen? Seine Punkte bleiben im Verlauf.`)) return;
          errEl.textContent = '';
          try {
            update(await busy(b, '…', () => call('adminRemoveMember', { categoryId: cat.id, username: b.dataset.rm })));
          } catch (err) {
            errEl.textContent = errText(err);
          }
        })
      );
    };
    sheet.querySelector('#m-save').addEventListener('click', async (e) => {
      errEl.textContent = '';
      if (!chosen.size) { errEl.textContent = 'Bitte mindestens eine Person auswählen.'; return; }
      try {
        update(await busy(e.currentTarget, 'Einen Moment …', () => call('adminAddMembers', { categoryId: cat.id, usernames: [...chosen] })));
      } catch (err) {
        errEl.textContent = errText(err);
      }
    });
    sheet.addEventListener('close', () => {
      if (!changed) return;
      clearCaches();
      if (alive()) overview();
    });
    draw();
  }

  function renameSheet(cat) {
    const sheet = openSheet(`<form id="r-form" class="stack">
      <h2>Umbenennen</h2>
      <div><label for="rn">Name der Kategorie</label><input id="rn" name="name" maxlength="40" value="${escapeHtml(cat.name)}" required></div>
      <p class="error" id="r-error"></p>
      <button class="btn block" type="submit">Speichern</button></form>`);
    const form = sheet.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      sheet.querySelector('#r-error').textContent = '';
      try {
        await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () =>
          call('adminRenameCategory', { id: cat.id, name: form.name.value })
        );
        clearCaches();
        sheet.close();
        if (alive()) overview();
      } catch (err) {
        sheet.querySelector('#r-error').textContent = errText(err);
      }
    });
  }

  function emojiSheet(cat) {
    const sheet = openSheet(`<form id="e-form">
      <h2>Emoji ändern</h2>
      <div class="row-input" style="display:flex;gap:10px;align-items:center;margin-bottom:14px">
        <span class="tile" id="e-tile"></span><span class="main" style="font-weight:700">${escapeHtml(cat.name)}</span>
      </div>
      ${emojiPickerHtml()}
      <button type="button" class="pick" id="e-none">Kein Emoji</button>
      <p class="error" id="e-error"></p>
      <button class="btn block" type="submit">Speichern</button></form>`);
    const form = sheet.querySelector('form');
    let emoji = cat.emoji || '';
    const tile = sheet.querySelector('#e-tile');
    const pick = bindEmojiPicker(sheet, form, (e) => { emoji = e; tile.textContent = categoryTile({ name: cat.name, emoji }); }, emoji);
    tile.textContent = categoryTile({ name: cat.name, emoji });
    sheet.querySelector('#e-none').addEventListener('click', () => { form.ownEmoji.value = ''; pick(''); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      sheet.querySelector('#e-error').textContent = '';
      try {
        await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () => call('adminSetEmoji', { id: cat.id, emoji }));
        clearCaches();
        sheet.close();
        if (alive()) overview();
      } catch (err) {
        sheet.querySelector('#e-error').textContent = errText(err);
      }
    });
  }

  // ---------- Punkte einer Kategorie ----------

  async function pointsView(cat) {
    root.innerHTML = `<button type="button" class="back link" id="adm-back">‹ Zurück</button>
      <h1>${escapeHtml(categoryTile(cat))} ${escapeHtml(cat.name)}</h1>
      <p class="error" id="adm-error"></p>
      <div id="adm-body"><p class="loading">Lade …</p></div>`;
    root.querySelector('#adm-back').addEventListener('click', overview);
    let points;
    try {
      points = await call('adminListPoints', { categoryId: cat.id });
    } catch (err) {
      if (alive()) root.querySelector('#adm-body').innerHTML = `<p class="error">${escapeHtml(errText(err))}</p>`;
      return;
    }
    if (!alive()) return;
    const reload = () => pointsView(cat);
    const body = root.querySelector('#adm-body');
    body.innerHTML = points.length
      ? `<ul class="list">${points.map((p) => `<li class="item adm-item">
          <span class="adm-top">
            <span class="main">${escapeHtml(p.from)} → ${escapeHtml(p.to)}
              <small>${escapeHtml(dayLabel(p.created_at))} ${escapeHtml(formatTime(p.created_at))} · ${escapeHtml(STATUS_LABEL[p.status] || p.status)}${p.decided_by ? ` (${escapeHtml(p.decided_by)})` : ''}${p.reason ? ` · ${escapeHtml(p.reason)}` : ''}</small></span>
            <b class="amt ${p.amount > 0 ? 'pos' : 'neg'}">${escapeHtml(formatAmount(p.amount))}</b>
          </span>
          <span class="adm-actions">
            <button type="button" class="link" data-amount="${escapeHtml(p.id)}">Betrag</button>
            <button type="button" class="link" data-status="${escapeHtml(p.id)}">Status</button>
            ${p.proofs.length ? `<button type="button" class="link" data-proofs="${escapeHtml(p.id)}">Bilder (${p.proofs.length})</button>` : ''}
            <button type="button" class="link danger" data-delpoint="${escapeHtml(p.id)}">Löschen</button>
          </span></li>`).join('')}</ul>`
      : '<p class="empty">Noch keine Punkte.</p>';
    const find = (id) => points.find((p) => p.id === id);
    body.querySelectorAll('[data-amount]').forEach((b) => b.addEventListener('click', () => amountSheet(find(b.dataset.amount), reload)));
    body.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => statusSheet(find(b.dataset.status), reload)));
    body.querySelectorAll('[data-proofs]').forEach((b) => b.addEventListener('click', () => proofsSheet(find(b.dataset.proofs), reload)));
    body.querySelectorAll('[data-delpoint]').forEach((b) =>
      b.addEventListener('click', async () => {
        const p = find(b.dataset.delpoint);
        if (!confirm(`Punkt ${p.from} → ${p.to} (${formatAmount(p.amount)}) endgültig löschen?`)) return;
        if (await act(b, () => call('adminDeletePoint', { id: p.id }))) reload();
      })
    );
  }

  function amountSheet(p, reload) {
    const sheet = openSheet(`<form id="a-form" class="stack">
      <h2>Betrag ändern</h2>
      <div><label for="am">Betrag (ganze Zahl, ohne 0)</label><input id="am" name="amount" type="number" step="1" value="${escapeHtml(p.amount)}" required></div>
      <p class="error" id="a-error"></p>
      <button class="btn block" type="submit">Speichern</button></form>`);
    const form = sheet.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      sheet.querySelector('#a-error').textContent = '';
      try {
        await busy(form.querySelector('[type=submit]'), 'Einen Moment …', () =>
          call('adminUpdatePoint', { id: p.id, amount: Number(form.amount.value) })
        );
        clearCaches();
        sheet.close();
        if (alive()) reload();
      } catch (err) {
        sheet.querySelector('#a-error').textContent = errText(err);
      }
    });
  }

  function statusSheet(p, reload) {
    const sheet = openSheet(`<h2>Status setzen</h2>
      <p class="muted">${escapeHtml(p.from)} → ${escapeHtml(p.to)}: ${escapeHtml(formatAmount(p.amount))}</p>
      <div class="chips">${Object.keys(STATUS_LABEL).map((s) => `<button type="button" class="chip" data-set="${escapeHtml(s)}" aria-pressed="${s === p.status}">${escapeHtml(STATUS_LABEL[s])}</button>`).join('')}</div>
      <p class="error" id="s-error"></p>`);
    sheet.querySelectorAll('[data-set]').forEach((b) =>
      b.addEventListener('click', async () => {
        sheet.querySelector('#s-error').textContent = '';
        try {
          await call('adminUpdatePoint', { id: p.id, status: b.dataset.set });
          clearCaches();
          sheet.close();
          if (alive()) reload();
        } catch (err) {
          sheet.querySelector('#s-error').textContent = errText(err);
        }
      })
    );
  }

  function proofsSheet(p, reload) {
    let proofs = [...p.proofs];
    const urls = [];
    const sheet = openSheet(`<h2>Beweisbilder</h2><div id="pv-strip"></div><p class="error" id="pv-error"></p>`);
    sheet.addEventListener('close', () => urls.forEach((u) => URL.revokeObjectURL(u)));
    const errorEl = sheet.querySelector('#pv-error');
    const draw = () => {
      const strip = sheet.querySelector('#pv-strip');
      if (!proofs.length) {
        strip.innerHTML = '<p class="empty">Keine Beweisbilder.</p>';
        return;
      }
      strip.innerHTML = `<div class="proof-strip">${proofs.map((b) => `<figure class="proof" data-proof="${escapeHtml(b.id)}">
          <div class="proof-img skel"></div>
          <figcaption><span>von ${escapeHtml(b.uploaded_by)} · ${escapeHtml(dayLabel(b.created_at))} ${escapeHtml(formatTime(b.created_at))}</span>
            <button type="button" class="link danger" data-del="${escapeHtml(b.id)}">Löschen</button></figcaption></figure>`).join('')}</div>`;
      strip.querySelectorAll('[data-del]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          if (!confirm('Dieses Bild löschen?')) return;
          btn.disabled = true;
          try {
            await call('adminDeleteProof', { id: btn.dataset.del });
            clearCaches();
            proofs = proofs.filter((b) => b.id !== btn.dataset.del);
            draw();
            if (alive()) reload();
          } catch (err) {
            btn.disabled = false;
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
          box.innerHTML = `<p class="muted">${escapeHtml(errText(err))}</p>`;
        }
      });
    };
    draw();
  }

  await overview();
}
