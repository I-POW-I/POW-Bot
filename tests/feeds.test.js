// Feeds: what gets posted, what is never posted twice, and how a broken feed is treated.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const store = {};
fake('guildConfig.js', { getGuildConfig: (id) => store[id] || (store[id] = {}), setGuildConfig: (id, patch) => { store[id] = { ...(store[id] || {}), ...patch }; } });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('diagnostics.js', { audit: () => {} });
let cap = 10;
fake('limits.js', { of: () => cap });
let feedSources = {};
fake('globalConfig.js', {
  featureEnabled: () => true, isLocked: () => false,
  get: () => ({ feedSources }), update: (mutate) => { const c = { feedSources }; mutate(c); feedSources = c.feedSources || {}; },
});

const testDb = require('./helpers/testDb');
let db, sources, feeds;
test.before(async () => {
  db = (await testDb.install()).api;   // before the feed code is loaded, so it uses this database
  sources = require('../src/feeds/sources');
  feeds = require('../src/feeds');
  feeds.TIMING.betweenFetches = 0; feeds.TIMING.betweenPosts = 0;
  sources.fetchItems = async (kind, target) => {
    fetched.push(`${kind}:${target}`);
    const v = upstream[`${kind}:${target}`];
    if (v instanceof Error) throw v;
    return v || [];
  };
});
test.beforeEach(async () => { await db.run('DELETE FROM feed_subscriptions', []); cap = 10; feedSources = {}; });

// ── fakes ──
const DAY = 86_400_000;
const item = (id, extra = {}) => ({ id: String(id), title: `Post ${id}`, url: `https://example.com/${id}`, date: Date.now() - 60_000, text: '', image: null, author: null, ...extra });
let upstream = {};          // 'kind:target' → items (newest first) or an Error
let fetched = [];
const guild = { id: 'G1' };
const sentTo = [];
let canPost = true, failSend = null;
const channel = {
  id: 'C1', isTextBased: () => true, guild: { members: { me: {} } },
  permissionsFor: () => ({ has: () => canPost }),
  send: async (m) => { if (failSend) throw failSend; sentTo.push(m); return {}; },
};
const client = { channels: { fetch: async (id) => { if (id === 'GONE') { const e = new Error('Unknown Channel'); e.code = 10003; throw e; } return channel; } } };
const resolved = (kind = 'reddit', target = 'pcgaming') => ({ kind, target, label: kind === 'reddit' ? `r/${target}` : target, nsfw: false });
async function follow(over = {}) {
  const r = await feeds.add({ guild, by: { id: 'U1' }, resolved: resolved(over.kind, over.target), channelId: over.channelId || 'C1', roleId: over.roleId || null });
  assert.ok(r.ok, r.text);
  if (over.patch) await feeds.update(r.sub.id, over.patch);
  return feeds.one(r.sub.id);
}
const reset = () => { sentTo.length = 0; fetched.length = 0; failSend = null; canPost = true; };

// ── sources ──
test('a subreddit can be typed as a name, r/name or a link; anything else is refused', () => {
  assert.strictEqual(sources.subredditOf('pcgaming'), 'pcgaming');
  assert.strictEqual(sources.subredditOf('r/pcgaming'), 'pcgaming');
  assert.strictEqual(sources.subredditOf('/r/pcgaming/'), 'pcgaming');
  assert.strictEqual(sources.subredditOf('https://www.reddit.com/r/pcgaming/top/'), 'pcgaming');
  assert.throws(() => sources.subredditOf('two words'), sources.FeedError);
  assert.throws(() => sources.subredditOf(''), sources.FeedError);
});

test('YouTube videos and Shorts use different lists, and the channel id is the same for both', () => {
  assert.match(sources.ytFeedUrl('youtube', 'UCabc123'), /playlist_id=UULFabc123$/);
  assert.match(sources.ytFeedUrl('shorts', 'UCabc123'), /playlist_id=UUSHabc123$/);
});

test('an RSS author that is only an email address is dropped; a name in brackets is kept', () => {
  assert.strictEqual(sources.cleanAuthor('editor@example.com'), null);
  assert.strictEqual(sources.cleanAuthor('editor@example.com (Sam Jones)'), 'Sam Jones');
  assert.strictEqual(sources.cleanAuthor('Sam Jones'), 'Sam Jones');
  assert.strictEqual(sources.cleanAuthor(''), null);
});

// ── adding ──
test('adding a feed remembers what is already there, so nothing old is posted', async () => {
  upstream['reddit:pcgaming'] = [item(3), item(2), item(1)];
  const sub = await follow();
  assert.deepStrictEqual(feeds.parseSeen(sub.seen).sort(), ['1', '2', '3']);
  assert.strictEqual(sub.style, 'card', 'Reddit and RSS default to a card');
  const yt = await follow({ kind: 'youtube', target: 'UCabc' });
  assert.strictEqual(yt.style, 'link', 'YouTube defaults to a plain link, so Discord shows the player');
});

