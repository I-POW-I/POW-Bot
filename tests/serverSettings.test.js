// A server's saved settings from /owner: reading, changing, resetting and undoing.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { Collection, ChannelType } = require('discord.js');
const testDb = require('./helpers/testDb');

process.env.OWNER_IDS = '111111111111111111';
const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
const audits = [];
fake('settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('diagnostics.js', { audit: (a) => audits.push(a), addBreadcrumb: () => {} });

let db, ss, gc, guildConfig, ui, access;
test.before(async () => {
  db = await testDb.install();
  ss = require('../src/serverSettings'); gc = require('../src/globalConfig'); guildConfig = require('../src/guildConfig');
  ui = require('../src/ownerSettings'); access = require('../src/access');
});

const OWNER = { id: '111111111111111111', tag: 'owner#1' };
const G = '800000000000000001', H = '800000000000000002';
const CH = (id, name, ok = true) => ({ id, name, type: ChannelType.GuildText, rawPosition: Number(id.slice(-2)), permissionsFor: () => ({ has: () => ok }) });
const ROLE = (id, name, o = {}) => ({ id, name, managed: false, position: Number(id.slice(-2)), editable: true, permissions: { has: () => !!o.powerful }, comparePositionTo: () => -1, toString: () => `<@&${id}>`, ...o });
function mkGuild(id = G) {
  const channels = new Collection([['900000000000000011', CH('900000000000000011', 'general')], ['900000000000000012', CH('900000000000000012', 'welcome')], ['900000000000000013', CH('900000000000000013', 'locked', false)]]);
  const roles = new Collection([[id, ROLE(id, '@everyone')], ['700000000000000021', ROLE('700000000000000021', 'Birthday')], ['700000000000000022', ROLE('700000000000000022', 'Admins', { powerful: true })], ['700000000000000023', ROLE('700000000000000023', 'SomeBot', { managed: true })]]);
  return { id, name: id === G ? 'First' : 'Second', channels: { cache: channels }, roles: { cache: roles }, members: { me: { roles: { highest: {} } } } };
}
const guild = mkGuild(), other = mkGuild(H);
const text = (v) => JSON.stringify(v);
const count = async (sql, p = []) => Number((await db.api.selectOne(sql, p)).n);

test.beforeEach(async () => {
  audits.length = 0; gc._reset(); guildConfig._reset();
  for (const t of ['autoposts', 'custom_replies', 'giveaway_templates', 'streamer_subscriptions', 'game_subscriptions', 'feed_subscriptions', 'vc_sessions', 'birthdays', 'suggestions', 'mod_cases']) await db.api.run(`DELETE FROM ${t}`);
});

async function seed() {
  const { run } = db.api;
  guildConfig.setGuildConfig(G, {
    welcomeChannelId: '900000000000000012', welcomeEnabled: true, leaveEnabled: false, welcomeRoleIds: ['700000000000000021'], birthdayHour: 10, verifyMode: 'captcha', verifyMessageId: '5',
    raid: { threshold: 5, active: true, until: 99, startedBy: 'x' }, automod: { on: true, caught: 4 }, tempVoice: { prefix: 'Room', rooms: { a: 1 } },
    stats: { joinedAt: 'then', reconnectCount: 2 }, lastChannelId: '900000000000000011', lockdown: { on: true }, digestLast: 'x', mysterySetting: 7,
  });
  guildConfig.setGuildConfig(H, { welcomeChannelId: '900000000000000012', birthdayHour: 4 });
  await run('INSERT INTO autoposts (id, guild_id, channel_id, name, kind, created_by) VALUES (1, ?, ?, ?, ?, ?)', [G, 'c', 'daily', 'daily', 'u']);
  await run('INSERT INTO autoposts (id, guild_id, channel_id, name, kind, created_by) VALUES (2, ?, ?, ?, ?, ?)', [H, 'c', 'daily', 'daily', 'u']);
  await run('INSERT INTO custom_replies (id, guild_id, kind, trigger, reply) VALUES (1, ?, ?, ?, ?)', [G, 'word', 'hi', 'hello']);
  await run('INSERT INTO feed_subscriptions (id, guild_id, kind, target, channel_id, created_at) VALUES (1, ?, ?, ?, ?, 1)', [G, 'rss', 'https://x', 'c']);
  await run('INSERT INTO streamer_subscriptions (id, guild_id, platform, username, discord_channel_id) VALUES (1, ?, ?, ?, ?)', [G, 'twitch', 'abc', 'c']);
  await run('INSERT INTO vc_sessions (user_id, guild_id, channel_id, channel_name, joined_at) VALUES (?, ?, ?, ?, 1)', ['u1', G, 'c', 'Lobby']);
  await run('INSERT INTO birthdays (guild_id, user_id, month, day, created_at) VALUES (?, ?, 1, 1, 1)', [G, 'u1']);
  await run('INSERT INTO mod_cases (guild_id, number, user_id, action, created_at) VALUES (?, 1, ?, ?, 1)', [G, 'u1', 'warn']);
}

// ── Areas ──

test('every saved setting belongs to exactly one area, and a name nobody claims lands in Other', () => {
  const keys = ['welcomeChannelId', 'leaveEnabled', 'birthdayHour', 'verifyMode', 'raidThreshold', 'raid', 'logRoutes', 'digestOn', 'tempVoice', 'suggestOn', 'accent', 'panelChannelId', 'nukeLevel', 'onboardRules', 'mysterySetting'];
  const want = { welcomeChannelId: 'welcome', leaveEnabled: 'welcome', birthdayHour: 'birthdays', verifyMode: 'verify', raidThreshold: 'verify', raid: 'protection', logRoutes: 'logs', digestOn: 'digest', tempVoice: 'tempvoice', suggestOn: 'community', accent: 'look', panelChannelId: 'basics', nukeLevel: 'protection', onboardRules: 'onboarding', mysterySetting: 'other' };
  for (const k of keys) assert.strictEqual(ss.areaOf(k), want[k], k);
  guildConfig.setGuildConfig(G, Object.fromEntries(keys.map(k => [k, 1])));
  const by = ss.byArea(G); let total = 0;
  for (const a of Object.values(by)) total += Object.keys(a).length;
  assert.strictEqual(total, keys.length);
});

test('things that describe right now are never listed as settings', async () => {
  await seed();
  const all = Object.values(ss.byArea(G)).flatMap(a => Object.keys(a));
  for (const k of ss.RUNTIME_KEYS) assert.ok(!all.includes(k), k);
  assert.ok(all.includes('mysterySetting'));
});

test('every setting that can be changed from /owner is in an area, and its label is not a raw key name', () => {
  for (const k of Object.keys(ss.FIELDS)) { assert.ok(ss.AREAS.some(a => a.key === ss.areaOf(k)), k); assert.ok(/^[A-Z]/.test(ss.labelOf(k)) && !/[a-z][A-Z]/.test(ss.labelOf(k)), `${k} → ${ss.labelOf(k)}`); }
});

test('settings read as words, with channel and role names from that server', async () => {
  await seed();
  const groups = await ss.describe(guild);
  const welcome = groups.find(g => g.area === 'welcome');
  assert.ok(welcome.lines.some(l => l.label === 'Welcome channel' && l.text === '#welcome'));
  assert.ok(welcome.lines.some(l => l.label === 'Leave posts' && l.text === 'off'));
  assert.ok(welcome.lines.some(l => l.label === 'Roles given on join' && l.text === '@Birthday'));
  assert.ok(groups.find(g => g.area === 'birthdays').lines.some(l => l.text === '10:00'));
  assert.ok(groups.find(g => g.area === 'verify').lines.some(l => l.text === 'Human check'));
  assert.strictEqual(ss.say(guild, 'welcomeChannelId', '900000000000000099'), 'something that no longer exists');
  assert.ok(groups.find(g => g.area === 'community').tables.some(t => t.name === 'autoposts' && t.rows === 1));
  assert.ok(groups.find(g => g.area === 'alerts').tables.length === 2);
});

// ── Changing one setting ──

test('a channel must be one this server has and the bot can post in', () => {
  assert.strictEqual(ss.setField(guild, 'announceChannelId', '900000000000000013', OWNER).ok, false, 'a channel the bot cannot post in');
  assert.strictEqual(ss.setField(guild, 'announceChannelId', '999999999999999999', OWNER).ok, false, 'a channel that is not in this server');
  assert.strictEqual(ss.setField(guild, 'announceChannelId', 'abc', OWNER).ok, false);
  const ok = ss.setField(guild, 'welcomeChannelId', '900000000000000011', OWNER);
  assert.ok(ok.ok);
  const cfg = guildConfig.getGuildConfig(G);
  assert.strictEqual(cfg.welcomeChannelId, '900000000000000011');
  assert.strictEqual(cfg.welcomeEnabled, true, 'setting the channel turns welcome on, the same as /setup');
  assert.ok(audits.some(a => a.action === 'Owner: changed a server setting' && /Welcome channel/.test(a.details)));
  assert.strictEqual(ss.setField(guild, 'welcomeChannelId', null, OWNER).ok, true);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeChannelId, null);
});

