const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/shareimage.js');
const p = (amount, from = 'Ben') => ({ amount, from, reason: '', category: { name: 'Bier', emoji: '🍺' } });

test('cardLines: title, sum and lines', async () => {
  const { cardLines } = await load();
  assert.deepEqual(cardLines({ points: [p(2), p(1, 'Anna')], more: 0 }), {
    title: '🎉 Glückwunsch!', sum: '+3 Punkte', lines: ['+2 von Ben · 🍺 Bier', '+1 von Anna · 🍺 Bier'], footer: 'X-Punkt',
  });
});

test('cardLines: overflow counts hidden lines and more', async () => {
  const { cardLines } = await load();
  const card = cardLines({ points: Array.from({ length: 8 }, () => p(1)), more: 3 });
  assert.equal(card.lines.length, 7);
  assert.equal(card.lines[6], 'und 5 weitere');
});

test('cardLines: singular minus', async () => {
  const { cardLines } = await load();
  const card = cardLines({ points: [p(-1)], more: 0 });
  assert.equal(card.title, '😬 Autsch!');
  assert.equal(card.sum, '−1 Punkt');
});

test('shareMode: share only when files can be shared', async () => {
  const { shareMode } = await load();
  assert.equal(shareMode({}), 'download');
  assert.equal(shareMode({ canShare: () => true }), 'share');
  assert.equal(shareMode({ canShare: () => false }), 'download');
});

test('cardLines: greets the recipient by name', async () => {
  const { cardLines } = await load();
  assert.equal(cardLines({ points: [p(2)], more: 0 }, 'Ben').title, '🎉 Glückwunsch, Ben!');
  assert.equal(cardLines({ points: [p(-2)], more: 0 }, 'Ben').title, '😬 Autsch, Ben!');
});
