// Server templates: what is captured, what is never carried over, how adding stays add-only, the optional settings and the sharing flow.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const store = {};
fake('guildConfig.js', { getGuildConfig: (id) => structuredClone(store[id] || {}), setGuildConfig: (id, patch) => { store[id] = { ...(store[id] || {}), ...patch }; for (const k of Object.keys(store[id])) if (store[id][k] === undefined) delete store[id][k]; } });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('diagnostics.js', { audit: () => {} });
let limit = 5;
fake('limits.js', { of: () => limit });

const { ChannelType: T, PermissionFlagsBits: P } = require('discord.js');
const testDb = require('./helpers/testDb');
let tpl, starters;
test.before(async () => { await testDb.install(); tpl = require('../src/templates'); starters = require('../src/templates/starters'); });
test.beforeEach(async () => { limit = 5; for (const k of Object.keys(store)) delete store[k]; await require('../src/database').run('DELETE FROM server_templates', []); });

const { mkGuild } = require('./helpers/fakeGuild');
const tiny = () => ({ v: 1, roles: [{ id: 'r1', name: 'Mod', colour: 255, hoist: true, mentionable: false, permissions: String(P.KickMembers | P.BanMembers), position: 1 }],
  channels: [
    { id: 'c1', name: 'INFO', type: T.GuildCategory, parent: null, position: 0, topic: null, nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: [{ id: '@everyone', type: 0, allow: '0', deny: String(P.ViewChannel) }, { id: 'r1', type: 0, allow: String(P.ViewChannel), deny: '0' }] },
    { id: 'c2', name: 'rules', type: T.GuildText, parent: 'c1', position: 0, topic: 'Read me', nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: [{ id: 'r1', type: 0, allow: String(P.ViewChannel), deny: '0' }] },
    { id: 'c3', name: 'Lounge', type: T.GuildVoice, parent: 'c1', position: 1, topic: null, nsfw: false, slow: 0, bitrate: 500_000, limit: 5, overwrites: [] },
  ] });

// ── starters and validation ──
test('every starter is a valid template, with no Administrator and every reference resolving', () => {
  for (const key of starters.ORDER) {
    const s = starters.STARTERS[key], t = tpl.sanitise(s.data);
    assert.deepStrictEqual(t, s.data, `${key} survives sanitising unchanged`);
    assert.ok(t.roles.length <= tpl.MAX_ROLES && t.channels.length <= tpl.MAX_CHANNELS);
    for (const r of t.roles) assert.strictEqual(BigInt(r.permissions) & P.Administrator, 0n, `${key}: ${r.name} must not have Administrator`);
    assert.ok(s.name.length <= tpl.NAME_MAX && s.description.length <= tpl.DESC_MAX);
    const names = t.channels.map(c => c.name);
    assert.strictEqual(new Set(t.channels.map(c => `${c.type}:${c.name}`)).size, names.length, `${key}: no two channels share a name and kind`);
  }
});

test('a private category in a starter carries its permissions on every channel in it', () => {
  const g = starters.STARTERS.gaming.data, staff = g.channels.find(c => c.name === 'STAFF');
  const kids = g.channels.filter(c => c.parent === staff.id);
  assert.ok(kids.length >= 2);
  for (const k of kids) assert.deepStrictEqual(k.overwrites, staff.overwrites, `${k.name} keeps the category's view rules`);
});

