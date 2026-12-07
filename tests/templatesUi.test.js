// The Templates page in /setup and the review page in /owner: the screens are valid, only Administrators get in, and the flows do what they say.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const store = {};
fake('guildConfig.js', { getGuildConfig: (id) => structuredClone(store[id] || {}), setGuildConfig: (id, patch) => { store[id] = { ...(store[id] || {}), ...patch }; for (const k of Object.keys(store[id])) if (store[id][k] === undefined) delete store[id][k]; } });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('diagnostics.js', { audit: () => {} });
fake('limits.js', { of: () => 5 });

const { ChannelType: T, PermissionFlagsBits: P } = require('discord.js');
const testDb = require('./helpers/testDb');
const { mkGuild, mkInteraction } = require('./helpers/fakeGuild');
let page, owner, tpl;
test.before(async () => { await testDb.install(); tpl = require('../src/templates'); page = require('../src/setupTemplates'); owner = require('../src/ownerTemplates'); });
test.beforeEach(async () => { for (const k of Object.keys(store)) delete store[k]; page._drafts.clear(); page._attempts.clear(); await require('../src/database').run('DELETE FROM server_templates', []); });

const user = { id: 'U1', tag: 'admin#1' };
const valid = (view) => {
  assert.ok(view.components.length <= 5, 'at most five rows');
  for (const r of view.components) assert.ok(r.components.length >= 1 && r.components.length <= 5);
  JSON.stringify(view.embeds.map(e => e.toJSON())); JSON.stringify(view.components.map(r => r.toJSON()));
  for (const e of view.embeds) assert.ok((e.toJSON().description || '').length <= 4096);
  return view;
};
const ids = (view) => view.components.flatMap(r => r.components.map(c => c.toJSON().custom_id));
const text = (view) => view.embeds.map(e => `${e.toJSON().title || ''}\n${e.toJSON().description || ''}`).join('\n');
const press = async (g, customId, extra = {}) => {
  const [, , action, arg] = customId.split(':');
  const i = mkInteraction({ guild: g, customId, ...extra });
  const res = await page.handle(i, { guild: g, by: user, action, arg, client: {} });
  return { i, res };
};
const richGuild = () => mkGuild({ name: 'The Den', roles: [{ id: 'R1', name: 'Mod', perms: P.KickMembers }], channels: [{ id: 'K1', name: 'HOME', type: T.GuildCategory }, { id: 'K2', name: 'chat', type: T.GuildText, parentId: 'K1' }, { id: 'K3', name: 'Talk', type: T.GuildVoice, parentId: 'K1' }] });

test('the screens are valid, and the home screen lists the starters', async () => {
  const g = mkGuild();
  const home = valid(await page.VIEWS.templates(g, user));
  assert.ok(ids(home).includes('setup:templates:save') && ids(home).includes('setup:templates:lib:0'));
  const menu = home.components[0].components[0].toJSON();
  assert.strictEqual(menu.options.length, 5);
  for (const k of ['gaming', 'creator', 'support', 'study', 'friends']) assert.ok(menu.options.some(o => o.value === `s_${k}`));
  const one = valid(await page._views.viewOne(g, user, 's_gaming'));
  assert.match(text(one), /Adds 6 roles and 25 channels/);
  assert.match(text(one), /Roles with powerful permissions: Moderator, Admin/);
  assert.ok(!one.components.flatMap(r => r.components).find(c => c.toJSON().custom_id === 'setup:templates:add:s_gaming').toJSON().disabled);
  valid(await page._views.viewLibrary(g, 0));
});

test('only Administrators can use the page', async () => {
  const g = mkGuild();
  const { i } = await press(g, 'setup:templates:save', { admin: false });
  assert.ok(!i.modal);
  assert.match(text(i.last), /Administrator/);
  const { i: j } = await press(g, 'setup:templates:addyes:s_friends', { admin: false });
  assert.strictEqual(g.madeChannels.length, 0, 'nothing is made for someone without the permission');
  assert.match(text(j.last), /Administrator/);
});

test('adding a starter asks first, then adds it, and the result says what happened', async () => {
  const g = mkGuild();
  const { i: ask } = await press(g, 'setup:templates:add:s_friends');
  assert.match(text(valid(ask.last)), /add 2 roles and 13 channels/);
  assert.strictEqual(g.madeChannels.length, 0, 'asking changes nothing');
  const { i: done } = await press(g, 'setup:templates:addyes:s_friends');
  assert.strictEqual(g.madeRoles.length, 2);
  assert.strictEqual(g.madeChannels.length, 13);
  assert.match(text(valid(done.last)), /Added 2 roles and 13 channels/);
  const again = await page._views.viewOne(g, user, 's_friends');
  assert.match(text(again), /Nothing to add/);
  assert.ok(again.components.flatMap(r => r.components).find(c => c.toJSON().custom_id === 'setup:templates:add:s_friends').toJSON().disabled, 'nothing left to add, so the button is off');
});

