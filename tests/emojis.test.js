const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanEmoji } = require('../backend/logic.js');

const load = () => import('../app/emojis.js');

test('every grid emoji passes the backend check', async () => {
  const { EMOJI_GROUPS } = await load();
  for (const g of EMOJI_GROUPS) for (const e of g.emojis) assert.equal(cleanEmoji(e), e, `${g.label}: ${e}`);
});

test('groups have 90–110 emojis without duplicates', async () => {
  const { EMOJI_GROUPS } = await load();
  assert.deepEqual(EMOJI_GROUPS.map((g) => g.label), ['Essen & Trinken', 'Sport & Spiel', 'Alltag & Dinge', 'Gesichter', 'Symbole']);
  const all = EMOJI_GROUPS.flatMap((g) => g.emojis);
  assert.ok(all.length >= 90 && all.length <= 110, `${all.length}`);
  assert.equal(new Set(all).size, all.length);
});
