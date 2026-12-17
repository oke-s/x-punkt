const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/format.js');

test('escapeHtml escapes & < > " \'', async () => {
  const { escapeHtml } = await load();
  assert.equal(escapeHtml(`a&b<c>d"e'f`), 'a&amp;b&lt;c&gt;d&quot;e&#39;f');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(5), '5');
});

test('formatAmount', async () => {
  const { formatAmount } = await load();
  assert.equal(formatAmount(3), '+3');
  assert.equal(formatAmount(-2), '−2');
});

test('formatHistoryLine escapes user content', async () => {
  const { formatHistoryLine } = await load();
  const html = formatHistoryLine({ from: '<img src=x onerror=alert(1)>', to: 'Ben', amount: 3, reason: '<b>' }, 'Bier-Punkt');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('– <b>'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('&lt;b&gt;'));
});

test('formatHistoryLine layout', async () => {
  const { formatHistoryLine } = await load();
  assert.equal(formatHistoryLine({ from: 'Anna', to: 'Ben', amount: 3, reason: '' }, 'Bier-Punkt'), 'Anna → Ben: <b>+3 Bier-Punkt</b>');
  assert.equal(
    formatHistoryLine({ from: 'Anna', to: 'Ben', amount: -1, reason: 'Runde' }, 'Bier-Punkt'),
    'Anna → Ben: <b>−1 Bier-Punkt</b> – Runde'
  );
});

test('formatRelativeDate', async () => {
  const { formatRelativeDate } = await load();
  const now = '2026-12-15T12:00:00.000Z';
  assert.equal(formatRelativeDate('2026-12-15T11:59:30.000Z', now), 'gerade eben');
  assert.equal(formatRelativeDate('2026-12-15T11:55:00.000Z', now), 'vor 5 Min.');
  assert.equal(formatRelativeDate('2026-12-15T09:00:00.000Z', now), 'vor 3 Std.');
  assert.equal(formatRelativeDate('2026-12-14T09:00:00.000Z', now), 'gestern');
  assert.equal(formatRelativeDate('2026-12-01T09:00:00.000Z', now), '01.12.2026');
});

test('errorMessage covers all codes', async () => {
  const { errorMessage } = await load();
  for (const code of ['bad_login', 'unauthorized', 'invalid_input', 'duplicate', 'not_found', 'unknown_action', 'server_error', 'network']) {
    const msg = errorMessage(code);
    assert.ok(msg && msg !== code, code);
  }
  assert.ok(errorMessage('irgendwas'));
});

// Lokale Zeit bauen, damit die Tests in jeder Zeitzone gelten.
const local = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

test('dayLabel: Heute, Gestern, sonst TT.MM.JJJJ (Kalendertage, lokal)', async () => {
  const { dayLabel } = await load();
  const now = local(2026, 12, 15, 0, 30);
  assert.equal(dayLabel(local(2026, 12, 15, 0, 5), now), 'Heute');
  assert.equal(dayLabel(local(2026, 12, 14, 23, 50), now), 'Gestern');
  assert.equal(dayLabel(local(2026, 12, 13, 9), now), '13.12.2026');
});

test('formatTime gives local HH:MM', async () => {
  const { formatTime } = await load();
  assert.equal(formatTime(local(2026, 12, 15, 9, 5)), '09:05');
});

test('groupByDay keeps order and starts a new group when the day changes', async () => {
  const { groupByDay } = await load();
  const now = local(2026, 12, 15, 18);
  const a = { created_at: local(2026, 12, 15, 17) };
  const b = { created_at: local(2026, 12, 15, 8) };
  const c = { created_at: local(2026, 12, 10, 8) };
  assert.deepEqual(groupByDay([a, b, c], now), [
    { label: 'Heute', items: [a, b] },
    { label: '10.12.2026', items: [c] },
  ]);
  assert.deepEqual(groupByDay([], now), []);
});