test('the same source cannot be followed twice into one channel, and the limit holds', async () => {
  await follow();
  const again = await feeds.add({ guild, by: { id: 'U1' }, resolved: resolved(), channelId: 'C1' });
  assert.strictEqual(again.ok, false);
  assert.match(again.text, /already/i);
  cap = 1;
  const over = await feeds.add({ guild, by: { id: 'U1' }, resolved: resolved('reddit', 'other'), channelId: 'C1' });
  assert.strictEqual(over.ok, false);
  assert.match(over.text, /1 feeds/);
});

// ── posting ──
test('only new items are posted, oldest first, and never twice', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(2), item(1)];
  const sub = await follow({ patch: { style: 'link' } });
  upstream['reddit:pcgaming'] = [item(4), item(3), item(2), item(1)];
  await feeds.handle(client, await feeds.one(sub.id), upstream['reddit:pcgaming']);
  assert.strictEqual(sentTo.length, 2);
  assert.ok(sentTo[0].content.includes('/3') && sentTo[1].content.includes('/4'), 'item 3 before item 4');
  sentTo.length = 0;
  await feeds.handle(client, await feeds.one(sub.id), upstream['reddit:pcgaming']);
  assert.strictEqual(sentTo.length, 0, 'the next round has nothing new');
});

test('a feed with no baseline (the first read failed) remembers what is there and posts nothing', async () => {
  reset(); upstream['rss:https://x.test/f'] = new Error('down');
  const sub = await follow({ kind: 'rss', target: 'https://x.test/f' });
  assert.deepStrictEqual(feeds.parseSeen(sub.seen), []);
  await feeds.handle(client, sub, [item(1), item(2)]);
  assert.strictEqual(sentTo.length, 0);
  assert.strictEqual(feeds.parseSeen((await feeds.one(sub.id)).seen).length, 2);
});

test('an item older than a week is remembered but not posted', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(1)];
  const sub = await follow();
  await feeds.handle(client, await feeds.one(sub.id), [item(3), item(2, { date: Date.now() - 8 * DAY }), item(1)]);
  assert.deepStrictEqual(sentTo.map(m => m.embeds[0].data.title), ['Post 3']);
  assert.ok(feeds.parseSeen((await feeds.one(sub.id)).seen).includes('2'));
});

test('at most five items go out in one round', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(0)];
  const sub = await follow();
  const many = Array.from({ length: 9 }, (_, i) => item(9 - i));   // 9 newest first
  await feeds.handle(client, await feeds.one(sub.id), [...many, item(0)]);
  assert.strictEqual(sentTo.length, 5);
  assert.deepStrictEqual(sentTo.map(m => m.embeds[0].data.title), ['Post 5', 'Post 6', 'Post 7', 'Post 8', 'Post 9'], 'the newest five, in order');
});

test('word filters: must-have words and never-words', async () => {
  const sub = { include_words: 'sale, free', exclude_words: 'adult' };
  assert.ok(feeds.passes(item(1, { title: 'Big sale today' }), sub));
  assert.ok(!feeds.passes(item(2, { title: 'Nothing here' }), sub), 'no must-have word');
  assert.ok(!feeds.passes(item(3, { title: 'Free adult thing' }), sub), 'has a never-word');
  assert.ok(feeds.passes(item(4, { title: 'Anything' }), { include_words: '', exclude_words: '' }));
});

test('a link post pings the role, a test post never does, and a card carries the details', async () => {
  const sub = { id: 1, guild_id: 'G1', kind: 'youtube', label: 'Channel', role_id: 'R9', style: 'link' };
  const live = feeds.build(sub, item(1, { url: 'https://youtu.be/x' }));
  assert.ok(live.content.includes('<@&R9>') && live.content.includes('https://youtu.be/x'));
  assert.deepStrictEqual(live.allowedMentions.roles, ['R9']);
  const test_ = feeds.build({ ...sub, style: 'card', kind: 'reddit' }, item(1, { text: 'Body', author: 'someone' }), { test: true });
  assert.ok(!test_.content, 'no ping on a test');
  assert.deepStrictEqual(test_.allowedMentions.roles, []);
  assert.strictEqual(test_.embeds[0].data.title, 'Post 1');
  assert.match(test_.embeds[0].data.footer.text, /test post/);
});