test('sanitise rebuilds an untrusted template: people, Administrator and bad numbers are gone', () => {
  const raw = tiny();
  raw.roles[0].permissions = String(P.Administrator | P.KickMembers);
  raw.roles.push({ id: 'r2', name: '@everyone', permissions: '0' }, { id: 'bad', name: 'x' });
  raw.channels[1].overwrites.push({ id: '123456789012345678', type: 1, allow: '1', deny: '0' }, { id: 'r9', type: 0, allow: '1', deny: '0' });
  raw.channels[2].bitrate = 99_999_999; raw.channels[2].slow = -5; raw.channels[2].limit = 1000;
  const t = tpl.sanitise(raw);
  assert.strictEqual(t.roles.length, 1, 'a role called @everyone and a role with a bad id are dropped');
  assert.strictEqual(BigInt(t.roles[0].permissions) & P.Administrator, 0n);
  assert.ok(BigInt(t.roles[0].permissions) & P.KickMembers, 'other permissions stay');
  assert.deepStrictEqual(t.channels[1].overwrites.map(o => o.id), ['r1'], 'no member override, no override for a role that is not in the template');
  assert.deepStrictEqual([t.channels[2].bitrate, t.channels[2].slow, t.channels[2].limit], [384_000, 0, 99]);
  assert.throws(() => tpl.sanitise(null), tpl.TemplateError);
  assert.throws(() => tpl.sanitise({ v: 2, roles: [], channels: [] }), tpl.TemplateError);
  assert.throws(() => tpl.sanitise({ v: 1, roles: [], channels: [] }), /empty/);
  assert.throws(() => tpl.sanitise({ v: 1, roles: Array.from({ length: 101 }, (_, i) => ({ id: `r${i}`, name: 'x' })), channels: [] }), /up to 100 roles/);
});

// ── capture ──
test('capturing a server drops bot roles and people, replaces ids, and never keeps Administrator', () => {
  const g = mkGuild({
    roles: [{ id: 'R1', name: 'Boss', perms: P.Administrator | P.KickMembers, position: 3 }, { id: 'R2', name: 'Member', position: 1 }, { id: 'R3', name: 'SomeBot', managed: true, position: 2 }],
    channels: [
      { id: 'K1', name: 'HOME', type: T.GuildCategory, rawPosition: 0, over: [{ id: 'G1', deny: P.ViewChannel }, { id: 'R1', allow: P.ViewChannel }, { id: 'U1', type: 1, allow: P.ViewChannel }] },
      { id: 'K2', name: 'chat', type: T.GuildText, parentId: 'K1', topic: 'hi' },
      { id: 'K3', name: 'a thread', type: T.PublicThread, parentId: 'K2' },
    ],
  });
  const t = tpl.captureLayout(g);
  assert.deepStrictEqual(t.roles.map(r => r.name), ['Member', 'Boss'], 'lowest first, the bot role is not included');
  assert.ok(t.roles.every(r => /^r\d+$/.test(r.id)) && t.channels.every(c => /^c\d+$/.test(c.id)), 'ids are local');
  assert.strictEqual(BigInt(t.roles[1].permissions) & P.Administrator, 0n);
  const home = t.channels.find(c => c.name === 'HOME');
  assert.deepStrictEqual(home.overwrites.map(o => o.id), ['@everyone', t.roles[1].id], 'the member override is gone, @everyone is named');
  assert.strictEqual(t.channels.find(c => c.name === 'chat').parent, home.id);
  assert.strictEqual(t.channels.length, 2, 'threads are not part of a layout');
  assert.ok(!JSON.stringify(t).includes('U1') && !JSON.stringify(t).includes('G1'));
});

