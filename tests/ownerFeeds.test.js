// The owner's feed monitor and the extra lines in the server inspector.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { Collection } = require('discord.js');
const { mkInteraction } = require('./helpers/fakeGuild');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const audits = [];
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('diagnostics.js', { audit: (a) => audits.push(a), getGuildProblems: () => [{ at: Date.now(), level: 'WARN', text: 'Something odd' }] });
fake('guildConfig.js', { getGuildConfig: () => ({ logChannels: { mod: 'C1', joins: 'GONE' } }), setGuildConfig: () => {} });
fake('limits.js', { of: () => 10 });
let cfg = { feedSources: {}, audit: [{ at: Date.now(), guild: 'Test server', action: 'Changed welcome', details: 'by someone' }] };
fake('globalConfig.js', { featureEnabled: () => true, isLocked: () => false, get: () => cfg, update: (m) => { m(cfg); } });

const testDb = require('./helpers/testDb');
let db, sources, feeds, monitor, support;
test.before(async () => {
  db = (await testDb.install()).api;
  sources = require('../src/feeds/sources');
  feeds = require('../src/feeds');
  monitor = require('../src/ownerFeeds');
  support = require('../src/ownerSupport');
});
test.beforeEach(async () => {
  for (const t of ['feed_subscriptions', 'member_events', 'giveaways', 'streamer_subscriptions', 'game_subscriptions']) await db.run(`DELETE FROM ${t}`, []);
  cfg.feedSources = {}; audits.length = 0; monitor._setLastTest(null);
});

const client = { guilds: { cache: new Collection([['G1', { id: 'G1', name: 'Test server', memberCount: 12, features: [], channels: { cache: new Collection([['C1', { name: 'mod-log' }]]) } }]]) } };
let n = 0;
const addFeed = async (kind) => {
  const r = await feeds.add({ guild: { id: 'G1' }, by: { id: 'U1' }, resolved: { kind, target: `${kind}-${++n}`, label: `${kind} feed` }, channelId: 'C1' });
  return r.sub.id;
};
const fail = (id, errors, error) => db.run('UPDATE feed_subscriptions SET errors = ?, error = ? WHERE id = ?', [errors, error, id]);
const text = (v) => JSON.stringify(v.embeds[0].toJSON());
const press = async (customId, opts = {}) => { const i = mkInteraction({ guild: null, customId, ...opts }); i.client = client; await monitor.handle(i, client); return i; };

test('the monitor shows every source and how many feeds follow it', async () => {
  await addFeed('reddit'); await addFeed('reddit'); await addFeed('rss');
  const v = await monitor.view(client);
  const t = text(v);
  for (const k of sources.KIND_KEYS) assert.ok(t.includes(sources.KINDS[k].label), k);
  assert.match(t, /Reddit.{0,40}2 followed/);
  assert.equal(v.components[0].components.length, sources.KIND_KEYS.length);
});

test('switching a source off stops it, records who did it, and switching on restores it', async () => {
  const i = await press('owner:fd_kind:reddit');
  assert.equal(feeds.sourceOn('reddit'), false);
  assert.equal(audits.length, 1);
  assert.match(text(i.last), /switched off/);
  await press('owner:fd_kind:reddit');
  assert.equal(feeds.sourceOn('reddit'), true);
});

test('an unknown source name changes nothing', async () => {
  await press('owner:fd_kind:nonsense');
  assert.deepEqual(cfg.feedSources, {});
});

test('feeds with problems are listed, and a healthy one is not', async () => {
  const bad = await addFeed('rss'); await fail(bad, 4, 'Timed out');
  await addFeed('youtube');
  const v = await monitor.view(client);
  const menu = v.components.find(r => r.components[0].data?.custom_id === 'owner:fd_open');
  assert.ok(menu, 'problem menu present');
  assert.equal(menu.components[0].options.length, 1);
});

test('pausing, resuming and removing a feed all work and are recorded', async () => {
  const id = await addFeed('rss');
  await press(`owner:fd_pause:${id}`);
  assert.equal(Number((await feeds.one(id)).enabled), 0);
  await fail(id, 5, 'x');
  await press(`owner:fd_resume:${id}`);
  const after = await feeds.one(id);
  assert.equal(Number(after.enabled), 1); assert.equal(Number(after.errors), 0);
  const ask = await press(`owner:fd_rm:${id}`);
  assert.ok(await feeds.one(id), 'asks before removing');
  assert.match(text(ask.last), /Remove this feed/);
  await press(`owner:fd_rmyes:${id}`);
  assert.equal(await feeds.one(id), undefined);
  assert.equal(audits.length, 3);
});

test('a feed that no longer exists goes back to the list instead of failing', async () => {
  const i = await press('owner:fd_pause:9999');
  assert.match(text(i.last), /Feeds/);
});

test('the source check reports what each source answered, and never saves anything', async () => {
  const real = sources.fetchItems;
  sources.fetchItems = async (kind) => { if (kind === 'reddit') throw new sources.FeedError('Reddit refused this address.'); return [{ id: '1' }]; };
  try {
    const i = await press('owner:fd_test');
    const t = text(i.last);
    assert.match(t, /Reddit: Reddit refused/);
    assert.match(t, /Shorts: 1 items/);
    assert.equal((await db.selectAll('SELECT * FROM feed_subscriptions', [])).length, 0);
  } finally { sources.fetchItems = real; }
});

test('the inspector counts joins and leaves this week, not older ones', async () => {
  const ins = (event, at) => db.run('INSERT INTO member_events (guild_id, user_id, event, at) VALUES (?,?,?,?)', ['G1', 'U', event, at]);
  await ins('join', Date.now() - 1000); await ins('join', Date.now() - 2000); await ins('leave', Date.now() - 3000);
  await ins('join', Date.now() - 30 * 86_400_000);
  const a = await support.activity(client.guilds.cache.get('G1'));
  assert.equal(a.people, '+2 joined · -1 left');
  assert.equal(a.invites, 'open');
});

test('the inspector says when invites are paused by Discord, and counts what is running', async () => {
  await addFeed('rss'); const p = await addFeed('reddit'); await feeds.update(p, { enabled: 0 });
  await db.run("INSERT INTO giveaways (guild_id, prize, winners, ends_at, status) VALUES ('G1','x',1,?, 'running')", [Date.now() + 1000]);
  await db.run("INSERT INTO giveaways (guild_id, prize, winners, ends_at, status) VALUES ('G1','y',1,?, 'ended')", [Date.now()]);
  const guild = { ...client.guilds.cache.get('G1'), features: ['INVITES_DISABLED'] };
  const a = await support.activity(guild);
  assert.match(a.invites, /Discord/);
  assert.match(a.running, /Feeds 2 \(1 paused\)/);
  assert.match(a.running, /Giveaways 1/);
});

test('the logs view names deleted log channels and lists recent changes', async () => {
  const v = support.viewLog(client, 'G1');
  const t = text(v);
  assert.match(t, /Something odd/);
  assert.match(t, /Changed welcome/);
  assert.match(t, /mod: #mod-log/);
  assert.match(t, /joins: #deleted-channel/);
});

test('the logs view for a server the bot has left explains instead of failing', async () => {
  const v = support.viewLog(client, 'NOPE');
  assert.match(JSON.stringify(v), /not in that server/);
});
