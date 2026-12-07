// Game alerts: a post that fails half way through a batch must not be repeated, and two rounds must never overlap.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

// ── a tiny in-memory stand-in for the subscriptions table ──
let rows = [];
const db = {
  selectAll: async (sql, params) => rows.filter(r => !params?.length || r.app_id === params[0] || /NOT IN/.test(sql)).map(r => ({ ...r })),
  run: async (sql, params) => { const r = rows.find(x => x.id === params[1]); if (r) r.last_post_id = params[0]; },
};
fake('database.js', db);
fake('globalConfig.js', { featureEnabled: () => true, isLocked: () => false });

let steamFree = [], failBuildAt = -1;
fake('platforms/steamFree.js', { getSteamFree: async () => steamFree, buildSteamFreeEmbed: (g) => { if (g.key === failBuildAt) throw new Error('could not build'); return { embed: { title: g.key }, row: {} }; } });
fake('platforms/giveaways.js', { getGiveaways: async () => [], buildGiveawayEmbed: () => ({}) });
let inFlight = 0, peak = 0; const fetchedIds = [];
fake('updates/sources.js', { isUpdateKey: () => true, fetchLatest: async (sub) => { inFlight++; peak = Math.max(peak, inFlight); fetchedIds.push(sub.app_id); await new Promise(r => setTimeout(r, 15)); inFlight--; return null; } });
fake('updates/format.js', { buildUpdateCard: () => ({}) });
fake('platforms/epicGames.js', { getFreeGames: async () => ({ current: [], upcoming: [] }) });

const poller = require('../src/gamePoller');
poller._timing.feedPause = 0; poller._timing.betweenPosts = 0;

const sent = [];
const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async (m) => { sent.push(m); } }) } };

test('a failure part way through a free-game batch does not repeat the games already posted', async () => {
  steamFree = ['g1', 'g2', 'g3'].map(key => ({ key }));
  rows = [{ id: 1, guild_id: 'G', app_id: 'steam_free', channel_id: 'C', role_id: 'R', last_post_id: null }];
  failBuildAt = 'g2';
  await poller.checkGiveaways(client, 'steam_free');
  assert.strictEqual(sent.length, 1, 'only g1 went out before g2 failed');
  assert.strictEqual(rows[0].last_post_id, 'g1', 'g1 was written down straight away');

  failBuildAt = -1; sent.length = 0;
  await poller.checkGiveaways(client, 'steam_free');
  assert.deepStrictEqual(sent.map(m => m.embeds[0].title), ['g2', 'g3'], 'the next round only posts what was not posted');
  assert.deepStrictEqual(rows[0].last_post_id.split(',').sort(), ['g1', 'g2', 'g3']);
});

test('a free game that is already known is never posted again', async () => {
  sent.length = 0;
  await poller.checkGiveaways(client, 'steam_free');
  assert.strictEqual(sent.length, 0);
});

test('every feed is read once however many servers follow it, a few at a time', async () => {
  rows = [];
  for (let f = 0; f < 10; f++) for (let g = 0; g < 3; g++) rows.push({ id: f * 3 + g + 1, guild_id: `G${g}`, app_id: `rss:feed${f}`, channel_id: 'C', last_post_id: 'x' });
  inFlight = 0; peak = 0; fetchedIds.length = 0;
  await poller.pollUpdates(client);
  assert.strictEqual(fetchedIds.length, 10, 'one read per feed, not per server');
  assert.strictEqual(new Set(fetchedIds).size, 10);
  assert.ok(peak > 1 && peak <= 3, `parallel reads stayed within 3 (peak ${peak})`);
});

test('a round that starts while the last one is still running is skipped', async () => {
  rows = [{ id: 1, guild_id: 'G', app_id: 'rss:one', channel_id: 'C', last_post_id: 'x' }];
  fetchedIds.length = 0;
  const first = poller.pollUpdates(client);
  await poller.pollUpdates(client);              // returns straight away
  await first;
  assert.strictEqual(fetchedIds.length, 1, 'the feed was read once, not twice');
  await poller.pollUpdates(client);              // and the next round runs normally afterwards
  assert.strictEqual(fetchedIds.length, 2);
});
