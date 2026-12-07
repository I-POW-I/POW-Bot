// Join to create: names the creator may use, what the creator can do from the card, and who is allowed to.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const store = {};
fake('guildConfig.js', { getGuildConfig: (id) => store[id] || (store[id] = {}), setGuildConfig: (id, patch) => { store[id] = { ...(store[id] || {}), ...patch }; } });
fake('logger.js', { log: () => {} });
fake('diagnostics.js', { audit: () => {} });
fake('features.js', { on: () => true, offReply: () => ({ embeds: [] }) });
fake('limits.js', { of: () => 25 });

const { PermissionFlagsBits: P, Collection } = require('discord.js');
const tv = require('../src/tempVoice');
const room = require('../src/tempVoiceRoom');

const reset = (id = 'g1') => { store[id] = {}; };
const set = (id, patch) => { store[id] = { ...(store[id] || {}), tempVoice: { ...(store[id]?.tempVoice || {}), ...patch } }; };

test('a server starts with sensible defaults and bad saved values fall back', () => {
  reset();
  const s = tv.settings('g1');
  assert.deepStrictEqual([s.name, s.limit, s.chat, s.cooldown, s.useAutomod, s.blocked], ["{user}'s room", 0, 'creator', 8, true, []]);
  set('g1', { name: 'x'.repeat(200), chat: 'sometimes', cooldown: 999, limit: 7, blocked: 'nope' });
  const t = tv.settings('g1');
  assert.deepStrictEqual([t.name, t.chat, t.cooldown, t.limit, t.blocked], ["{user}'s room", 'creator', 8, 0, []]);
});

test('a server can write its own name pattern, but not an empty one', () => {
  assert.ok(tv.validPattern("{user}'s hangout"));
  assert.ok(tv.validPattern('Chill {n}'));
  assert.ok(!tv.validPattern('{user}'), 'only a placeholder gives every room the same kind of name with nothing of the server in it');
  assert.ok(!tv.validPattern('   '));
  assert.ok(!tv.validPattern('x'.repeat(61)));
  reset(); set('g1', { name: 'Chill {n}' });
  assert.strictEqual(tv.settings('g1').name, 'Chill {n}');
});

test('blocked words: exact words, wildcards and the usual letter swaps are caught; ordinary names are not', () => {
  reset(); set('g1', { blocked: ['badword', 'ass', 'some*phrase'], useAutomod: false });
  assert.ok(tv.blockedBy('my badword room', 'g1'));
  assert.ok(tv.blockedBy('B4DW0RD', 'g1'), 'swapped letters');
  assert.ok(tv.blockedBy('b a d w o r d', 'g1'), 'spaces between the letters');
  assert.ok(tv.blockedBy('some other phrase', 'g1'), 'wildcard');
  assert.strictEqual(tv.blockedBy('Class of 2026', 'g1'), null, 'a short word is not found inside another word');
  assert.strictEqual(tv.blockedBy("Sam's room", 'g1'), null);
});

test('the AutoMod word list counts too, unless the server turned that off', () => {
  reset(); set('g1', { blocked: [] });
  store.g1.automod = { filters: { words: { on: true, list: ['rude'] } } };
  assert.ok(tv.blockedBy('so rude', 'g1'));
  set('g1', { useAutomod: false });
  assert.strictEqual(tv.blockedBy('so rude', 'g1'), null);
});

test('a channel can be renamed twice in ten minutes, then the person is told when to try again', () => {
  tv._renames.clear();
  const t0 = 1_000_000;
  assert.strictEqual(tv.renameWait('c1', t0), 0);
  tv.noteRename('c1', t0); assert.strictEqual(tv.renameWait('c1', t0 + 1000), 0);
  tv.noteRename('c1', t0 + 2000);
  assert.strictEqual(tv.renameWait('c1', t0 + 3000), 10 * 60_000 - 3000);
  assert.strictEqual(tv.renameWait('c1', t0 + 10 * 60_000 + 1), 0, 'the first one has aged out');
  assert.strictEqual(tv.renameWait('other', t0), 0, 'another room is not affected');
});

// ── a fake server ──

