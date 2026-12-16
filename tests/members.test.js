const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/members.js');

test('recipientsOf: members without me; falls back to all users when members are unknown', async () => {
  const { recipientsOf } = await load();
  assert.deepEqual(recipientsOf(['Anna', 'Ben'], ['Anna', 'Ben', 'Carla'], 'anna'), ['Ben']);
  assert.deepEqual(recipientsOf(['Anna'], ['Anna', 'Ben'], 'Anna'), []);
  assert.deepEqual(recipientsOf(undefined, ['Anna', 'Ben'], 'Anna'), ['Ben']);
  assert.deepEqual(recipientsOf(undefined, null, 'Anna'), []);
});
