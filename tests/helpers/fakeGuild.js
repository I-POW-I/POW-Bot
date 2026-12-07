// A small stand-in for a Discord server, enough for the template and setup tests.
const { Collection, PermissionsBitField, PermissionFlagsBits: P } = require('discord.js');

let seq = 100;
function mkGuild({ id = 'G1', name = 'Test server', roles = [], channels = [], bot = P.ManageRoles | P.ManageChannels, community = false } = {}) {
  const g = { id, name, features: community ? ['COMMUNITY'] : [], maximumBitrate: 96_000, madeRoles: [], madeChannels: [], failRole: null };
  g.roles = { cache: new Collection(), create: async (o) => { if (g.failRole === o.name) throw new Error('refused'); const r = { id: `R${++seq}`, name: o.name, managed: false, permissions: { bitfield: o.permissions } }; g.roles.cache.set(r.id, r); g.madeRoles.push({ ...o, id: r.id }); return r; } };
  g.roles.cache.set(id, { id, name: '@everyone', managed: false, permissions: { bitfield: 0n } });
  for (const r of roles) g.roles.cache.set(r.id, { managed: false, color: 0, hoist: false, mentionable: false, position: 1, ...r, permissions: { bitfield: BigInt(r.perms ?? 0) } });
  g.channels = { cache: new Collection(), create: async (o) => { const c = { id: `C${++seq}`, name: o.name, type: o.type, isThread: () => false }; g.channels.cache.set(c.id, c); g.madeChannels.push({ ...o, id: c.id }); return c; } };
  for (const c of channels) g.channels.cache.set(c.id, { parentId: null, rawPosition: 0, topic: null, nsfw: false, rateLimitPerUser: 0, bitrate: null, userLimit: null, isThread: () => false, ...c,
    permissionOverwrites: { cache: new Collection((c.over || []).map(o => [o.id, { id: o.id, type: o.type ?? 0, allow: { bitfield: BigInt(o.allow ?? 0) }, deny: { bitfield: BigInt(o.deny ?? 0) } }])) } });
  g.members = { me: { permissions: new PermissionsBitField(bot) } };
  return g;
}

/** A button press, menu pick or form submit, recording what the bot answered with. */
function mkInteraction({ guild, user = { id: 'U1', tag: 'admin#1' }, admin = true, customId = 'x', values = null, fields = {} } = {}) {
  const i = {
    guild, user, customId, values, last: null, modal: null, deferred: false, replied: false,
    memberPermissions: { has: () => admin },
    fields: { getTextInputValue: (k) => fields[k] ?? '' },
    isFromMessage: () => true, isMessageComponent: () => true, isModalSubmit: () => false, isStringSelectMenu: () => !!values,
    update: async (v) => { i.last = v; }, editReply: async (v) => { i.last = v; }, reply: async (v) => { i.last = v; },
    deferUpdate: async () => { i.deferred = true; }, showModal: async (m) => { i.modal = m; },
  };
  return i;
}
module.exports = { mkGuild, mkInteraction };
