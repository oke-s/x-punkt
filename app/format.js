// Reine Anzeige-Helfer (im Browser und in Node-Tests nutzbar).

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

export function formatAmount(n) {
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

export function formatHistoryLine(entry, label) {
  let html = `${escapeHtml(entry.from)} → ${escapeHtml(entry.to)}: <b>${formatAmount(entry.amount)} ${escapeHtml(label)}</b>`;
  if (entry.reason) html += ` – ${escapeHtml(entry.reason)}`;
  return html;
}

export function formatRelativeDate(iso, nowIso = new Date().toISOString()) {
  const then = new Date(iso);
  const diffMin = Math.floor((new Date(nowIso) - then) / 60000);
  if (diffMin < 1) return 'gerade eben';
  if (diffMin < 60) return `vor ${diffMin} Min.`;
  if (diffMin < 24 * 60) return `vor ${Math.floor(diffMin / 60)} Std.`;
  if (diffMin < 48 * 60) return 'gestern';
  const dd = String(then.getDate()).padStart(2, '0');
  const mm = String(then.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${then.getFullYear()}`;
}

const MESSAGES = {
  bad_login: 'Nutzername oder Passwort falsch.',
  unauthorized: 'Bitte erneut einloggen.',
  invalid_input: 'Ungültige Eingabe.',
  duplicate: 'Diese Kategorie gibt es schon.',
  not_found: 'Nicht gefunden – vielleicht wurde sie gelöscht.',
  unknown_action: 'Das Backend kennt diese Aktion nicht (veraltete Version?).',
  server_error: 'Serverfehler – bitte später nochmal versuchen.',
  network: 'Keine Verbindung zum Server.',
};

export function errorMessage(code) {
  return MESSAGES[code] || 'Unbekannter Fehler.';
}
