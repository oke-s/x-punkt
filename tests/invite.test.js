const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../app/invite.js');

test('inviteFromHash reads the token from an invite route', async () => {
  const { inviteFromHash } = await load();
  assert.equal(inviteFromHash('#/einladung/abc'), 'abc');
  assert.equal(inviteFromHash('#/einladung/a%20b'), 'a b');
  assert.equal(inviteFromHash('#/einladung/'), null);
  assert.equal(inviteFromHash('#/k/x'), null);
  assert.equal(inviteFromHash(''), null);
});

test('inviteLink builds the link from the current address', async () => {
  const { inviteLink } = await load();
  assert.equal(inviteLink('https://a.b/x-punkt/#/admin', 'a b'), 'https://a.b/x-punkt/#/einladung/a%20b');
  assert.equal(inviteLink('https://a.b/x-punkt/', 'abc'), 'https://a.b/x-punkt/#/einladung/abc');
});

test('shareText greets by name', async () => {
  const { shareText } = await load();
  assert.equal(shareText('Dora', 'https://l'), 'Hallo Dora, hier ist dein Link für X-Punkt: https://l');
});
