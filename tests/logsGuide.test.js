// The Logs guide: says what to do on a new server, and what is wrong on one that is set up.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { PermissionFlagsBits: F } = require('discord.js');

const src = (f) => require.resolve(path.join('..', 'src', f));
const config = {};   // guildId -> { logChannels, logOff }
require.cache[src('guildConfig.js')] = { id: src('guildConfig.js'), filename: src('guildConfig.js'), loaded: true, exports: {
  getGuildConfig: (id) => config[id] || {},
  getLogChannel: (id, type) => config[id]?.logChannels?.[type] || null,
  getEventLogChannel: (id, type) => config[id]?.logChannels?.[type] || null,
  setGuildConfig: (id, patch) => { config[id] = { ...(config[id] || {}), ...patch }; },
  setLogChannel: () => {},
} };
require.cache[src('globalConfig.js')] = { id: src('globalConfig.js'), filename: src('globalConfig.js'), loaded: true, exports: { get: () => ({}), update: () => {}, isLocked: () => false } };

const guide = require('../src/logsGuide');

const channel = (id, missing = []) => ({ id, toString: () => `<#${id}>`, permissionsFor: () => ({ has: (flag) => !missing.includes(flag) }) });
const guildOf = (id, channels, perms = true) => ({ id, channels: { cache: new Map(channels.map(c => [c.id, c])) }, members: { me: { permissions: { has: () => perms } } } });

test('a new server is told where to start, and nothing is flagged as broken', () => {
  config.g1 = {};
  const g = guide.check(guildOf('g1', []));
  assert.strictEqual(g.stage, 'empty');
  assert.strictEqual(g.problems.length, 0);
  assert.match(g.tips.join(' '), /Set up for me/);
  const f = guide.field(guildOf('g1', []));
  assert.strictEqual(f.name, 'Start here');
  assert.ok(f.value.length <= 1024);
});

test('a deleted channel, a missing permission and a switched-off log each get a problem with a fix', () => {
  config.g2 = { logChannels: { modlog: 'gone', messages: 'm1', server: 's1' }, logOff: ['channels', 'roles', 'memberroles', 'nicknames', 'emoji', 'invites', 'threads', 'webhooks', 'server', 'automod', 'stages', 'boosts', 'profile', 'events', 'other'] };
  const g = guide.check(guildOf('g2', [channel('m1', [F.EmbedLinks]), channel('s1')]));
  assert.strictEqual(g.stage, 'problems');
  const text = g.problems.map(p => p.text).join('\n');
  assert.match(text, /Moderation actions.*deleted/);
  assert.match(text, /Embed Links/);
  assert.match(text, /Server changes.*switched off/);
  assert.ok(g.problems.every(p => p.fix.length > 10), 'every problem says how to fix it');
});

test('no audit log permission is reported once, only when something is logged', () => {
  config.g3 = { logChannels: { modlog: 'c1' } };
  const noAudit = guildOf('g3', [channel('c1')], false);
  assert.match(guide.check(noAudit).problems.map(p => p.text).join(), /audit log/);
  config.g4 = {};
  assert.strictEqual(guide.check(guildOf('g4', [], false)).problems.length, 0);
});

test('a healthy server is said to be fine, with suggestions for what is not set yet', () => {
  config.g5 = { logChannels: { modlog: 'c1', messages: 'c2' } };
  const g = guide.check(guildOf('g5', [channel('c1'), channel('c2', [F.AttachFiles])].slice(0, 1).concat(channel('c2'))));
  assert.strictEqual(g.stage, 'ok');
  assert.match(g.tips.join(' '), /Member join\/leave/);
  assert.match(g.tips.join(' '), /7 days/);
});

test('the guide never writes anything', () => {
  const before = JSON.stringify(config);
  guide.field(guildOf('g5', [channel('c1'), channel('c2')]));
  assert.strictEqual(JSON.stringify(config), before);
});
