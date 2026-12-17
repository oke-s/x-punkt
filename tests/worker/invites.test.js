const test = require('node:test');
const assert = require('node:assert/strict');
const { setupAs, sha256Hex } = require('./helpers.js');

const cat = (id, name) => ({ id, name, created_by: 'Anna', created_at: '2026-12-01', emoji: '' });

async function setup() {
  const clock = { now: '2026-12-15T12:00:00.000Z' };
  const ctx = await setupAs({
    users: [
      { username: 'Anna', password: 'pw', is_admin: 1 },
      { username: 'Ben', password: 'pw' },
    ],
    categories: [cat('c1', 'Bier'), cat('c2', 'Kaffee')],
    now: () => clock.now,
  });
  return { ...ctx, clock, admin: ctx.as('Anna') };
}

const users = async (ctx) => (await ctx.as('Anna')('listUsers')).data;

test('admin invites a person without password', async () => {
  const ctx = await setup();
  const res = await ctx.admin('adminInviteUser', { username: 'Dora', categoryIds: ['c1'] });
  assert.equal(res.ok, true);
  assert.equal(res.data.username, 'Dora');
  assert.ok(res.data.invite);
  assert.equal(res.data.expiresAt, '2026-12-22T12:00:00.000Z');
  assert.ok((await users(ctx)).includes('Dora'));
  assert.ok((await ctx.admin('getCategory', { id: 'c1' })).data.members.includes('Dora'));
  assert.ok(!(await ctx.admin('getCategory', { id: 'c2' })).data.members.includes('Dora'));
  assert.equal((await ctx.call('login', { username: 'Dora', password: 'x' })).error, 'bad_login');
  const ov = (await ctx.admin('adminOverview')).data.users;
  assert.equal(ov.find((u) => u.username === 'Dora').invited, true);
  assert.equal(ov.find((u) => u.username === 'Ben').invited, false);
});

test('invite stores only the hash', async () => {
  const ctx = await setup();
  const { invite } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  const rows = (await ctx.db.prepare('SELECT * FROM invites').all()).results;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token_hash, await sha256Hex(invite));
  assert.ok(!Object.values(rows[0]).includes(invite));
});

test('inviteInfo shows name and reset flag', async () => {
  const ctx = await setup();
  const dora = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data.invite;
  assert.deepEqual((await ctx.call('inviteInfo', { invite: dora })).data, { username: 'Dora', reset: false });
  const ben = (await ctx.admin('adminCreateLink', { username: 'ben' })).data;
  assert.equal(ben.username, 'Ben');
  assert.deepEqual((await ctx.call('inviteInfo', { invite: ben.invite })).data, { username: 'Ben', reset: true });
});

test('redeem sets password and logs in', async () => {
  const ctx = await setup();
  const { invite } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  const res = await ctx.call('redeemInvite', { invite, password: 'geheim' });
  assert.equal(res.ok, true);
  assert.equal(res.data.username, 'Dora');
  assert.equal(res.data.admin, false);
  assert.equal((await ctx.call('whoami', {}, res.data.token)).data.username, 'Dora');
  assert.equal((await ctx.call('login', { username: 'Dora', password: 'geheim' })).ok, true);
  const ov = (await ctx.admin('adminOverview')).data.users;
  assert.equal(ov.find((u) => u.username === 'Dora').invited, false);
});

test('link works only once', async () => {
  const ctx = await setup();
  const { invite } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  assert.equal((await ctx.call('redeemInvite', { invite, password: 'a' })).ok, true);
  assert.equal((await ctx.call('redeemInvite', { invite, password: 'b' })).error, 'invite_invalid');
  assert.equal((await ctx.call('inviteInfo', { invite })).error, 'invite_invalid');
  assert.equal((await ctx.call('login', { username: 'Dora', password: 'a' })).ok, true);
});

