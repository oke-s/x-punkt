const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/news.js');
const pts = (...amounts) => amounts.map((amount) => ({ amount, from: 'Ben', category: { name: 'Bier', emoji: '🍺' } }));

test('newsHeadline: tone and title follow the sum', async () => {
  const { newsHeadline } = await load();
  assert.deepEqual(newsHeadline(pts(2)), { tone: 'plus', title: '🎉 Glückwunsch!', sum: 2 });
  assert.deepEqual(newsHeadline(pts(-1)), { tone: 'minus', title: '😬 Autsch!', sum: -1 });
  assert.deepEqual(newsHeadline(pts(2, -3)), { tone: 'minus', title: '😬 Autsch!', sum: -1 });
  assert.deepEqual(newsHeadline(pts(1, -1)), { tone: 'plus', title: '🎉 Glückwunsch!', sum: 0 });
});

test('newsLine: amount, giver and category', async () => {
  const { newsLine } = await load();
  assert.equal(newsLine({ amount: 2, from: 'Ben', category: { name: 'Bier', emoji: '🍺' } }), '+2 von Ben · 🍺 Bier');
  assert.equal(newsLine({ amount: -1, from: 'Carla', category: { name: 'Bier', emoji: '' } }), '−1 von Carla · Bier');
});

test('shouldCheck: at most once per minute', async () => {
  const { shouldCheck } = await load();
  assert.equal(shouldCheck(0, 5), true);
  assert.equal(shouldCheck(1000, 60999), false);
  assert.equal(shouldCheck(1000, 61000), true);
});

test('sumText: sign and singular', async () => {
  const { sumText } = await load();
  assert.equal(sumText(3), '+3 Punkte');
  assert.equal(sumText(-1), '−1 Punkt');
  assert.equal(sumText(0), '±0 Punkte');
});
