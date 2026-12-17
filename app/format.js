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

function pad(n) {
  return String(n).padStart(2, '0');
}

function dayKey(d) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function dayLabel(iso, nowIso = new Date().toISOString()) {
  const d = new Date(iso);
  const now = new Date(nowIso);
  if (dayKey(d) === dayKey(now)) return 'Heute';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return 'Gestern';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function formatTime(iso) {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function groupByDay(entries, nowIso = new Date().toISOString()) {
  const groups = [];
  for (const e of entries) {
    const label = dayLabel(e.created_at, nowIso);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(e);
    else groups.push({ label, items: [e] });
  }
  return groups;
}

export const ANIMALS = [
  '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
  '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦆', '🦉',
  '🐴', '🦄', '🐝', '🐢', '🐙', '🦀', '🐬', '🐳', '🦒', '🦔',
];

// Zufällig wirkend, aber pro Nutzername immer dasselbe Tier (auf jedem Gerät).
export function animal(name) {
  const key = String(name == null ? '' : name).trim().toLowerCase();
  let h = 2166136261;
  for (const ch of key) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return ANIMALS[h % ANIMALS.length];
}

export function initial(name) {
  const first = [...String(name == null ? '' : name).trim()][0];
  return first ? first.toLocaleUpperCase('de') : '?';
}

// Kachel einer Kategorie: ihr Emoji, sonst der erste Buchstabe.
export function categoryTile(c) {
  return (c && c.emoji) || initial(c && c.name);
}

// Letztes Zeichen (Graphem) eines Textes, wenn es ein Emoji ist – sonst ''.
// So werden mit der normalen Tastatur getippte Buchstaben nicht als „Emoji“ gewählt.
const EMOJI_LIKE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;
export function lastEmoji(text) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return '';
  const last = typeof Intl !== 'undefined' && Intl.Segmenter
    ? [...new Intl.Segmenter('de', { granularity: 'grapheme' }).segment(t)].pop().segment
    : [...t].pop();
  return EMOJI_LIKE.test(last) ? last : '';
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
  self_points: 'Du kannst dir nicht selbst Punkte geben.',
  not_allowed: 'Das darfst du hier nicht.',
  not_member: 'Du bist (oder die Person ist) kein Mitglied dieser Kategorie.',
  already_decided: 'Darüber wurde schon entschieden.',
  too_large: 'Das Bild ist zu groß.',
  too_many_proofs: 'Mehr als 5 Bilder pro Punkt gehen nicht.',
  maintenance: 'Gerade wird umgezogen – bitte in ein paar Minuten nochmal.',
  invite_invalid: 'Dieser Link gilt nicht mehr. Frag nach einem neuen.',
  duplicate_name: 'Diesen Namen gibt es schon.',
  invalid_emoji: 'Bitte genau ein Emoji wählen – Tiere sind schon für Personen vergeben.',
};

export function errorMessage(code) {
  return MESSAGES[code] || 'Unbekannter Fehler.';
}
