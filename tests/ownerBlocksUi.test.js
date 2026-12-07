// The /owner screens for blocking people and servers for a set time.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { Collection } = require('discord.js');

process.env.OWNER_IDS = '111111111111111111';
const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
const audits = [];
fake('settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('guildConfig.js', { getGuildConfig: () => ({}), setGuildConfig: () => {}, listGuildIds: () => [], deleteGuildConfig: () => {} });
fake('diagnostics.js', { audit: (a) => audits.push(a), getGuildProblems: () => [], noteGuildProblem: () => {}, bump: () => {}, getCounters: () => ({}), noteError: () => {}, getLastError: () => null, getRecentErrors: () => [] });

const gc = require('../src/globalConfig');
const hub = require('../src/ownerHub');
const OWNER = { id: '111111111111111111', tag: 'owner#1' };

const guild = { id: '222222222222222222', name: 'Other server', memberCount: 40, leave: async () => {}, channels: { cache: new Collection() } };
const client = { guilds: { cache: new Collection([[guild.id, guild]]) }, user: { id: 'bot' } };
const mk = (customId, extra = {}) => {
  const i = { customId, user: OWNER, client, last: null, replied: false, deferred: false, values: extra.values || null, fields: { getTextInputValue: (k) => (extra.fields || {})[k] ?? '' },
    isModalSubmit: () => !!extra.modal, isStringSelectMenu: () => !!extra.values, isChannelSelectMenu: () => false, isButton: () => !extra.modal && !extra.values, isMessageComponent: () => !extra.modal, isFromMessage: () => true,
    update: async (v) => { i.last = v; }, reply: async (v) => { i.last = v; }, editReply: async (v) => { i.last = v; }, deferUpdate: async () => { i.deferred = true; }, showModal: async (m) => { i.modal = m; } };
  return i;
};
const text = (v) => JSON.stringify(v);
test.beforeEach(() => { gc._reset(); audits.length = 0; });

test('blocking a user for a length sets an end time and says when it ends', async () => {
  const i = mk('owner:blk_modal', { modal: true, fields: { id: '333333333333333333', length: '2 days', reason: 'spam' } });
  await hub.handleComponent(i, client);
  const entry = gc.get().blacklist.users['333333333333333333'];
  assert.ok(entry.until > Date.now() + 47 * 3_600_000 && entry.until < Date.now() + 49 * 3_600_000);
  assert.strictEqual(gc.isUserBanned('333333333333333333'), true);
  assert.match(text(i.last), /until/);
  assert.match(audits[0].action, /for a time/);
});

test('an empty length blocks until unblocked, and a length that cannot be read blocks nothing', async () => {
  await hub.handleComponent(mk('owner:blk_modal', { modal: true, fields: { id: '333333333333333333', length: '' } }), client);
  assert.strictEqual(gc.get().blacklist.users['333333333333333333'].until, undefined);
  const bad = mk('owner:blk_modal', { modal: true, fields: { id: '444444444444444444', length: 'soon' } });
  await hub.handleComponent(bad, client);
  assert.strictEqual(gc.isUserBanned('444444444444444444'), false);
  assert.match(text(bad.last), /could not read/);
  const huge = mk('owner:blk_modal', { modal: true, fields: { id: '444444444444444444', length: '400d' } });
  await hub.handleComponent(huge, client);
  assert.strictEqual(gc.isUserBanned('444444444444444444'), false);
});

test('an owner or bot admin cannot be blocked, even for a time', async () => {
  await hub.handleComponent(mk('owner:blk_modal', { modal: true, fields: { id: OWNER.id, length: '1d' } }), client);
  assert.strictEqual(gc.isUserBanned(OWNER.id), false);
});

test('blocking a server asks how long, and the choice is used when confirmed', async () => {
  const open = mk(`owner:srv_act:ban:${guild.id}`);
  await hub.handleComponent(open, client);
  assert.match(text(open.last), /For how long/);
  const nonce = [...hub._pending.keys()].pop();
  const pick = mk(`owner:srv_len:${nonce}`, { values: ['604800000'] });
  await hub.handleComponent(pick, client);
  assert.match(text(pick.last), /7 days/);
  const yes = mk(`owner:yes:${nonce}`);
  await hub.handleComponent(yes, client);
  const entry = gc.get().blacklist.guilds[guild.id];
  assert.ok(entry.until > Date.now() + 6.9 * 86_400_000);
  assert.strictEqual(gc.isGuildBanned(guild.id), true);
});

test('leaving a server has no length choice', async () => {
  const open = mk(`owner:srv_act:leave:${guild.id}`);
  await hub.handleComponent(open, client);
  assert.ok(!/For how long/.test(text(open.last)));
});

test('the block list shows when a block ends and hides ones that already ended', async () => {
  const now = Date.now();
  gc.update(s => { s.blacklist.users['555555555555555555'] = { reason: 'r', at: now, until: now + 3_600_000 }; s.blacklist.users['666666666666666666'] = { reason: 'old', at: now - 9e6, until: now - 1 }; });
  const i = mk('owner:to:blocks');
  await hub.handleComponent(i, client);
  const t = text(i.last);
  assert.match(t, /555555555555555555/); assert.match(t, /ends/);
  assert.ok(!/666666666666666666/.test(t));
});

test('the sweep lifts finished blocks and writes it down', () => {
  const now = Date.now();
  gc.update(s => { s.blacklist.users['555555555555555555'] = { at: now - 9e6, until: now - 1 }; });
  require('../src/tasks').liftBlocks();
  assert.deepStrictEqual(Object.keys(gc.get().blacklist.users), []);
  assert.match(audits[0].action, /block ended/);
});

// ── Beta controls on the Features screen ──
const featuresUi = require('../src/ownerFeatures');
const features = require('../src/features');
const press = async (customId, extra = {}) => { const i = mk(customId, extra); i.guild = extra.guild; await featuresUi.handle(i, client); return i; };

test('the Features screen shows beta features and who can use them', async () => {
  const list = await press('owner:fx_list');
  assert.match(text(list.last), /Feeds.*in beta, open to 0 servers/);
  features.setBetaGuild('feeds', guild.id, true);
  const one = await press('owner:fx_open', { values: ['feeds'] });
  assert.match(text(one.last), /Other server/);
});

test('beta can be switched on and off from the screen, and each change is recorded', async () => {
  await press('owner:fx_beta:giveaways');
  assert.ok(features.inBeta().includes('giveaways'));
  await press('owner:fx_beta:giveaways');
  assert.ok(!features.inBeta().includes('giveaways'));
  assert.strictEqual(audits.length, 2);
});

test('pasting server ids toggles them, and ids not in the pasted text are left alone', async () => {
  await press('owner:fx_bsave:feeds', { modal: true, fields: { ids: `${guild.id} and 777777777777777777` } });
  assert.deepStrictEqual(features.betaGuilds('feeds').sort(), [guild.id, '777777777777777777'].sort());
  await press('owner:fx_bsave:feeds', { modal: true, fields: { ids: guild.id } });
  assert.deepStrictEqual(features.betaGuilds('feeds'), ['777777777777777777']);
  const none = await press('owner:fx_bsave:feeds', { modal: true, fields: { ids: 'nothing here' } });
  assert.match(text(none.last), /No server IDs/);
});

test('"Add the server I am in" opens the feature there, and says so when run outside a server', async () => {
  const outside = await press('owner:fx_bhere:feeds');
  assert.match(text(outside.last), /inside the server/);
  const inside = await press('owner:fx_bhere:feeds', { guild });
  assert.ok(features.betaGuilds('feeds').includes(guild.id));
  assert.match(text(inside.last), /Other server/);
});

test('beta buttons are greyed out while the feature is not in beta', async () => {
  const one = await press('owner:fx_open', { values: ['giveaways'] });
  const rows = one.last.components.map(r => r.toJSON().components);
  const beta = rows.flat().filter(c => /fx_(bsrv|bhere)/.test(c.custom_id));
  assert.strictEqual(beta.length, 2);
  assert.ok(beta.every(c => c.disabled));
});

test('the feature list splits across menus so no menu goes past 25 options', async () => {
  const list = await press('owner:fx_list');
  const rows = list.last.components.map(r => r.toJSON().components);
  const menus = rows.flat().filter(c => c.type === 3);
  assert.ok(menus.length >= 2, 'a long list needs more than one menu');
  assert.ok(menus.every(m => m.options.length <= 25));
  assert.ok(rows.length <= 5);
  assert.strictEqual(new Set(menus.map(m => m.custom_id)).size, menus.length, 'menus need different ids');
  const total = menus.reduce((n, m) => n + m.options.length, 0);
  assert.strictEqual(total, features.LIST.length);
  const second = await press(menus[1].custom_id, { values: [menus[1].options[0].value] });
  assert.ok(second.last.embeds);
});

test('the settings screen opens for a server and its Back button returns to the server page', async () => {
  const open = mk(`owner:ss_open:${guild.id}`);
  await hub.handleComponent(open, client);
  assert.match(text(open.last), /Settings: Other server/);
  const real = hub._views.viewServer;
  hub._views.viewServer = async (g) => ({ content: `SERVER PAGE ${g.id}` });     // the server page itself needs a whole server to draw
  try {
    const back = mk(`owner:ss_back:${guild.id}`);
    await hub.handleComponent(back, client);
    assert.strictEqual(back.last.content, `SERVER PAGE ${guild.id}`);
  } finally { hub._views.viewServer = real; }
});

test('the switch-commands-off screen shows every command in menus of 25 and keeps the other menus when one is changed', async () => {
  const names = Array.from({ length: 33 }, (_, n) => `cmd${String(n).padStart(2, '0')}`);
  const cmds = new Collection([...names.map(n => [n, {}]), ['owner', {}], ['setup', {}], ['help', {}]]);
  const c = { ...client, commands: cmds };
  const open = mk('owner:x_cmds'); await hub.handleComponent(open, c);
  const menus = JSON.parse(text(open.last)).components.filter(r => (r.components || [r]).some(x => /x_cmdset/.test(x.custom_id || '')));
  assert.strictEqual(menus.length, 2, 'two menus for 33 commands');
  const all = menus.flatMap(r => r.components.flatMap(x => x.options.map(o => o.value)));
  assert.strictEqual(all.length, 33, 'nothing is hidden');
  assert.ok(menus.every(r => r.components[0].options.length <= 25));
  const a = mk('owner:x_cmdset:0', { values: ['cmd01'] }); await hub.handleComponent(a, c);
  const b = mk('owner:x_cmdset:1', { values: ['cmd30'] }); await hub.handleComponent(b, c);
  assert.deepStrictEqual([...gc.get().disabledCommands].sort(), ['cmd01', 'cmd30'], 'a change in one menu leaves the other as it was');
  const clear = mk('owner:x_cmdset:0', { values: [] }); await hub.handleComponent(clear, c);
  assert.deepStrictEqual(gc.get().disabledCommands, ['cmd30']);
});
