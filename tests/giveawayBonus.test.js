// Giveaway bonus entries: off unless the creator turns them on, for boosters and/or chosen roles.
const test = require('node:test');
const assert = require('node:assert');
const testDb = require('./helpers/testDb');

let gws;
test.before(async () => { await testDb.install(); gws = require('../src/giveaways'); });

const member = ({ roles = [], boosting = false } = {}) => ({ roles: { cache: new Set(roles) }, premiumSinceTimestamp: boosting ? 1_700_000_000_000 : null, user: { bot: false } });
const ROLE = '123456789012345678';

test('a new giveaway has no bonus entries at all', () => {
  const o = gws.cleanOpts({});
  assert.strictEqual(o.bonusBoosters, undefined); assert.strictEqual(o.bonusRoleIds, undefined); assert.strictEqual(o.bonusExtra, undefined);
  assert.strictEqual(gws.ticketsOf(o, member({ boosting: true, roles: [ROLE] })), 1);
});

test('the creator can give boosters extra entries', () => {
  const o = gws.cleanOpts({ bonusBoosters: true, bonusExtra: 2 });
  assert.deepStrictEqual([o.bonusBoosters, o.bonusExtra, o.bonusRoleIds], [true, 2, undefined]);
  assert.strictEqual(gws.ticketsOf(o, member({ boosting: true })), 3);
  assert.strictEqual(gws.ticketsOf(o, member({ boosting: false })), 1);
  assert.strictEqual(gws.ticketsOf(o, member({ roles: [ROLE] })), 1, 'a role does not count when only boosters were chosen');
});

test('roles still work, and roles and boosters do not add up', () => {
  const o = gws.cleanOpts({ bonusBoosters: true, bonusRoleIds: [ROLE], bonusExtra: 3 });
  assert.strictEqual(gws.ticketsOf(o, member({ roles: [ROLE] })), 4);
  assert.strictEqual(gws.ticketsOf(o, member({ boosting: true })), 4);
  assert.strictEqual(gws.ticketsOf(o, member({ roles: [ROLE], boosting: true })), 4, 'one bonus, not two');
});

test('a bonus with no amount is dropped, and an old giveaway with roles keeps working', () => {
  assert.deepStrictEqual(gws.cleanOpts({ bonusBoosters: true }), {});
  const old = gws.cleanOpts({ bonusRoleIds: [ROLE], bonusExtra: 2 });
  assert.strictEqual(gws.ticketsOf(old, member({ roles: [ROLE] })), 3);
});

test('the post tells entrants about the bonus', () => {
  const g = { req_role: null, req_voice_min: null, req_age_days: null };
  assert.ok(!gws.rules(g, gws.cleanOpts({})).some(l => /extra entr/.test(l)));
  assert.ok(gws.rules(g, gws.cleanOpts({ bonusBoosters: true, bonusExtra: 1 })).some(l => /Server boosters: 1 extra entry/.test(l)));
  assert.ok(gws.rules(g, gws.cleanOpts({ bonusBoosters: true, bonusRoleIds: [ROLE], bonusExtra: 2 })).some(l => /Server boosters and <@&123456789012345678>: 2 extra entries/.test(l)));
});

test('boosters are drawn more often, in proportion', async () => {
  const o = gws.cleanOpts({ bonusBoosters: true, bonusExtra: 3 });   // a booster is worth 4 entries, everyone else 1
  const members = new Map([['b', member({ boosting: true })], ['n', member()]]);
  const guild = { members: { cache: members, fetch: async () => null } };
  const gv = { id: 1, guild_id: 'G', winners: 1, prize: 'p', opts: JSON.stringify(o), status: 'running', req_role: null, req_voice_min: null, req_age_days: null };
  const db = require('../src/database');
  await db.run('INSERT INTO giveaway_entries (giveaway_id, user_id, at) VALUES (1, ?, 1), (1, ?, 1)', ['b', 'n']);
  const wins = { b: 0, n: 0 };
  for (let i = 0; i < 2000; i++) { const [w] = await gws.draw(guild, gv, 1, [], Math.random); wins[w]++; }
  const share = wins.b / 2000;
  assert.ok(share > 0.74 && share < 0.86, `booster share ${share} (expected about 0.8)`);
});