function fakeGuild() {
  const calls = { created: null, edits: [], sent: [], deleted: [] };
  const everyone = { id: 'g1' };
  const channels = new Collection();
  const guild = {
    id: 'g1', name: 'Test', maximumBitrate: 96000, roles: { everyone },
    members: { me: { id: 'bot', permissions: { has: () => true } }, cache: new Collection() },
    channels: {
      cache: channels,
      create: async (o) => {
        calls.created = o;
        const ch = {
          id: 'room1', name: o.name, guild, members: new Collection(), userLimit: o.userLimit || 0,
          permissionOverwrites: { cache: new Collection(), edit: async (who, perms) => { calls.edits.push([who.id || who, perms]); }, delete: async (id) => { calls.deleted.push(id); } },
          send: async (m) => { calls.sent.push(m); if (calls.failSend) throw new Error('no'); return {}; },
          setName: async (n) => { ch.name = n; }, setUserLimit: async (n) => { ch.userLimit = n; }, delete: async () => {},
        };
        channels.set(ch.id, ch); return ch;
      },
    },
  };
  return { guild, calls, channels, everyone };
}
const hub = { parentId: null, bitrate: 64000, permissionOverwrites: { cache: new Collection() } };
const member = (guild, id = 'u1', name = 'Sam') => ({ id, displayName: name, guild, user: { tag: `${name}#0`, bot: false }, permissions: { has: () => false }, voice: { setChannel: async () => {} } });

test('a new room: the creator can run it from the card, and cannot rename it around the blocked words', async () => {
  reset(); set('g1', { blocked: ['badword'], useAutomod: false });
  const { guild, calls } = fakeGuild();
  const ch = await tv.create(member(guild), hub);
  assert.ok(ch);
  assert.strictEqual(ch.name, "Sam's room");
  const mine = calls.created.permissionOverwrites.find(o => o.id === 'u1');
  assert.ok(!mine.allow.includes(P.ManageChannels), 'no native Manage Channel for the creator');
  assert.ok(mine.allow.includes(P.MoveMembers));
  assert.strictEqual(calls.sent.length, 1, 'the card is posted');
  assert.strictEqual(tv.settings('g1').rooms.room1, 'u1');
  const buttons = calls.sent[0].components[0].toJSON().components.map(c => c.label);
  assert.deepStrictEqual(buttons, ['Rename', 'Limit', 'Lock', 'Chat: on', 'Claim']);
});

test('if the card cannot be posted the creator gets Manage Channel so the room is still theirs to run', async () => {
  reset();
  const { guild, calls } = fakeGuild(); calls.failSend = true;
  await tv.create(member(guild), hub);
  assert.ok(calls.edits.some(([who, perms]) => who === 'u1' && perms.ManageChannels === true));
});

test('chat set to always off switches it off for everyone and leaves no chat button; always on leaves it alone', async () => {
  reset(); set('g1', { chat: 'off' });
  let f = fakeGuild();
  await tv.create(member(f.guild), hub);
  assert.ok(f.calls.edits.some(([who, perms]) => who === 'g1' && perms.SendMessages === false));
  assert.deepStrictEqual(f.calls.sent[0].components[0].toJSON().components.map(c => c.label), ['Rename', 'Limit', 'Lock', 'Claim']);
  reset(); set('g1', { chat: 'on' });
  f = fakeGuild();
  await tv.create(member(f.guild), hub);
  assert.ok(!f.calls.edits.some(([, perms]) => 'SendMessages' in perms));
});

test('a display name with a blocked word never reaches a channel name', async () => {
  reset(); set('g1', { blocked: ['badword'], useAutomod: false });
  const { guild } = fakeGuild();
  const ch = await tv.create(member(guild, 'u2', 'badword guy'), hub);
  assert.strictEqual(ch.name, 'Room 1');
});

test('the room limit of the server is respected', async () => {
  reset();
  const f = fakeGuild();
  set('g1', { rooms: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`r${i}`, 'x'])) });
  assert.strictEqual(await tv.create(member(f.guild), hub), null);
});

// ── the card's buttons ──