test('roles the bot hands out go through the same safety check as /setup', () => {
  assert.strictEqual(ss.setField(guild, 'birthdayRoleId', '700000000000000022', OWNER).ok, false, 'a powerful role');
  assert.strictEqual(ss.setField(guild, 'birthdayRoleId', '700000000000000023', OWNER).ok, false, 'a bot role');
  assert.strictEqual(ss.setField(guild, 'birthdayRoleId', G, OWNER).ok, false, '@everyone');
  assert.ok(ss.setField(guild, 'birthdayRoleId', '700000000000000021', OWNER).ok);
  assert.strictEqual(guildConfig.getGuildConfig(G).birthdayRoleOn, true);
  assert.ok(ss.setField(guild, 'birthdayRoleId', null, OWNER).ok);
  assert.strictEqual(guildConfig.getGuildConfig(G).birthdayRoleOn, false);
  assert.ok(ss.setField(guild, 'botControlRoleId', '700000000000000022', OWNER).ok, 'a control role may have powerful permissions');
  assert.ok(!ss.pickableRoles(guild, 'birthdayRoleId').some(r => r.name === 'Admins'));
  assert.ok(ss.pickableRoles(guild, 'botControlRoleId').some(r => r.name === 'Admins'));
});

test('numbers and choices keep to the ranges /setup uses', () => {
  assert.ok(ss.setField(guild, 'digestHour', '23', OWNER).ok);
  assert.strictEqual(ss.setField(guild, 'digestHour', '24', OWNER).ok, false);
  assert.strictEqual(ss.setField(guild, 'digestHour', 'noon', OWNER).ok, false);
  assert.strictEqual(ss.setField(guild, 'raidThreshold', '2', OWNER).ok, false);
  assert.ok(ss.setField(guild, 'raidThreshold', '100', OWNER).ok);
  assert.strictEqual(ss.setField(guild, 'verifyKickMinutes', '5', OWNER).ok, false, '1 to 9 minutes is not allowed');
  assert.ok(ss.setField(guild, 'verifyKickMinutes', '10', OWNER).ok);
  assert.ok(guildConfig.getGuildConfig(G).verifyEnabledAt > 0, 'turning auto-remove on records when, as /setup does');
  assert.ok(ss.setField(guild, 'verifyMinAccountDays', '365', OWNER).ok);
  assert.strictEqual(ss.setField(guild, 'verifyMinAccountDays', '366', OWNER).ok, false);
  assert.ok(ss.setField(guild, 'verifyMode', 'captcha', OWNER).ok);
  assert.strictEqual(ss.setField(guild, 'verifyMode', 'carrier pigeon', OWNER).ok, false);
  assert.ok(ss.setField(guild, 'digestDay', '6', OWNER).ok);
  assert.strictEqual(guildConfig.getGuildConfig(G).digestDay, 6, 'a day is saved as a number');
  assert.ok(ss.setField(guild, 'panelRepostMinutes', '15', OWNER).ok);
  assert.strictEqual(ss.setField(guild, 'panelRepostMinutes', '7', OWNER).ok, false);
});

