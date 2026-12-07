// Announcements that are scheduled instead of sent now, and the change-list export.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { Collection, ChannelType } = require('discord.js');

process.env.OWNER_IDS = '111111111111111111';
const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
const audits = [];
fake('settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
const cfgs = {};
fake('guildConfig.js', { getGuildConfig: (id) => cfgs[id] || {}, setGuildConfig: () => {}, listGuildIds: () => [], deleteGuildConfig: () => {} });
fake('diagnostics.js', { audit: (a) => audits.push(a), addBreadcrumb: () => {}, getGuildProblems: () => [], noteGuildProblem: () => {}, bump: () => {}, getCounters: () => ({}), noteError: () => {} });
const recorded = [];
const announcements = require('../src/announcements');
announcements.record = async (r) => { recorded.push(r); };

const gc = require('../src/globalConfig');
const tasks = require('../src/tasks');
const ann = require('../src/ownerAnnounce');
const ownerTasks = require('../src/ownerTasks');
const ownerAudit = require('../src/ownerAudit');
const access = require('../src/access');

const OWNER = { id: '111111111111111111', tag: 'owner#1' };
const ADMIN = { id: '999999999999999999', tag: 'admin#1' };

/** A server with one text channel the bot can post in; `posts` collects what was sent. */
function mkGuild(id, name, { canSend = true } = {}) {
  const posts = [];
  const channel = { id: `${id}1`, name: 'news', type: ChannelType.GuildText, rawPosition: 0, permissionsFor: () => ({ has: () => canSend }), send: async (p) => { posts.push(p); } };
  const channels = new Collection([[channel.id, channel]]);
  cfgs[id] = { announceChannelId: channel.id };
  return { id, name, memberCount: 10, channels: { cache: channels }, members: { me: {} }, systemChannel: null, posts, channel };
}
const mkClient = (...guilds) => ({ guilds: { cache: new Collection(guilds.map(g => [g.id, g])) }, user: { id: 'bot' } });
const mk = (customId, user = OWNER, extra = {}) => {
  const i = { customId, user, last: null, replied: false, deferred: false, values: extra.values || null,
    fields: { getTextInputValue: (k) => (extra.fields || {})[k] ?? '' },
    isModalSubmit: () => !!extra.modal, isStringSelectMenu: () => !!extra.values, isButton: () => !extra.modal && !extra.values, isMessageComponent: () => !extra.modal, isFromMessage: () => true,
    update: async (v) => { i.last = v; }, reply: async (v) => { i.last = v; }, editReply: async (v) => { i.last = v; }, deferUpdate: async () => { i.deferred = true; }, showModal: async (m) => { i.modal = m; } };
  return i;
};
const text = (v) => JSON.stringify(v);

/** Start a plain announcement, choose servers, and give back the draft id. */
async function draftFor(client, user, guilds) {
  const open = mk('owner:ann_modal:plain:new', user, { modal: true, fields: { title: 'Maintenance', body: 'Back at nine.' } });
  await ann.handle(open, client);
  const id = [...ann._drafts.keys()].pop();
  for (const g of guilds) ann._drafts.get(id).selected.add(g.id);
  return id;
}
const schedule = (id, client, user, fields) => ann.handle(mk(`owner:ann_schedmodal:${id}`, user, { modal: true, fields }), client);

test.beforeEach(() => { gc._reset(); audits.length = 0; recorded.length = 0; ann._drafts.clear(); });

test('scheduling stores the announcement and the servers in a task, and closes the draft', async () => {
  const a = mkGuild('200000000000000001', 'A'), b = mkGuild('200000000000000002', 'B'), client = mkClient(a, b);
  const id = await draftFor(client, OWNER, [a, b]);
  const i = mk(`owner:ann_schedmodal:${id}`, OWNER, { modal: true, fields: { kind: 'daily', time: '09:30' } });
  await ann.handle(i, client);
  const [t] = tasks.all();
  assert.strictEqual(t.type, 'announce');
  assert.strictEqual(t.schedule.kind, 'daily');
  assert.deepStrictEqual(t.data.guildIds.sort(), [a.id, b.id]);
  assert.strictEqual(t.data.title, 'Maintenance');
  assert.ok(!ann._drafts.has(id));
  assert.match(text(i.last), /Scheduled/);
  assert.match(text(i.last), /2 server/);
  assert.ok(audits.some(x => x.action === 'Scheduled task added' && /Announcement: Maintenance/.test(x.details)));
  assert.strictEqual(a.posts.length, 0, 'scheduling must not post anything');
});

test('the Schedule button opens the form', async () => {
  const a = mkGuild('200000000000000001', 'A'), client = mkClient(a);
  const id = await draftFor(client, OWNER, [a]);
  const i = mk(`owner:ann_sched:${id}`);
  await ann.handle(i, client);
  assert.match(text(i.modal.toJSON()), /Schedule this announcement/);
});

test('a bad choice or time keeps the draft and says what is wrong', async () => {
  const a = mkGuild('200000000000000001', 'A'), client = mkClient(a);
  const id = await draftFor(client, OWNER, [a]);
  const kind = mk(`owner:ann_schedmodal:${id}`, OWNER, { modal: true, fields: { kind: 'monthly', time: '09:00' } });
  await ann.handle(kind, client);
  assert.match(text(kind.last), /once, daily or weekly/);
  const time = mk(`owner:ann_schedmodal:${id}`, OWNER, { modal: true, fields: { kind: 'daily', time: '9am' } });
  await ann.handle(time, client);
  assert.match(text(time.last), /03:30|24-hour/);
  const past = mk(`owner:ann_schedmodal:${id}`, OWNER, { modal: true, fields: { kind: 'once', time: '09:00', date: '2020-01-01' } });
  await ann.handle(past, client);
  assert.match(text(past.last), /already passed/);
  assert.strictEqual(tasks.all().length, 0);
  assert.ok(ann._drafts.has(id), 'the draft is still there to fix');
});

test('only the owner can schedule', async () => {
  const a = mkGuild('200000000000000001', 'A'), client = mkClient(a);
  const id = await draftFor(client, ADMIN, [a]);
  const i = mk(`owner:ann_schedmodal:${id}`, ADMIN, { modal: true, fields: { kind: 'daily', time: '09:00' } });
  await ann.handle(i, client);
  assert.match(text(i.last), /Only the bot owner/);
  assert.strictEqual(tasks.all().length, 0);
  const press = mk(`owner:ann_sched:${id}`, ADMIN);
  await ann.handle(press, client);
  assert.strictEqual(press.modal, undefined);
});

test('when it is due the announcement is posted, remembered, and the task says so', async () => {
  const a = mkGuild('200000000000000001', 'A'), b = mkGuild('200000000000000002', 'B'), client = mkClient(a, b);
  const id = await draftFor(client, OWNER, [a, b]);
  ann._drafts.get(id).overrides.set(a.id, a.channel.id);
  await schedule(id, client, OWNER, { kind: 'daily', time: '09:30' });
  const [t] = tasks.all();
  const r = await tasks.runTask(t.id, client, 'run by hand');
  assert.strictEqual(r.ok, true);
  assert.match(r.text, /Posted in 2 server/);
  assert.strictEqual(a.posts.length, 1);
  assert.strictEqual(b.posts.length, 1);
  assert.match(a.posts[0].content, /Back at nine/);
  assert.strictEqual(recorded.length, 1);
  assert.strictEqual(recorded[0].servers, 2);
  assert.ok(audits.some(x => x.action === 'Scheduled announcement sent'));
  assert.strictEqual(gc.get().announce.lastChannels[a.id], a.channel.id);
});

test('a server that left, was blocked, or cannot be posted in is skipped, and the result says how many', async () => {
  const a = mkGuild('200000000000000001', 'A'), b = mkGuild('200000000000000002', 'B'), c = mkGuild('200000000000000003', 'C', { canSend: false }), d = mkGuild('200000000000000004', 'D');
  const client = mkClient(a, b, c, d);
  const id = await draftFor(client, OWNER, [a, b, c, d]);
  await schedule(id, client, OWNER, { kind: 'weekly', time: '09:30', day: 'Mon' });
  const [t] = tasks.all();
  client.guilds.cache.delete(b.id);                               // the bot left
  gc.update(s => { s.blacklist.guilds[d.id] = { at: Date.now() }; });   // blocked since
  const r = await tasks.runTask(t.id, client);
  assert.strictEqual(r.ok, true);
  assert.match(r.text, /Posted in 1 server/);
  assert.match(r.text, /2 left or blocked/);
  assert.strictEqual(c.posts.length, 0);
  assert.strictEqual(a.posts.length, 1);
  assert.strictEqual(d.posts.length, 0);
});

test('if nobody can receive it the task shows as failed instead of done', async () => {
  const a = mkGuild('200000000000000001', 'A'), client = mkClient(a);
  const id = await draftFor(client, OWNER, [a]);
  await schedule(id, client, OWNER, { kind: 'daily', time: '09:30' });
  const [t] = tasks.all();
  client.guilds.cache.clear();
  const r = await tasks.runTask(t.id, client);
  assert.strictEqual(r.ok, false);
  assert.match(r.text, /Nobody received it/);
  assert.strictEqual(tasks.find(t.id).lastResult.ok, false);
});

test('a one-off announcement runs once when its time comes, then stops', async () => {
  const a = mkGuild('200000000000000001', 'A'), client = mkClient(a);
  const id = await draftFor(client, OWNER, [a]);
  await schedule(id, client, OWNER, { kind: 'once', time: '09:00', date: '2099-01-01' });
  const [t] = tasks.all();
  const due = t.schedule.at + 60_000;
  const ran = await tasks.tick(client, due);
  assert.strictEqual(ran.length, 1);
  assert.strictEqual(a.posts.length, 1);
  assert.strictEqual(tasks.find(t.id).enabled, false);
  await tasks.tick(client, due + 120_000);
  assert.strictEqual(a.posts.length, 1, 'it must not post a second time');
});

test('an announcement task cannot be made from the Add a task screen', async () => {
  assert.strictEqual(tasks.create({ type: 'announce', kind: 'daily', time: '09:00', by: OWNER }).ok, false);
  const list = ownerTasks.viewList();
  const menu = list.components[0].toJSON().components[0];
  assert.ok(!menu.options.some(o => o.value === 'announce'));
  const press = mk('owner:tk_kind:announce:daily', OWNER);
  await ownerTasks.handle(press, mkClient());
  assert.strictEqual(press.modal, undefined);
});

test('the tasks screen shows the announcement title and how many servers', async () => {
  const a = mkGuild('200000000000000001', 'A'), client = mkClient(a);
  const id = await draftFor(client, OWNER, [a]);
  await schedule(id, client, OWNER, { kind: 'daily', time: '09:30' });
  const [t] = tasks.all();
  assert.match(text(ownerTasks.viewList()), /Announcement: Maintenance/);
  assert.match(text(ownerTasks.viewTask(t.id)), /1 server/);
});

// ── Export of the change list ──

test('the export is a CSV with a header, accents kept, and formula-looking cells made safe', () => {
  const csv = ownerAudit.toCsv([
    { at: Date.UTC(2026, 11, 7, 12, 30, 5), action: 'Server blocked', actor: 'owner#1', actorId: '111', guild: 'Café, "Ltd"', details: '=HYPERLINK("x")' },
    { at: Date.UTC(2026, 5, 1, 12, 0, 0), action: 'Note', actor: null, actorId: null, guild: null, details: 'line one\nline two' },
  ]);
  const lines = csv.replace(/^﻿/, '').trimEnd().split('\r\n');
  assert.strictEqual(lines.length, 3);
  assert.match(lines[0], /^Time \(UTC\),Time \(UK\),What happened/);
  assert.match(lines[1], /^2026-12-07 12:30:05,/);
  assert.ok(lines[1].includes('"Café, ""Ltd"""'));
  assert.ok(lines[1].includes(`'=HYPERLINK`), 'a formula must not start with =');
  assert.ok(lines[2].includes('2026-06-01 12:00:00,01/06/2026 13:00:00'), 'summer time shows as UK time');
  assert.ok(lines[2].includes('line one line two'));
  assert.ok(csv.startsWith('﻿'));
});

test('pressing Export sends the file, and says so in the list of changes', async () => {
  gc.pushAudit({ action: 'Something', actor: 'owner#1' });
  const i = mk('owner:au_export');
  await ownerAudit.handle(i);
  assert.match(i.last.files[0].name, /^pow-bot-changes-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(i.last.content, /1 recorded change/);
  assert.ok(audits.some(x => x.action === 'Change list exported'));
});

test('with nothing recorded the export says so instead of sending an empty file', async () => {
  const i = mk('owner:au_export');
  await ownerAudit.handle(i);
  assert.match(i.last.content, /Nothing has been recorded/);
  assert.strictEqual(i.last.files, undefined);
});

test('the export needs its own permission, and bot admins do not have it unless the owner gives it', () => {
  assert.strictEqual(access.allows(OWNER.id, 'owner:au_export'), true);
  assert.strictEqual(access.needs('owner:au_export'), 'audit_export');
  assert.strictEqual(access.CAPS ? access.CAPS.find(c => c.key === 'audit_export').admin : false, false);
});

test('the change list keeps up to 1000 lines', () => {
  assert.strictEqual(gc.AUDIT_KEEP, 1000);
  for (let n = 0; n < 1005; n++) gc.pushAudit({ action: `A${n}` });
  assert.strictEqual(gc.get().audit.length, 1000);
  assert.strictEqual(gc.get().audit[0].action, 'A5');
});