test('saving this server, then its own page, rename and delete', async () => {
  const g = richGuild();
  const { i } = await press(g, 'setup:templates:savemodal', { fields: { name: 'My Den', desc: 'Where we hang out' } });
  const v = valid(i.last);
  assert.match(text(v), /Saved: 1 role · 1 category · 1 text · 1 voice/);
  assert.match(text(v), /private to this server/);
  const [saved] = await tpl.list('G1');
  assert.strictEqual(saved.name, 'My Den');
  assert.ok(ids(v).includes(`setup:templates:share:${saved.id}`) && ids(v).includes(`setup:templates:del:${saved.id}`));

  const dup = await press(g, 'setup:templates:savemodal', { fields: { name: 'my den', desc: '' } });
  assert.match(text(dup.i.last), /already saved/);

  const ren = await press(g, `setup:templates:renmodal:${saved.id}`, { fields: { name: 'The Den', desc: '' } });
  assert.match(text(ren.i.last), /Renamed/);
  const ask = await press(g, `setup:templates:del:${saved.id}`);
  assert.match(text(ask.i.last), /will be deleted/);
  assert.strictEqual((await tpl.list('G1')).length, 1, 'asking does not delete');
  await press(g, `setup:templates:delyes:${saved.id}`);
  assert.strictEqual((await tpl.list('G1')).length, 0);
});

test('bot settings are saved only when switched on, and added only when ticked, with an undo', async () => {
  const g = richGuild();
  store.G1 = { welcomeEnabled: true, welcomeChannelId: 'K2' };
  assert.match(text((await press(g, 'setup:templates:settings')).i.last), /With bot settings|Saving with bot settings: \*\*on\*\*/);
  await press(g, 'setup:templates:savemodal', { fields: { name: 'With settings', desc: '' } });
  const [t] = await tpl.list('G1');
  assert.strictEqual(t.has_settings, 1);

  const target = mkGuild({ id: 'G9', name: 'Other' });
  store.G9 = { welcomeChannelId: 'MINE' };
  const ref = `t_${t.id}`;
  // someone else's server cannot see a private template
  assert.match((await press(target, `setup:templates:open:${ref}`)).i.last.content || '', /no longer available/);

  // the same server (it can see it): tick the group, then add
  const view = valid(await page._views.viewOne(g, user, ref));
  assert.ok(ids(view).includes(`setup:templates:groups:${ref}`));
  const sel = await press(g, `setup:templates:groups:${ref}`, { values: ['welcome'] });
  assert.ok(sel.i.last);
  const before = { ...store.G1 };
  await press(g, `setup:templates:addyes:${ref}`);
  assert.ok(tpl.canUndoSettings('G1'), 'a settings import can be undone');
  const undo = await press(g, 'setup:templates:undo');
  assert.match(text(undo.i.last), /back as they were/);
  assert.deepStrictEqual(store.G1.welcomeChannelId, before.welcomeChannelId);
});

test('sharing: choose how, send for review, owner approves, another server uses the code', async () => {
  const g = richGuild();
  await press(g, 'setup:templates:savemodal', { fields: { name: 'Den layout', desc: 'A cosy one' } });
  const [t] = await tpl.list('G1');

  const s0 = valid(await (await press(g, `setup:templates:share:${t.id}`)).i.last);
  assert.match(text(s0), /Private to this server/);
  await press(g, `setup:templates:vis:${t.id}`, { values: ['library'] });
  await press(g, `setup:templates:credit:${t.id}`, { values: ['custom'] });
  const noName = await press(g, `setup:templates:send:${t.id}`);
  assert.match(text(noName.i.last), /Type the name to show/);
  await press(g, `setup:templates:namemodal:${t.id}`, { fields: { text: "Sam's Den" } });
  const sent = await press(g, `setup:templates:send:${t.id}`);
  assert.match(text(sent.i.last), /Waiting for the bot owner/);
  assert.strictEqual((await tpl.row(t.id)).review, 'pending');

  // the owner's side
  const list = valid(await owner.viewList());
  assert.match(text(list), /Waiting for review:\*\* 1/);
  const one = valid(await owner.viewOne(t.id));
  assert.match(text(one), /Den layout/); assert.match(text(one), /Sam's Den/); assert.match(text(one), /HOME/);
  const ok = mkInteraction({ guild: null, customId: `owner:tp_ok:${t.id}` });
  await owner.handle(ok);
  assert.match(text(ok.last), /Approved\. The code is/);
  const approved = await tpl.row(t.id);

  // another server uses the code
  const other = mkGuild({ id: 'G2', name: 'Newcomers' });
  const code = await press(other, 'setup:templates:codemodal', { fields: { code: approved.code.toLowerCase() } });
  assert.match(text(valid(code.i.last)), /Den layout/);
  assert.match(text(code.i.last), /Shared by \*\*Sam's Den\*\*/);
  await press(other, `setup:templates:addyes:t_${t.id}`);
  assert.strictEqual(other.madeRoles.length, 1);
  assert.strictEqual(other.madeChannels.length, 3);
  assert.strictEqual((await tpl.row(t.id)).uses, 1, 'use is counted');
  assert.match(text((await page._views.viewLibrary(other, 0))), /Den layout\*\* · by Sam's Den · added 1 time/);

  // the owner takes it down
  const down = mkInteraction({ guild: null, customId: `owner:tp_reason:${t.id}`, fields: { why: 'Not for the library' } });
  await owner.handle(down);
  assert.strictEqual(await tpl.byCode(approved.code), null);
  assert.match(text(await page._views.viewShare(g, user, t.id)), /Not approved: Not for the library/);
});

test('a wrong share code says so, and guessing is limited', async () => {
  const g = mkGuild();
  const wrong = await press(g, 'setup:templates:codemodal', { fields: { code: 'ABCD-EFGH' } });
  assert.match(text(wrong.i.last), /No shared template has that code/);
  for (let i = 0; i < 5; i++) await press(g, 'setup:templates:codemodal', { fields: { code: 'ABCD-EFGH' } });
  const blocked = await press(g, 'setup:templates:codemodal', { fields: { code: 'ABCD-EFGH' } });
  assert.match(text(blocked.i.last), /Too many tries/);
});
