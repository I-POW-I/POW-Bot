// The sweeper that stops the in-memory tables growing for ever.
const test = require('node:test');
const assert = require('node:assert');
const expiry = require('../src/expiry');

const MIN = 60_000;

test('old entries go, recent ones stay, for every shape of value', () => {
  const now = 10_000 * MIN;
  const m = new Map([
    ['num-old', now - 20 * MIN], ['num-new', now - 1 * MIN],
    ['list-old', [now - 30 * MIN, now - 25 * MIN]], ['list-new', [now - 30 * MIN, now - 1 * MIN]],
    ['objlist-old', [{ at: now - 40 * MIN, text: 'x' }]], ['objlist-new', [{ at: now - 2 * MIN, text: 'y' }]],
    ['obj-old', { at: now - 99 * MIN }], ['obj-new', { at: now - 3 * MIN }],
    ['empty', []], ['weird', 'text'],
  ]);
  expiry.track('test.shapes', m, { stale: expiry.olderThan(10 * MIN) });
  const removed = expiry.sweep(now);
  assert.deepStrictEqual([...m.keys()].sort(), ['list-new', 'num-new', 'obj-new', 'objlist-new']);
  assert.strictEqual(removed['test.shapes'], 6);
});

test('a table over its maximum drops the oldest entries first', () => {
  const m = new Map(); for (let i = 0; i < 50; i++) m.set(`k${i}`, i);
  expiry.track('test.max', m, { max: 10 });
  expiry.sweep();
  assert.strictEqual(m.size, 10);
  assert.ok(m.has('k49') && !m.has('k0'));
});

test('a stale() that throws counts as stale instead of breaking the sweep', () => {
  const m = new Map([['a', 1]]);
  expiry.track('test.throws', m, { stale: () => { throw new Error('boom'); } });
  assert.doesNotThrow(() => expiry.sweep());
  assert.strictEqual(m.size, 0);
});

test('the real tables are registered', () => {
  for (const f of ['automod', 'raid', 'verification', 'birthdays', 'antinuke', 'tempVoice', 'statChannels', 'gamePoller', 'streamerPoller', 'serverProblems', 'onboarding', 'setupRoles']) require(`../src/${f}`);
  const names = expiry._tables.map(t => t.name);
  for (const n of ['automod.recentMessages', 'automod.strikeLog', 'raid.recent', 'verification.joinsByGuild', 'birthdays.adds', 'antinuke.alerted', 'tempVoice.recent']) assert.ok(names.includes(n), n);
});