test('a switch shows the real state when nothing was ever saved, and flips it', () => {
  assert.strictEqual(ss.current(G, 'welcomeEnabled'), true, 'welcome posts are on unless switched off');
  assert.strictEqual(ss.current(G, 'suggestOn'), false);
  assert.ok(ss.setField(guild, 'welcomeEnabled', false, OWNER).ok);
  assert.strictEqual(ss.current(G, 'welcomeEnabled'), false);
  assert.strictEqual(ss.setField(guild, 'welcomeEnabled', 'yes', OWNER).ok, false, 'a switch is only on or off');
});

test('settings that need /setup cannot be changed from here', () => {
  for (const k of ['logRoutes', 'raid', 'verifyMessageId', 'onboardRules', 'mysterySetting']) assert.strictEqual(ss.setField(guild, k, 'x', OWNER).ok, false, k);
});

// ── Reset and undo ──

test('resetting one area removes only that area, keeps what is happening now, and leaves members alone', async () => {
  await seed();
  const r = await ss.resetArea(guild, 'welcome', OWNER);
  assert.ok(r.ok);
  const cfg = guildConfig.getGuildConfig(G);
  assert.strictEqual(cfg.welcomeChannelId, undefined); assert.strictEqual(cfg.welcomeRoleIds, undefined);
  assert.strictEqual(cfg.birthdayHour, 10, 'another area is untouched');
  assert.deepStrictEqual(cfg.stats, { joinedAt: 'then', reconnectCount: 2 });
  assert.deepStrictEqual(cfg.lockdown, { on: true });
  assert.strictEqual(guildConfig.getGuildConfig(H).welcomeChannelId, '900000000000000012', 'another server is untouched');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ?', [G]), 1, 'welcome does not own the automatic posts');
  assert.ok(audits.some(a => a.action === 'Owner: reset server settings'));
});

