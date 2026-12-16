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

test('myEmoji liefert die eigene Reaktion oder leer', async () => {
  const { myEmoji } = await load();
  assert.equal(myEmoji([{ emoji: '🔥', username: 'anna' }], 'Anna'), '🔥');
  assert.equal(myEmoji([{ emoji: '🔥', username: 'Ben' }], 'Anna'), '');
  assert.equal(myEmoji(undefined, 'Anna'), '');
});

test('serialByKey: gleiche Vergabe nacheinander, verschiedene parallel', async () => {
  const { serialByKey } = await load();
  const run = serialByKey();
  const log = [];
  const gate = {};
  const task = (name, key) => () => new Promise((resolve) => { log.push('start ' + name); gate[name] = () => { log.push('end ' + name); resolve(name); }; });
  const a1 = run('p1', task('a1'));
  const a2 = run('p1', task('a2'));
  const b1 = run('p2', task('b1'));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(log, ['start a1', 'start b1']); // a2 wartet auf a1
  gate.a1();
  assert.equal(await a1, 'a1');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(log.slice(2), ['end a1', 'start a2']);
  gate.a2(); gate.b1();
  assert.deepEqual(await Promise.all([a2, b1]), ['a2', 'b1']);
  // ein Fehler blockiert die Kette nicht
  const bad = run('p1', () => Promise.reject(new Error('x')));
  await assert.rejects(bad);
  assert.equal(await run('p1', async () => 'weiter'), 'weiter');
});