test('animal: stable animal emoji per username, case-insensitive', async () => {
  const { animal, ANIMALS } = await load();
  assert.ok(ANIMALS.length >= 20);
  assert.ok(ANIMALS.includes(animal('Anna')));
  assert.equal(animal('Anna'), animal('Anna'));
  assert.equal(animal(' anna '), animal('Anna'));
  const names = ['Anna', 'Ben', 'Carla', 'David', 'Eva', 'Finn', 'Greta', 'Hans', 'Ida', 'Jonas'];
  assert.ok(new Set(names.map(animal)).size >= 6);
  assert.ok(ANIMALS.includes(animal('')));
});

test('initial: first letter uppercased, escaped-safe input, fallback ?', async () => {
  const { initial } = await load();
  assert.equal(initial(' anna'), 'A');
  assert.equal(initial('ölf'), 'Ö');
  assert.equal(initial(''), '?');
  assert.equal(initial('😀 Spaß'), '😀');
});

test('errorMessage knows the approval error codes', async () => {
  const { errorMessage } = await load();
  assert.equal(errorMessage('self_points'), 'Du kannst dir nicht selbst Punkte geben.');
  assert.equal(errorMessage('not_allowed'), 'Das darfst du hier nicht.');
  assert.equal(errorMessage('already_decided'), 'Darüber wurde schon entschieden.');
});

test('errorMessage knows the proof error codes', async () => {
  const { errorMessage } = await load();
  assert.equal(errorMessage('too_large'), 'Das Bild ist zu groß.');
  assert.equal(errorMessage('too_many_proofs'), 'Mehr als 5 Bilder pro Punkt gehen nicht.');
});

test('categoryTile uses emoji, falls back to initial', async () => {
  const { categoryTile } = await load();
  assert.equal(categoryTile({ name: 'bier', emoji: '' }), 'B');
  assert.equal(categoryTile({ name: 'bier' }), 'B');
  assert.equal(categoryTile({ name: 'bier', emoji: '🍺' }), '🍺');
});

test('lastEmoji takes the last grapheme', async () => {
  const { lastEmoji } = await load();
  assert.equal(lastEmoji('🍺🍕'), '🍕');
  assert.equal(lastEmoji('👨🏽‍🍳'), '👨🏽‍🍳');
  assert.equal(lastEmoji(' 🏳️‍🌈 '), '🏳️‍🌈');
  assert.equal(lastEmoji(''), '');
});

test('lastEmoji ignores letters and digits typed with the normal keyboard', async () => {
  const { lastEmoji } = await load();
  assert.equal(lastEmoji('abc'), '');
  assert.equal(lastEmoji('7'), '');
  assert.equal(lastEmoji('🍺 ok'), '');
  assert.equal(lastEmoji('ok 🇩🇪'), '🇩🇪');
  assert.equal(lastEmoji('1️⃣'), '1️⃣');
});

test('errorMessage knows invalid_emoji', async () => {
  const { errorMessage } = await load();
  assert.equal(errorMessage('invalid_emoji'), 'Bitte genau ein Emoji wählen – Tiere sind schon für Personen vergeben.');
});

test('errorMessage knows maintenance', async () => {
  const { errorMessage } = await load();
  assert.equal(errorMessage('maintenance'), 'Gerade wird umgezogen – bitte in ein paar Minuten nochmal.');
});

test('errorMessage explains not_member', async () => {
  const { errorMessage } = await load();
  assert.equal(errorMessage('not_member'), 'Du bist (oder die Person ist) kein Mitglied dieser Kategorie.');
});

test('errorMessage explains invite errors', async () => {
  const { errorMessage } = await load();
  assert.equal(errorMessage('invite_invalid'), 'Dieser Link gilt nicht mehr. Frag nach einem neuen.');
  assert.equal(errorMessage('duplicate_name'), 'Diesen Namen gibt es schon.');
});