test('resetting the whole server clears settings and watch lists but never members\' data', async () => {
  await seed();
  const r = await ss.resetAll(guild, OWNER);
  assert.ok(r.ok);
  const cfg = guildConfig.getGuildConfig(G);
  assert.deepStrictEqual(Object.keys(cfg).sort(), ['automod', 'digestLast', 'lastChannelId', 'lockdown', 'raid', 'stats', 'tempVoice'], 'only what describes right now is left');
  assert.deepStrictEqual(cfg.raid, { active: true, until: 99, startedBy: 'x' }, 'a raid in progress is not cut off');
  for (const t of ['autoposts', 'custom_replies', 'feed_subscriptions', 'streamer_subscriptions']) assert.strictEqual(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE guild_id = ?`, [G]), 0, t);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ?', [H]), 1, 'another server keeps its posts');
  for (const t of ['vc_sessions', 'birthdays', 'mod_cases']) assert.strictEqual(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE guild_id = ?`, [G]), 1, `${t} is member data`);
});

test('the parts of protection that describe right now survive a reset', async () => {
  await seed();
  await ss.resetArea(guild, 'protection', OWNER);
  const cfg = guildConfig.getGuildConfig(G);
  assert.deepStrictEqual(cfg.raid, { active: true, until: 99, startedBy: 'x' }, 'a raid in progress keeps its state');
  assert.deepStrictEqual(cfg.automod, { caught: 4 });
  await ss.resetArea(guild, 'tempvoice', OWNER);
  assert.deepStrictEqual(guildConfig.getGuildConfig(G).tempVoice, { rooms: { a: 1 } }, 'open rooms stay');
});

test('undo puts the settings and the lists back, ids included, and can only be used once', async () => {
  await seed();
  const before = guildConfig.getGuildConfig(G);
  const r = await ss.resetAll(guild, OWNER);
  assert.strictEqual(ss.undoable(G).length, 1);
  const u = await ss.undo(guild, r.id, OWNER);
  assert.ok(u.ok);
  assert.deepStrictEqual(guildConfig.getGuildConfig(G), before);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND id = 1', [G]), 1, 'the same id');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM feed_subscriptions WHERE guild_id = ?', [G]), 1);
  assert.strictEqual(ss.undoable(G).length, 0);
  assert.strictEqual((await ss.undo(guild, r.id, OWNER)).ok, false);
});

test('undo gives a returning row a new id when its old id was taken meanwhile', async () => {
  await seed();
  const r = await ss.resetArea(guild, 'community', OWNER);
  await db.api.run('INSERT INTO autoposts (id, guild_id, channel_id, name, kind) VALUES (1, ?, ?, ?, ?)', [H, 'c', 'taken', 'daily']);
  assert.ok((await ss.undo(guild, r.id, OWNER)).ok);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ?', [G]), 1);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND name = ?', [H, 'taken']), 1, 'the other server\'s row is left alone');
});

