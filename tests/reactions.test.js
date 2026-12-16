const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/reactions.js');

test('summarize zählt, markiert die eigene und hält die Reihenfolge', async () => {
  const { summarize } = await load();
  const r = [{ emoji: '🔥', username: 'Ben' }, { emoji: '😂', username: 'anna' }, { emoji: '😂', username: 'Carla' }];
  assert.deepEqual(summarize(r, 'Anna'), [
    { emoji: '😂', count: 2, mine: true, names: ['anna', 'Carla'] },
    { emoji: '🔥', count: 1, mine: false, names: ['Ben'] },
    { emoji: '👎', count: 0, mine: false, names: [] },
  ]);
  assert.deepEqual(summarize(undefined, 'Anna').map((s) => s.count), [0, 0, 0]);
});

test('toggleReaction setzt, ersetzt, entfernt und lässt die Eingabe unverändert', async () => {
  const { toggleReaction } = await load();
  const start = [{ emoji: '🔥', username: 'Ben' }];
  const set = toggleReaction(start, 'Anna', '😂');
  assert.deepEqual(set, { emoji: '😂', reactions: [{ emoji: '🔥', username: 'Ben' }, { emoji: '😂', username: 'Anna' }] });
  assert.deepEqual(start, [{ emoji: '🔥', username: 'Ben' }]);
  const swap = toggleReaction(set.reactions, 'anna', '👎');
  assert.deepEqual(swap, { emoji: '👎', reactions: [{ emoji: '🔥', username: 'Ben' }, { emoji: '👎', username: 'anna' }] });
  const off = toggleReaction(swap.reactions, 'Anna', '👎');
  assert.deepEqual(off, { emoji: '', reactions: [{ emoji: '🔥', username: 'Ben' }] });
});

test('reactionRow escaped Namen und Ids und markiert die eigene', async () => {
  const { reactionRow } = await load();
  const html = reactionRow('p"1', [{ emoji: '😂', username: '<b>x</b>' }, { emoji: '😂', username: 'Anna' }], 'Anna');
  assert.match(html, /^<div class="reactions">/);
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(html.includes('data-point="p&quot;1"'));
  assert.equal((html.match(/<button /g) || []).length, 3);
  assert.match(html, /class="react mine" data-react="😂"[^>]*aria-pressed="true"[^>]*>😂 <span class="n">2<\/span><\/button>/);
  assert.match(html, /class="react empty" data-react="👎"[^>]*aria-pressed="false"[^>]*>👎<\/button>/);
});
