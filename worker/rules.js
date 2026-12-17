// Reine Regeln (ursprünglich aus dem Apps-Script-Backend übernommen).

function normName(s) {
  return String(s == null ? '' : s).trim().toLowerCase();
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


const MAX_PROOFS = 5;
const MAX_PROOF_CHARS = 700000;
const JPEG_BASE64 = /^\/9j\/[A-Za-z0-9+/]*={0,2}$/;


function newestFirst(points) {
  return points
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.created_at < b.p.created_at ? 1 : a.p.created_at > b.p.created_at ? -1 : b.i - a.i))
    .map(({ p }) => p);
}


// Erlaubte Reaktionen an Vergaben, in Anzeigereihenfolge.
const REACTIONS = ['😂', '🔥', '👎'];

const MAX_USERNAME = 30;
const MAX_PASSWORD = 100;

// Passwort oder null, wenn leer bzw. zu lang.
function cleanPassword(raw) {
  const p = String(raw == null ? '' : raw);
  return p && p.length <= MAX_PASSWORD ? p : null;
}

function nameKey(s) {
  return String(s == null ? '' : s).trim().toLowerCase();
}

export {
  normName, nameKey, cleanCategoryName, labelOf, cleanEmoji, parseAmount, computeRanking, newestFirst,
  isCounted, isInvolved,
  MAX_CATEGORY_NAME, MAX_AMOUNT, MAX_REASON, MAX_PROOFS, MAX_PROOF_CHARS, JPEG_BASE64,
  OPEN, APPROVED, MAX_EMOJI, REACTIONS, MAX_USERNAME, MAX_PASSWORD, cleanPassword,
};