test('a reset can be undone for 7 days and not after, and only the latest three are kept', async () => {
  await seed();
  const r = await ss.resetArea(guild, 'welcome', OWNER);
  assert.strictEqual(ss.undoable(G, Date.now() + 6 * 86_400_000).length, 1);
  assert.strictEqual(ss.undoable(G, Date.now() + 8 * 86_400_000).length, 0, 'after 7 days it is gone');
  assert.strictEqual((await ss.undo(guild, r.id, OWNER)).ok, false);
  for (let i = 0; i < 5; i++) { guildConfig.setGuildConfig(G, { welcomeChannelId: '900000000000000011' }); await ss.resetArea(guild, 'welcome', OWNER); }
  assert.strictEqual(ss.undoable(G).length, 3);
});

test('resetting something that is not there says so and keeps no empty undo', async () => {
  const r = await ss.resetArea(guild, 'welcome', OWNER);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(ss.undoable(G).length, 0);
  assert.strictEqual((await ss.resetArea(guild, 'nope', OWNER)).ok, false);
});

test('undo of a protection reset keeps the current raid state rather than the old one', async () => {
  await seed();
  const r = await ss.resetArea(guild, 'protection', OWNER);
  guildConfig.setGuildConfig(G, { raid: { active: false, until: 5 } });
  await ss.undo(guild, r.id, OWNER);
  assert.strictEqual(guildConfig.getGuildConfig(G).raid.active, false, 'what is happening now wins');
  assert.strictEqual(guildConfig.getGuildConfig(G).raid.threshold, 5, 'the saved choice comes back');
});

test('a reset too large to keep an undo copy for is refused before anything changes', async () => {
  await seed();
  guildConfig.setGuildConfig(G, { mysterySetting: 'x'.repeat(950_000) });
  const r = await ss.resetAll(guild, OWNER);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /too much/);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeEnabled, true);
});

test('both reset and undo are in the change list, with who did it', async () => {
  await seed();
  const r = await ss.resetArea(guild, 'welcome', OWNER);
  await ss.undo(guild, r.id, OWNER);
  assert.deepStrictEqual(audits.map(a => a.action), ['Owner: reset server settings', 'Owner: undid a settings reset']);
  assert.ok(audits.every(a => a.actor === OWNER && a.guild === guild));
});

// ── The screens ──

const mk = (customId, extra = {}) => {
  const i = { customId, user: OWNER, last: null, replied: false, deferred: false, values: extra.values || null, fields: { getTextInputValue: (k) => (extra.fields || {})[k] ?? '' },
    isModalSubmit: () => !!extra.modal, isStringSelectMenu: () => !!extra.values, isButton: () => !extra.modal && !extra.values,
    update: async (v) => { i.last = v; }, editReply: async (v) => { i.last = v; }, deferUpdate: async () => { i.deferred = true; }, showModal: async (m) => { i.modal = m; } };
  return i;
};
const client = { guilds: { cache: new Collection([[G, guild], [H, other]]) } };
const press = async (id, extra) => { const i = mk(id, extra); const done = await ui.handle(i, client); assert.ok(done, `${id} was not handled`); return i; };
const comps = (i) => i.last.components.map(r => r.toJSON().components).flat();

test('the settings screen lists the areas that hold something and offers every area that can be changed', async () => {
  await seed();
  const i = await press(`owner:ss_open:${G}`);
  assert.match(text(i.last), /Welcome and leave/); assert.match(text(i.last), /Alerts and feeds/); assert.match(text(i.last), /Other/);
  const menu = comps(i).find(c => c.type === 3);
  assert.ok(menu.options.length >= 8 && menu.options.length <= 25);
  assert.ok(comps(i).every(c => c.custom_id.length <= 100));
});

