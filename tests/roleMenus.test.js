// Role menus: a menu with no roles cannot be posted, and a role too powerful to hand out is explained correctly.
const test = require('node:test');
const assert = require('node:assert');
const { PermissionFlagsBits: P } = require('discord.js');
const menus = require('../src/roleMenus');

const role = (id, name, perms = 0n, extra = {}) => ({ id, name, editable: true, managed: false, position: 1, permissions: { has: (f) => (perms & f) === f }, ...extra });
const guildWith = (roles) => ({ id: 'G', name: 'srv', roles: { cache: new Map(roles.map(r => [r.id, r])) } });

test('a menu with no roles left is refused with a clear message', () => {
  assert.throws(() => menus.build(guildWith([]), { id: 'm', title: 't', roleIds: ['gone'], mode: 'multi' }), (e) => e.code === 'NO_ROLES' && /no roles/.test(e.message));
  assert.throws(() => menus.build(guildWith([role('r1', 'one')]), { id: 'm', title: 't', roleIds: [], mode: 'multi' }), (e) => e.code === 'NO_ROLES');
});

test('a menu with roles builds', () => {
  const out = menus.build(guildWith([role('r1', 'one'), role('r2', 'two')]), { id: 'm', title: 'Pick', description: '', roleIds: ['r1', 'r2'], mode: 'multi' });
  assert.strictEqual(out.components[0].components[0].data.custom_id, 'rolemenu:m');
  assert.strictEqual(out.components[0].components[0].options.length, 2);
});

test('a powerful role is explained as powerful, not as "move my role higher"', async () => {
  const admin = role('a', 'Mods', P.ManageMessages), plain = role('p', 'Pings');
  const guild = guildWith([admin, plain]);
  const replies = [], added = [];
  const member = { roles: { cache: new Map(), add: async (r) => added.push(...r.map(x => x.id)), remove: async () => {} } };
  const interaction = {
    isStringSelectMenu: () => true, customId: 'rolemenu:m1', values: ['a', 'p'], guild, member,
    deferReply: async () => {}, editReply: async (m) => replies.push(m.content),
  };
  const gc = require.resolve('../src/guildConfig.js');
  require.cache[gc] = { id: gc, filename: gc, loaded: true, exports: { getGuildConfig: () => ({ roleMenus: [{ id: 'm1', roleIds: ['a', 'p'], title: 't', mode: 'multi' }] }), setGuildConfig: () => {} } };
  delete require.cache[require.resolve('../src/roleMenus')];
  const fresh = require('../src/roleMenus');
  assert.ok(await fresh.handle(interaction));
  assert.deepStrictEqual(added, ['p'], 'the safe role was given');
  assert.match(replies[0], /Mods.*powerful permissions/);
  assert.doesNotMatch(replies[0], /move my role higher/);
});