test('parallel redeem: exactly one wins', async () => {
  const ctx = await setup();
  const { invite } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  const results = await Promise.all([
    ctx.call('redeemInvite', { invite, password: 'a' }),
    ctx.call('redeemInvite', { invite, password: 'b' }),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.filter((r) => r.error === 'invite_invalid').length, 1);
});

test('expired link is invalid', async () => {
  const ctx = await setup();
  const { invite, expiresAt } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  ctx.clock.now = expiresAt;
  assert.equal((await ctx.call('inviteInfo', { invite })).error, 'invite_invalid');
  assert.equal((await ctx.call('redeemInvite', { invite, password: 'a' })).error, 'invite_invalid');
});

test('newer link replaces older', async () => {
  const ctx = await setup();
  const first = (await ctx.admin('adminCreateLink', { username: 'Ben' })).data.invite;
  const second = (await ctx.admin('adminCreateLink', { username: 'Ben' })).data.invite;
  assert.equal((await ctx.call('inviteInfo', { invite: first })).error, 'invite_invalid');
  assert.equal((await ctx.call('redeemInvite', { invite: second, password: 'neu' })).ok, true);
});

test('reset ends old sessions', async () => {
  const ctx = await setup();
  const old = ctx.tokens.Ben;
  const { invite } = (await ctx.admin('adminCreateLink', { username: 'Ben' })).data;
  const res = await ctx.call('redeemInvite', { invite, password: 'neu' });
  assert.equal((await ctx.call('whoami', {}, old)).error, 'unauthorized');
  assert.equal((await ctx.call('whoami', {}, res.data.token)).data.username, 'Ben');
  assert.equal((await ctx.call('login', { username: 'Ben', password: 'pw' })).error, 'bad_login');
});

test('unknown invite and bad password', async () => {
  const ctx = await setup();
  assert.equal((await ctx.call('inviteInfo', { invite: 'nope' })).error, 'invite_invalid');
  assert.equal((await ctx.call('inviteInfo', {})).error, 'invite_invalid');
  const { invite } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  assert.equal((await ctx.call('redeemInvite', { invite, password: '' })).error, 'invalid_input');
  assert.equal((await ctx.call('redeemInvite', { invite, password: 'x'.repeat(101) })).error, 'invalid_input');
  assert.equal((await ctx.call('inviteInfo', { invite })).ok, true);
});

test('invite input checks', async () => {
  const ctx = await setup();
  const before = await users(ctx);
  assert.equal((await ctx.admin('adminInviteUser', { username: '' })).error, 'invalid_input');
  assert.equal((await ctx.admin('adminInviteUser', { username: 'x'.repeat(31) })).error, 'invalid_input');
  assert.equal((await ctx.admin('adminInviteUser', { username: 'ben' })).error, 'duplicate_name');
  assert.equal((await ctx.admin('adminInviteUser', { username: 'Dora', categoryIds: ['nope'] })).error, 'invalid_input');
  assert.equal((await ctx.admin('adminInviteUser', { username: 'Dora', categoryIds: 'c1' })).error, 'invalid_input');
  assert.deepEqual(await users(ctx), before);
});

test('only admins', async () => {
  const ctx = await setup();
  assert.equal((await ctx.as('Ben')('adminInviteUser', { username: 'Dora' })).error, 'not_allowed');
  assert.equal((await ctx.as('Ben')('adminCreateLink', { username: 'Ben' })).error, 'not_allowed');
  assert.equal((await ctx.admin('adminCreateLink', { username: 'Zoe' })).error, 'not_found');
});

test('failed redeem keeps the link usable', async () => {
  const ctx = await setup();
  const { invite } = (await ctx.admin('adminInviteUser', { username: 'Dora' })).data;
  await ctx.db.exec("CREATE TRIGGER boom BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'boom'); END;");
  assert.equal((await ctx.call('redeemInvite', { invite, password: 'a' })).error, 'server_error');
  await ctx.db.exec('DROP TRIGGER boom;');
  assert.equal((await ctx.call('inviteInfo', { invite })).ok, true);
  assert.equal((await ctx.call('redeemInvite', { invite, password: 'a' })).ok, true);
});