// ── adding ──
test('adding is add-only: what exists by name is matched, never changed, and permissions point at the existing role', async () => {
  const g = mkGuild({ roles: [{ id: 'R9', name: 'Mod', perms: P.ManageMessages }], channels: [{ id: 'K9', name: 'INFO', type: T.GuildCategory }] });
  const plan = tpl.prepare(g, tiny());
  assert.deepStrictEqual([plan.add, plan.have], [{ roles: 0, channels: 2 }, { roles: 1, channels: 1 }]);
  const rules = plan.snap.channels.find(c => c.name === 'rules');
  assert.strictEqual(rules.parent, 'K9', 'the new channel goes into the category that was already there');
  assert.deepStrictEqual(rules.overwrites.map(o => o.id), ['R9'], 'and its override points at the role that was already there');
  const res = await tpl.apply(g, tiny(), { by: { tag: 'a#1' }, label: 'Tiny' });
  assert.ok(res.ok);
  assert.strictEqual(g.madeRoles.length, 0, 'the existing role is not touched');
  assert.deepStrictEqual(g.madeChannels.map(c => c.name).sort(), ['Lounge', 'rules']);
  assert.ok(g.madeChannels.every(c => /Template "Tiny" added by a#1/.test(c.reason)));
  assert.strictEqual(g.madeChannels.find(c => c.name === 'rules').parent, 'K9');
  const again = tpl.prepare(g, tiny());
  assert.deepStrictEqual(again.add, { roles: 0, channels: 0 }, 'a second run has nothing to add');
});

test('new roles are made highest first so their order holds, and channels use the new role ids', async () => {
  const g = mkGuild();
  const t = starters.STARTERS.friends.data;
  const res = await tpl.apply(g, t, { label: 'Friends' });
  assert.ok(res.ok, res.error);
  assert.deepStrictEqual(g.madeRoles.map(r => r.name), ['Admin', 'Friend'], 'Admin (higher) is made first');
  const admin = g.madeRoles.find(r => r.name === 'Admin');
  const adminChan = g.madeChannels.find(c => c.name === 'admin-chat');
  assert.ok(adminChan.permissionOverwrites.some(o => o.id === admin.id), 'the private channel lets the new Admin role in');
  assert.ok(adminChan.permissionOverwrites.some(o => o.id === 'G1'), '@everyone is this server');
  assert.strictEqual(res.made.roles, 2);
  assert.strictEqual(res.made.channels, 13);
});

test('a role Discord refuses is counted, and the channels are still made', async () => {
  const g = mkGuild(); g.failRole = 'Admin';
  const res = await tpl.apply(g, starters.STARTERS.friends.data, {});
  assert.ok(res.ok);
  assert.strictEqual(res.made.roles, 1);
  assert.ok(res.made.failed >= 1);
  const adminChan = g.madeChannels.find(c => c.name === 'admin-chat');
  assert.ok(adminChan, 'the channel is made');
  assert.ok(!adminChan.permissionOverwrites.some(o => /^r\d/.test(String(o.id))), 'with no override pointing at a role that was never made');
});

test('the bot only grants permissions it has itself', () => {
  const g = mkGuild({ bot: P.ManageRoles | P.ManageChannels | P.KickMembers });
  const plan = tpl.prepare(g, tiny());
  const mod = plan.snap.roles.find(r => r.name === 'Mod');
  assert.strictEqual(BigInt(mod.permissions), P.KickMembers, 'BanMembers is left off');
  assert.ok(plan.notes.some(n => /without the permissions I do not have/.test(n)));
  const admin = mkGuild({ bot: P.Administrator });
  assert.ok(BigInt(tpl.prepare(admin, tiny()).snap.roles[0].permissions) & P.BanMembers, 'a bot with Administrator can grant them');
});

test('announcement, stage and forum channels become ordinary ones in a server without Community', () => {
  const t = tiny(); t.channels.push({ id: 'c4', name: 'news', type: T.GuildAnnouncement, parent: 'c1', position: 2, topic: null, nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: [] }, { id: 'c5', name: 'Stage', type: T.GuildStageVoice, parent: 'c1', position: 3, topic: null, nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: [] });
  const plain = tpl.prepare(mkGuild(), t), comm = tpl.prepare(mkGuild({ community: true }), t);
  assert.deepStrictEqual([plain.snap.channels.find(c => c.name === 'news').type, plain.snap.channels.find(c => c.name === 'Stage').type], [T.GuildText, T.GuildVoice]);
  assert.ok(plain.notes.some(n => /not a Community server/.test(n)));
  assert.deepStrictEqual([comm.snap.channels.find(c => c.name === 'news').type, comm.snap.channels.find(c => c.name === 'Stage').type], [T.GuildAnnouncement, T.GuildStageVoice]);
  assert.strictEqual(plain.snap.channels.find(c => c.name === 'Lounge').bitrate, 96_000, 'a bitrate above what the server allows is brought down');
});

test('adding is refused when the bot lacks permission, or when Discord would hit its limits', async () => {
  const g = mkGuild({ bot: 0n });
  const plan = tpl.prepare(g, tiny());
  assert.strictEqual(plan.blockers.length, 2);
  const res = await tpl.apply(g, tiny(), {});
  assert.strictEqual(res.ok, false);
  assert.strictEqual(g.madeChannels.length, 0);
  const full = mkGuild({ channels: Array.from({ length: 499 }, (_, i) => ({ id: `X${i}`, name: `x${i}`, type: T.GuildText })) });
  assert.ok(tpl.prepare(full, tiny()).blockers.some(b => /Discord allows 500/.test(b)));
});

test('two imports at once into one server are not allowed', async () => {
  const g = mkGuild();
  const slow = g.channels.create; g.channels.create = async (o) => { await new Promise(r => setTimeout(r, 15)); return slow(o); };
  const first = tpl.apply(g, tiny(), {});
  assert.ok(tpl.isRunning('G1'));
  const second = await tpl.apply(g, tiny(), {});
  assert.strictEqual(second.ok, false);
  assert.match(second.error, /already being added/);
  assert.ok((await first).ok);
  assert.ok(!tpl.isRunning('G1'));
});

// ── settings ──
const R5 = '900000000000000005', K5 = '900000000000000015', K6 = '900000000000000016', T7 = '900000000000000027', T8 = '900000000000000028';
const withSettings = () => {
  const g = mkGuild({ roles: [{ id: R5, name: 'Greeter' }], channels: [{ id: K5, name: 'welcome', type: T.GuildText }, { id: K6, name: 'mod-log', type: T.GuildText }] });
  store.G1 = {
    welcomeEnabled: true, welcomeChannelId: K5, welcomeRoleIds: [R5, '999999999999999999'], welcomeCardTitle: `Rules in <#${K5}> and <@&${R5}>, hi <@123456789012345678>`,
    automod: { enabled: true, caught: 40, logChannelId: K6, exemptRoleIds: [R5], filters: { spam: { on: true } } },
    raid: { enabled: true, joins: 8, active: true, until: 123, raids: 4 },
    logChannels: { voice: K6 }, logIgnoreUserIds: ['111111111111111111'],
    tempVoice: { hubId: K5, name: "{user}'s room", rooms: { [K5]: 'U1' } },
    verifyRoleId: R5, panelMessageId: '777777777777777777', someOtherThing: 1,
  };
  return g;
};

test('captured settings: only the known groups, names instead of ids, nothing about people or the present moment', () => {
  const g = withSettings();
  const s = tpl.captureSettings(g);
  assert.deepStrictEqual(Object.keys(s.groups).sort(), ['logs', 'protection', 'tempvoice', 'welcome']);
  assert.deepStrictEqual(s.groups.welcome.welcomeChannelId, { $c: `${T.GuildText}:welcome` });
  assert.deepStrictEqual(s.groups.welcome.welcomeRoleIds, [{ $r: 'Greeter' }], 'an id that is neither a role nor a channel is dropped');
  assert.ok(!('caught' in s.groups.protection.automod) && !('active' in s.groups.protection.raid) && !('rooms' in s.groups.tempvoice.tempVoice));
  assert.strictEqual(s.groups.protection.raid.joins, 8);
  assert.ok(!('logIgnoreUserIds' in s.groups.logs));
  const flat = JSON.stringify(s);
  for (const leak of ['verifyRoleId', 'panelMessageId', 'someOtherThing', '111111111111111111', '777777777777777777', '999999999999999999']) assert.ok(!flat.includes(leak), `${leak} is not in a template`);
  assert.strictEqual(tpl.captureSettings(mkGuild({ id: 'EMPTY' })), null);
});

test('applying settings: the chosen groups only, names turned into this server\'s ids, and undo puts everything back', () => {
  const source = withSettings(), s = tpl.captureSettings(source);
  const target = mkGuild({ id: 'G2', roles: [{ id: T7, name: 'Greeter' }], channels: [{ id: T8, name: 'welcome', type: T.GuildText }] });
  store.G2 = { welcomeEnabled: false, welcomeChannelId: 'OLD', digestOn: true };
  assert.deepStrictEqual(tpl.describeSettings(target, s).map(g => [g.id, g.configured]), [['welcome', true], ['protection', false], ['logs', false], ['tempvoice', false]]);

  const res = tpl.applySettings(target, s, ['welcome', 'protection'], { name: 'Mine' });
  assert.deepStrictEqual(res.applied, ['Welcome and leave', 'Protection']);
  assert.strictEqual(store.G2.welcomeChannelId, T8);
  assert.strictEqual(store.G2.welcomeCardTitle, `Rules in <#${T8}> and <@&${T7}>, hi `, 'mentions follow the names; a person\'s mention is gone');
  assert.deepStrictEqual(store.G2.welcomeRoleIds, [T7]);
  assert.ok(!('logChannelId' in store.G2.automod), 'a channel this server does not have is left empty, never someone else\'s id');
  assert.ok(res.missed >= 1);
  assert.ok(!('logChannels' in store.G2) && !('tempVoice' in store.G2), 'groups that were not chosen are untouched');
  assert.strictEqual(store.G2.digestOn, true);

  // a second import before undoing still goes back to the very start
  tpl.applySettings(target, s, ['welcome'], { name: 'Again' });
  assert.ok(tpl.canUndoSettings('G2'));
  assert.ok(tpl.undoSettings(target).ok);
  assert.strictEqual(store.G2.welcomeChannelId, 'OLD');
  assert.strictEqual(store.G2.welcomeEnabled, false);
  for (const k of ['welcomeRoleIds', 'automod', 'raid', 'templateUndo']) assert.ok(!(k in store.G2), `${k} is gone again`);
  assert.strictEqual(store.G2.digestOn, true);
  assert.strictEqual(tpl.undoSettings(target).ok, false);
});

test('settings from another server are rebuilt: unknown groups and keys, ids as keys and odd shapes are dropped', () => {
  const s = tpl.sanitiseSettings({ v: 1, groups: {
    welcome: { welcomeEnabled: true, welcomeFoo: 1, verifyRoleId: 'x', '__proto__': { bad: 1 } },
    hax: { anything: 1 }, logs: { logChannels: { voice: { $c: '0:log' }, '123456789012345678': 'x' }, logOff: 'x'.repeat(5000) },
  } });
  assert.deepStrictEqual(Object.keys(s.groups).sort(), ['logs', 'welcome']);
  assert.deepStrictEqual(Object.keys(s.groups.welcome).sort(), ['welcomeEnabled', 'welcomeFoo'], 'welcomeFoo matches the welcome prefix; verifyRoleId does not');
  assert.deepStrictEqual(Object.keys(s.groups.logs.logChannels), ['voice']);
  assert.strictEqual(s.groups.logs.logOff.length, 4000);
  assert.strictEqual(tpl.sanitiseSettings({ v: 2 }), null);
  assert.strictEqual(tpl.sanitiseSettings({ v: 1, groups: { hax: { a: 1 } } }), null);
});

// ── saving and sharing ──
const saved = async (g, name = 'Mine', over = {}) => { const r = await tpl.save(g, { name, description: 'A test', ...over }); assert.ok(r.ok, r.error); return r.template; };

test('saving: limit, duplicate names, and settings only when asked for', async () => {
  const g = withSettings();
  const a = await saved(g, 'One');
  assert.strictEqual(a.visibility, 'private'); assert.strictEqual(a.review, 'none'); assert.strictEqual(a.settings, null, 'no settings unless asked');
  const b = await saved(g, 'Two', { withSettings: true });
  assert.ok(b.settings);
  assert.match((await tpl.save(g, { name: 'one' })).error, /already saved/);
  assert.match((await tpl.save(g, { name: '  ' })).error, /name/);
  limit = 2;
  assert.match((await tpl.save(g, { name: 'Three' })).error, /already saved 2/);
  assert.strictEqual((await tpl.list('G1')).length, 2);
  assert.strictEqual((await tpl.list('G2')).length, 0, 'another server does not see them');
  const opened = tpl.open(b);
  assert.ok(opened.layout.roles.length && opened.settings.groups.welcome);
});

test('sharing: nothing works until the owner approves, then the code works; any change sends it back to review', async () => {
  const g = mkGuild({ name: 'The Den', roles: [{ id: 'R1', name: 'Mod' }], channels: [{ id: 'K1', name: 'chat', type: T.GuildText }] });
  let t = await saved(g);
  assert.strictEqual(await tpl.byCode('ABCD-EFGH'), null);
  assert.strictEqual((await tpl.visibleTo(t.id, 'OTHER')), null, 'a private template is invisible to other servers');
  assert.ok(await tpl.visibleTo(t.id, 'G1'));

  assert.match((await tpl.share(g, t.id, { visibility: 'code', credit: 'custom', creditText: '  ' })).error, /name to show/);
  t = (await tpl.share(g, t.id, { visibility: 'library', credit: 'custom', creditText: 'Sam\'s Den' })).template;
  assert.deepStrictEqual([t.review, t.code, tpl.live(t)], ['pending', null, false]);
  assert.strictEqual(await tpl.visibleTo(t.id, 'OTHER'), null, 'pending is not shared');
  assert.deepStrictEqual((await tpl.pending()).map(x => x.id), [t.id]);

  t = (await tpl.approve(t.id, { id: 'OWNER' })).template;
  assert.match(t.code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.strictEqual((await tpl.byCode(t.code.toLowerCase().replace('-', ' '))).id, t.id, 'a code typed any way is found');
  assert.ok(await tpl.visibleTo(t.id, 'OTHER'));
  assert.strictEqual(tpl.creditOf(t), "Sam's Den");
  assert.deepStrictEqual((await tpl.library()).rows.map(x => x.id), [t.id]);
  assert.strictEqual((await tpl.pending()).length, 0);

  const code = t.code;
  t = (await tpl.rename(g, t.id, { name: 'Renamed', description: 'x' })).template;
  assert.strictEqual(t.review, 'pending');
  assert.strictEqual(await tpl.byCode(code), null, 'while it is waiting again, the code does not work');
  t = (await tpl.approve(t.id)).template; assert.strictEqual(t.code, code, 'the same code comes back');
  t = (await tpl.recapture(g, t.id, {})).template; assert.strictEqual(t.review, 'pending', 'saving the server over it sends it back too');

  t = (await tpl.reject(t.id, 'Not suitable')).template;
  assert.deepStrictEqual([t.review, t.review_note, t.code], ['rejected', 'Not suitable', null]);
  assert.strictEqual((await tpl.library()).total, 0);
  t = (await tpl.share(g, t.id, { visibility: 'private' })).template;
  assert.deepStrictEqual([t.visibility, t.review, t.code], ['private', 'none', null]);
});

test('the library is paged, most used first, and the credit can be the server, a chosen name or nothing', async () => {
  const g = mkGuild({ name: 'Server A', channels: [{ id: 'K1', name: 'chat', type: T.GuildText }] });
  limit = 15;
  const ids = [];
  for (let i = 0; i < 12; i++) {
    const t = await saved(g, `T${i}`);
    await tpl.share(g, t.id, { visibility: i === 0 ? 'code' : 'library', credit: i % 3 === 0 ? 'none' : 'server' });
    await tpl.approve(t.id); ids.push(t.id);
  }
  await tpl.bump(ids[5]); await tpl.bump(ids[5]); await tpl.bump(ids[7]);
  const p0 = await tpl.library(0), p1 = await tpl.library(1), p9 = await tpl.library(9);
  assert.strictEqual(p0.total, 11, 'the code-only one is not listed');
  assert.deepStrictEqual([p0.pages, p0.rows.length, p1.rows.length, p9.page], [2, 10, 1, 1]);
  assert.deepStrictEqual(p0.rows.slice(0, 2).map(r => r.id), [ids[5], ids[7]]);
  assert.strictEqual(tpl.creditOf(await tpl.row(ids[1])), 'Server A');
  assert.strictEqual(tpl.creditOf(await tpl.row(ids[3])), null);
  assert.ok(await tpl.remove(ids[1], { guildId: 'G1' }));
  assert.strictEqual(await tpl.remove(ids[1], { guildId: 'G1' }), false);
  assert.strictEqual(await tpl.remove(ids[2], { guildId: 'OTHER' }), false, 'a server cannot delete someone else\'s');
});

test('share codes: easy to read out, and anything else is not a code', () => {
  for (let i = 0; i < 200; i++) assert.match(tpl.newCode(), /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.strictEqual(tpl.normaliseCode('abcd efgh'), 'ABCD-EFGH');
  assert.strictEqual(tpl.normaliseCode('ABCD-EFG0'), null, '0 is never in a code');
  assert.strictEqual(tpl.normaliseCode('short'), null);
  assert.strictEqual(tpl.normaliseCode(null), null);
});