test('an area shows its settings in words and lets you pick one to change', async () => {
  await seed();
  const i = await press(`owner:ss_area:${G}`, { values: ['welcome'] });
  assert.match(text(i.last), /Welcome channel/); assert.match(text(i.last), /#welcome/);
  const menu = comps(i).find(c => c.type === 3);
  assert.ok(menu.options.some(o => o.value === 'welcomeDm'), 'a setting that is not saved can still be set');
});

test('changing a channel shows only this server\'s channels the bot can post in, and saves the choice', async () => {
  await seed();
  const field = await press(`owner:ss_field:${G}:welcome`, { values: ['welcomeChannelId'] });
  const menu = comps(field).find(c => c.type === 3);
  assert.deepStrictEqual(menu.options.map(o => o.label).filter(l => l !== 'Not set (clear it)').sort(), ['#general', '#welcome']);
  const set = await press(`owner:ss_set:${G}:welcomeChannelId`, { values: ['900000000000000011'] });
  assert.match(text(set.last), /Saved/);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeChannelId, '900000000000000011');
  await press(`owner:ss_set:${G}:welcomeChannelId`, { values: ['__none'] });
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeChannelId, null);
});

test('a channel from another server cannot be saved by typing its ID', async () => {
  const i = await press(`owner:ss_idsave:${G}:announceChannelId`, { modal: true, fields: { id: '999999999999999999' } });
  assert.match(text(i.last), /cannot post in that channel/);
  assert.strictEqual(guildConfig.getGuildConfig(G).announceChannelId, undefined);
});

test('switches, numbers and choices work from the screen', async () => {
  const tog = await press(`owner:ss_tog:${G}:welcomeEnabled`);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeEnabled, false);
  assert.match(text(tog.last), /Turn on/);
  await press(`owner:ss_tog:${G}:welcomeEnabled`);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeEnabled, true);
  const ask = await press(`owner:ss_numask:${G}:digestHour`);
  assert.match(text(ask.modal.toJSON()), /0 to 23/);
  const bad = await press(`owner:ss_numsave:${G}:digestHour`, { modal: true, fields: { n: '40' } });
  assert.match(text(bad.last), /whole number from 0 to 23/);
  await press(`owner:ss_numsave:${G}:digestHour`, { modal: true, fields: { n: '7' } });
  assert.strictEqual(guildConfig.getGuildConfig(G).digestHour, 7);
  await press(`owner:ss_set:${G}:verifyMode`, { values: ['captcha'] });
  assert.strictEqual(guildConfig.getGuildConfig(G).verifyMode, 'captcha');
});

test('reset asks first, says what goes and what stays, then does it and offers an undo', async () => {
  await seed();
  const ask = await press(`owner:ss_resetask:${G}:__all`);
  assert.match(text(ask.last), /does \*\*not\*\* touch/); assert.match(text(ask.last), /undo it for 7 days/);
  assert.ok(guildConfig.getGuildConfig(G).welcomeEnabled !== undefined, 'asking changes nothing');
  const done = await press(`owner:ss_resetyes:${G}:__all`);
  assert.match(text(done.last), /Reset done/);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeEnabled, undefined);
  const list = await press(`owner:ss_undos:${G}`);
  const pick = comps(list).find(c => c.type === 3);
  const confirm = await press(`owner:ss_undopick:${G}`, { values: [pick.options[0].value] });
  assert.match(text(confirm.last), /Undo .{0,2}Everything/);
  const back = await press(`owner:ss_undoyes:${G}:${pick.options[0].value}`);
  assert.match(text(back.last), /Put back/);
  assert.strictEqual(guildConfig.getGuildConfig(G).welcomeEnabled, true);
});

test('a server the bot has left gets a clear message, and the settings screens have their own permission', async () => {
  const i = mk('owner:ss_open:123456789012345678'); await ui.handle(i, client);
  assert.match(text(i.last), /not in that server/);
  assert.strictEqual(access.needs(`owner:ss_open:${G}`), 'server_settings');
  assert.strictEqual(access.CAPS.find(c => c.key === 'server_settings').admin, false);
  assert.strictEqual(access.allows('222222222222222222', `owner:ss_open:${G}`), false);
});

test('an ability in the second Access menu can be switched like the first', async () => {
  const last = access.CAPS[access.CAPS.length - 1].key, before = access.adminAllowed(last);
  const i = { customId: 'owner:acc_toggle2', user: OWNER, values: [last], isStringSelectMenu: () => true, update: async (v) => { i.last = v; } };
  assert.ok(await require('../src/ownerAccess').handle(i));
  assert.strictEqual(access.adminAllowed(last), !before);
});
