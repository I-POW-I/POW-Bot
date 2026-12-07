// Command cooldowns: off by default, per command, never for staff, never for /privacy.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const config = {};
require.cache[src('guildConfig.js')] = { id: src('guildConfig.js'), filename: src('guildConfig.js'), loaded: true, exports: {
  getGuildConfig: (id) => config[id] || {}, setGuildConfig: (id, patch) => { config[id] = { ...(config[id] || {}), ...patch }; },
  getLogChannel: () => null, listGuildIds: () => Object.keys(config),
} };

const cooldowns = require('../src/cooldowns');
const commandsPage = require('../src/setupCommands');

const member = (id, perms = [], guildOwner = 'someone-else') => ({ id, guild: { ownerId: guildOwner }, permissions: { has: (p) => perms.includes(p) } });

test('off by default: nothing is ever limited', () => {
  assert.strictEqual(cooldowns.check('g1', member('u1'), 'u1', 'serverinfo', 1000), 0);
  assert.strictEqual(cooldowns.check('g1', member('u1'), 'u1', 'serverinfo', 1001), 0);
  assert.ok(Object.values(cooldowns.all('g1')).every(v => v === 0));
});

test('only commands members use can be limited; staff commands and /privacy cannot', () => {
  const names = cooldowns.eligible().map(c => c.name);
  assert.ok(names.includes('serverinfo') && names.includes('suggest'));
  for (const never of ['ban', 'purge', 'setup', 'owner', 'privacy', 'giveaway']) assert.ok(!names.includes(never), never);
  assert.strictEqual(cooldowns.set('g1', 'ban', 10).ok, false);
  assert.strictEqual(cooldowns.set('g1', 'privacy', 10).ok, false);
});

test('a member waits, then can use it again; others are not affected', () => {
  assert.ok(cooldowns.set('g2', 'serverinfo', 30).ok);
  const a = member('a');
  assert.strictEqual(cooldowns.check('g2', a, 'a', 'serverinfo', 1_010_000), 0, 'the first use goes through');
  assert.strictEqual(cooldowns.check('g2', a, 'a', 'serverinfo', 1_020_000), 20_000, 'ten seconds later: twenty to go');
  assert.strictEqual(cooldowns.check('g2', member('b'), 'b', 'serverinfo', 1_020_000), 0, 'another member is free');
  assert.strictEqual(cooldowns.check('g2', a, 'a', 'botinfo', 1_020_000), 0, 'another command is free');
  assert.strictEqual(cooldowns.check('g3', a, 'a', 'serverinfo', 1_020_000), 0, 'another server is free');
  assert.strictEqual(cooldowns.check('g2', a, 'a', 'serverinfo', 1_040_001), 0, 'after the time it works again');
});

test('staff and the server owner are never limited', () => {
  cooldowns.set('g4', 'serverinfo', 60);
  for (const m of [member('s', ['ManageMessages']), member('k', ['KickMembers']), member('o', [], 'o')]) {
    assert.strictEqual(cooldowns.check('g4', m, m.id, 'serverinfo', 1), 0);
    assert.strictEqual(cooldowns.check('g4', m, m.id, 'serverinfo', 2), 0);
  }
});

test('the seconds are checked, 0 turns it off, and Reset turns everything off', () => {
  assert.strictEqual(cooldowns.set('g5', 'serverinfo', -1).ok, false);
  assert.strictEqual(cooldowns.set('g5', 'serverinfo', 99999).ok, false);
  assert.strictEqual(cooldowns.set('g5', 'serverinfo', 'abc').ok, false);
  cooldowns.set('g5', 'serverinfo', 15); cooldowns.set('g5', 'botinfo', 15);
  assert.strictEqual(cooldowns.seconds('g5', 'serverinfo'), 15);
  cooldowns.set('g5', 'serverinfo', 0);
  assert.strictEqual(cooldowns.seconds('g5', 'serverinfo'), 0);
  cooldowns.clear('g5');
  assert.strictEqual(cooldowns.seconds('g5', 'botinfo'), 0);
});

test('the page lists staff commands with their permission and builds within Discord limits', () => {
  const g = { id: 'g6', name: 'T' };
  cooldowns.set('g6', 'suggest', 60);
  const v = commandsPage.view(g, {}, 'suggest');
  const text = v.embeds[0].data.description;
  assert.match(text, /`\/ban` Ban Members/);
  assert.match(text, /`\/giveaway` Manage Server/);
  assert.match(text, /`\/suggest` 1 min/);
  assert.ok(text.length < 4096);
  assert.ok(v.components.length <= 5);
  for (const r of v.components) assert.ok(r.components.length <= 5);
  assert.strictEqual(v.components[1].components[0].options.length, cooldowns.PRESETS.length);
});