// ── trouble ──
test('a feed that fails twelve rounds in a row is paused, and a good round clears the count', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(1)];
  let sub = await follow();
  for (let i = 0; i < 11; i++) { await feeds.handle(client, sub, new Error('answered 503')); sub = await feeds.one(sub.id); }
  assert.strictEqual(sub.enabled, 1); assert.strictEqual(sub.errors, 11);
  await feeds.handle(client, sub, [item(1)]);
  sub = await feeds.one(sub.id);
  assert.strictEqual(sub.errors, 0, 'a good round starts the count again');
  for (let i = 0; i < 12; i++) { await feeds.handle(client, sub, new Error('answered 503')); sub = await feeds.one(sub.id); }
  assert.strictEqual(sub.enabled, 0);
  assert.ok(sub.error);
  await feeds.resume(sub.id);
  sub = await feeds.one(sub.id);
  assert.deepStrictEqual([sub.enabled, sub.errors, sub.error], [1, 0, null]);
});

test('if the channel cannot be posted in, the items are not marked as seen and are tried again', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(1)];
  const sub = await follow();
  canPost = false;
  await feeds.handle(client, await feeds.one(sub.id), [item(2), item(1)]);
  assert.strictEqual(sentTo.length, 0);
  let row = await feeds.one(sub.id);
  assert.ok(!feeds.parseSeen(row.seen).includes('2'), 'item 2 was not written down');
  assert.match(row.error, /missing/i);
  canPost = true;
  await feeds.handle(client, row, [item(2), item(1)]);
  assert.strictEqual(sentTo.length, 1, 'posted on the retry');
  assert.strictEqual((await feeds.one(sub.id)).error, null);
});

test('a deleted channel pauses the feed with a message instead of failing forever', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(1)];
  const sub = await follow({ channelId: 'GONE' });
  await feeds.handle(client, await feeds.one(sub.id), [item(2), item(1)]);
  const row = await feeds.one(sub.id);
  assert.strictEqual(row.enabled, 0);
  assert.match(row.error, /deleted/);
});

// ── the round ──
test('two servers following the same source cause one download, and each gets the post', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(1)];
  await follow();
  const r = await feeds.add({ guild: { id: 'G2' }, by: { id: 'U2' }, resolved: resolved(), channelId: 'C1' });
  assert.ok(r.ok);
  upstream['reddit:pcgaming'] = [item(2), item(1)];
  feeds._lastFetch.clear(); fetched.length = 0;
  const round = await feeds.pollAll(client);
  assert.strictEqual(fetched.filter(k => k === 'reddit:pcgaming').length, 1, 'one download');
  assert.strictEqual(round.posted, 2, 'both servers posted');
});

test('a source is not read again before its time, and the owner can switch a kind off', async () => {
  reset(); upstream['reddit:pcgaming'] = [item(1)];
  await follow();
  feeds._lastFetch.clear(); fetched.length = 0;
  await feeds.pollAll(client);
  assert.strictEqual(fetched.length, 1);
  await feeds.pollAll(client);
  assert.strictEqual(fetched.length, 1, 'too soon');
  feeds._lastFetch.clear();
  feeds.setSource('reddit', false);
  const round = await feeds.pollAll(client);
  assert.strictEqual(fetched.length, 1, 'switched off: not read');
  assert.strictEqual(round.skipped, 1);
  assert.strictEqual(feeds.sourceOn('reddit'), false);
  assert.strictEqual(feeds.sourceOn('rss'), true);
});

// ── the setup page ──
test('the Feeds page builds valid screens: empty, with a draft, and for one feed', async () => {
  reset();
  const page = require('../src/setupFeeds');
  const g = { id: 'G1', channels: { cache: new Map([['C1', { id: 'C1', name: 'news' }]]) } };
  const user = { id: 'U1' };
  const check = (view) => {
    for (const r of view.components) assert.ok(r.components.length >= 1 && r.components.length <= 5, 'a row has 1 to 5 components');
    assert.ok(view.components.length <= 5, 'at most five rows');
    JSON.stringify(view.embeds.map(e => e.toJSON()));
    JSON.stringify(view.components.map(r => r.toJSON()));
  };
  check(await page.VIEWS.feeds(g, user));
  const d = page._drafts; d.clear();
  await page.VIEWS.feeds(g, user);
  const draft = [...d.values()][0];
  Object.assign(draft, { kind: 'youtube', channelId: 'C1', resolved: resolved('youtube', 'UCabc') });
  check(await page.VIEWS.feeds(g, user));
  upstream['reddit:pcgaming'] = [item(1)];
  const sub = await follow({ patch: { include_words: 'sale', error: 'x', enabled: 0 } });
  check(await page.VIEWS.feeds(g, user));
  check(page._viewOne(g, await feeds.one(sub.id), 'note'));
  check(page._viewOne(g, { ...(await feeds.one(sub.id)), enabled: 1, error: null, style: 'link' }));
  check(await page._viewList(g));
  assert.ok(page.owns('feeds') && !page.owns('streamers'));
});