function press(guild, user, action, o = {}) {
  const calls = [];
  const i = {
    customId: `tv:${action}:room1`, guild, user: { id: user.id, tag: 'x#0' }, member: o.member || user,
    reply: async (p) => { calls.push(['reply', p]); }, update: async (p) => { calls.push(['update', p]); }, followUp: async (p) => { calls.push(['followUp', p]); },
    deferReply: async () => { calls.push(['defer']); }, editReply: async (p) => { calls.push(['editReply', p]); }, showModal: async (m) => { calls.push(['modal', m]); },
    fields: { getTextInputValue: (k) => o.fields?.[k] }, calls,
  };
  return i;
}
async function open() {
  const f = fakeGuild(); reset();
  const owner = member(f.guild, 'u1', 'Sam'); f.guild.members.cache.set('u1', owner);
  await tv.create(owner, hub);
  f.guild.channels.cache.get('room1').members.set('u1', owner);
  return { ...f, owner };
}
const text = (c) => String(c.at(-1)[1]?.content ?? '');

test('only the creator or staff can use the buttons', async () => {
  const { guild } = await open();
  const other = member(guild, 'u2', 'Alex');
  const i = press(guild, other, 'rename'); await room.handle(i);
  assert.match(text(i.calls), /Only Sam can change this room/);
  const staff = { ...member(guild, 'u3', 'Mod'), permissions: { has: (p) => p === P.ManageChannels } };
  const j = press(guild, staff, 'rename'); await room.handle(j);
  assert.strictEqual(j.calls[0][0], 'modal');
});

test('renaming: a blocked name is refused, a good one is applied, the limit of two is explained', async () => {
  const { guild, owner } = await open(); set('g1', { blocked: ['badword'], useAutomod: false });
  let i = press(guild, owner, 'rename_m', { fields: { name: 'badword zone' } }); i.customId = 'tv:rename_m:room1'; await room.handle(i);
  assert.match(text(i.calls), /not allowed/);
  assert.notStrictEqual(guild.channels.cache.get('room1').name, 'badword zone');
  tv._renames.clear();
  i = press(guild, owner, 'rename_m', { fields: { name: 'Study Hall' } }); await room.handle(i);
  assert.strictEqual(guild.channels.cache.get('room1').name, 'Study Hall');
  i = press(guild, owner, 'rename_m', { fields: { name: 'Study Hall 2' } }); await room.handle(i);
  i = press(guild, owner, 'rename_m', { fields: { name: 'Third time' } }); await room.handle(i);
  assert.match(text(i.calls), /two renames every ten minutes/);
  assert.strictEqual(guild.channels.cache.get('room1').name, 'Study Hall 2');
});

test('the limit takes a whole number from 0 to 99', async () => {
  const { guild, owner } = await open();
  let i = press(guild, owner, 'limit_m', { fields: { limit: '120' } }); await room.handle(i);
  assert.match(text(i.calls), /0 to 99/);
  i = press(guild, owner, 'limit_m', { fields: { limit: '4' } }); await room.handle(i);
  assert.strictEqual(guild.channels.cache.get('room1').userLimit, 4);
});

test('lock and chat switch for everyone and the card shows the new state', async () => {
  const { guild, owner, calls } = await open();
  const ch = guild.channels.cache.get('room1');
  const i = press(guild, owner, 'lock'); await room.handle(i);
  assert.ok(calls.edits.some(([, perms]) => perms.Connect === false));
  assert.strictEqual(i.calls[0][0], 'update');
  const j = press(guild, owner, 'chat'); await room.handle(j);
  assert.ok(calls.edits.some(([, perms]) => perms.SendMessages === false));
  void ch;
});

test('a room can be taken over only by someone inside it, and only once its creator has left', async () => {
  const { guild, owner } = await open();
  const other = member(guild, 'u2', 'Alex'); other.voice.channelId = 'room1';
  let i = press(guild, other, 'claim'); await room.handle(i);
  assert.match(text(i.calls), /still in this room/);
  const outsider = member(guild, 'u3', 'Pat'); outsider.voice.channelId = 'elsewhere';
  i = press(guild, outsider, 'claim'); await room.handle(i);
  assert.match(text(i.calls), /need to be in the room/);
  guild.channels.cache.get('room1').members.delete(owner.id);
  i = press(guild, other, 'claim'); await room.handle(i);
  assert.strictEqual(tv.settings('g1').rooms.room1, 'u2');
  assert.strictEqual(i.calls[0][0], 'update');
});

test('a button for a room that is gone says so', async () => {
  const { guild, owner } = await open();
  const i = press(guild, owner, 'lock'); i.customId = 'tv:lock:nope'; await room.handle(i);
  assert.match(text(i.calls), /gone/);
});
