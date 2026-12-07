// Per-server limits: generous defaults for everyone, raised for one server by the bot owner, never past what a menu can show.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const state = { limits: {} };
require.cache[src('globalConfig.js')] = { id: src('globalConfig.js'), filename: src('globalConfig.js'), loaded: true, exports: { get: () => state, update: (fn) => { fn(state); return state; } } };
require.cache[src('diagnostics.js')] = { id: src('diagnostics.js'), filename: src('diagnostics.js'), loaded: true, exports: { audit: () => {} } };

const limits = require('../src/limits');
const owner = require('../src/ownerLimits');

test('every server starts with the defaults', () => {
  assert.strictEqual(limits.of('g1', 'roleMenus'), 5);
  assert.strictEqual(limits.of('g1', 'giveaways'), 10);
  assert.ok(limits.all('g1').every(l => l.value === l.def));
  assert.throws(() => limits.of('g1', 'nope'));
});

test('a limit raised for one server changes only that server', () => {
  assert.ok(limits.set('g1', 'roleMenus', 12).ok);
  assert.strictEqual(limits.of('g1', 'roleMenus'), 12);
  assert.strictEqual(limits.of('g2', 'roleMenus'), 5);
  assert.strictEqual(limits.isRaised('g1', 'roleMenus'), true);
  assert.deepStrictEqual(limits.customised(), [{ guildId: 'g1', count: 1 }]);
});

test('a number past what the screens can list, or not a number, is refused', () => {
  for (const bad of [0, -3, 26, 1000, 'abc', 2.5]) assert.strictEqual(limits.set('g3', 'roleMenus', bad).ok, false, String(bad));
  assert.strictEqual(limits.of('g3', 'roleMenus'), 5);
  assert.ok(limits.set('g3', 'tempRooms', 100).ok, 'temp rooms have no list, so more is fine');
  assert.strictEqual(limits.set('g3', 'tempRooms', 101).ok, false);
});

test('empty or null goes back to the default, and a server with nothing set leaves no trace', () => {
  limits.set('g4', 'statChannels', 15);
  limits.set('g4', 'statChannels', null);
  assert.strictEqual(limits.of('g4', 'statChannels'), 6);
  assert.strictEqual(state.limits.g4, undefined);
  limits.set('g4', 'plannedEvents', 20); limits.set('g4', 'scheduledPosts', 20);
  limits.clear('g4');
  assert.ok(limits.all('g4').every(l => l.value === l.def));
});

test('a stored number that is no longer allowed falls back to the default instead of breaking', () => {
  state.limits.g5 = { roleMenus: 9999, giveaways: 'many' };
  assert.strictEqual(limits.of('g5', 'roleMenus'), 5);
  assert.strictEqual(limits.of('g5', 'giveaways'), 10);
});

test('the owner screen shows every limit with its default and builds within Discord limits', () => {
  limits.set('g6', 'giveaways', 20);
  const client = { guilds: { cache: new Map([['g6', { name: 'Night Owls' }]]) } };
  const v = owner.view(client, 'g6');
  const text = v.embeds[0].data.description;
  assert.match(text, /Giveaways running at once\*\*: 20 \(default 10\)/);
  assert.match(text, /Role menus\*\*: 5 \(default\)/);
  assert.strictEqual(v.components[0].components[0].options.length, limits.LIMITS.length);
  assert.strictEqual(v.components[1].components[0].data.disabled, false, 'something to reset');
  assert.ok(owner.view(client, 'nobody').components[1].components[0].data.disabled, 'nothing to reset');
});

test('the owner Access list has an ability for it, and its buttons need that ability', () => {
  const access = require('../src/access');
  assert.ok(access.CAPS.some(c => c.key === 'limits'));
  assert.strictEqual(access.needs('owner:lm_pick:123'), 'limits');
  const view = require('../src/ownerAccess').view();
  const menus = view.components.flatMap(r => r.toJSON().components).filter(c => c.type === 3);
  assert.ok(menus.every(m => m.options.length <= 25), 'no menu goes past the 25 Discord allows');
  assert.strictEqual(menus.reduce((n, m) => n + m.options.length, 0), access.CAPS.length, 'every ability can be reached');
  assert.strictEqual(new Set(menus.map(m => m.custom_id)).size, menus.length);
  assert.ok(view.embeds[0].toJSON().description.length < 3900, 'the list is not cut short');
});
