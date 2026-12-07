// What the bot keeps about a person, and what is removed when they ask.
const test = require('node:test');
const assert = require('node:assert');
const testDb = require('./helpers/testDb');

// the owner settings file is not part of this test, and nothing here may write to the real one
const store = require.resolve('../src/settingsStore.js');
require.cache[store] = { id: store, filename: store, loaded: true, exports: { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false } };

let db, retention;
const configIds = [], deleted = [];
test.before(async () => {
  db = await testDb.install();
  // the settings files are not part of this test
  const gc = require.resolve('../src/guildConfig.js');
  require.cache[gc] = { id: gc, filename: gc, loaded: true, exports: { listGuildIds: () => [...configIds], deleteGuildConfig: (id) => deleted.push(id), getGuildConfig: () => ({}) } };
  retention = require('../src/retention');
});

const count = async (sql, p = []) => Number((await db.api.selectOne(sql, p)).n);

test('forgetting a person also removes everyone else\'s votes on their suggestions', async () => {
  const { run } = db.api;
  await run("INSERT INTO suggestions (id, guild_id, channel_id, message_id, author_id, text, status, created_at) VALUES (1, 'g', 'c', 'm1', 'alice', 'more pizza', 'open', 1)");
  await run("INSERT INTO suggestions (id, guild_id, channel_id, message_id, author_id, text, status, created_at) VALUES (2, 'g', 'c', 'm2', 'bob', 'less pizza', 'open', 1)");
  await run("INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (1, 'bob', 1), (1, 'carol', 1), (2, 'alice', 1), (2, 'carol', -1)");
  await retention.forgetUser('alice');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestions WHERE author_id = ?', ['alice']), 0);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = 1'), 0, 'no vote left pointing at the removed suggestion');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestion_votes WHERE user_id = ?', ['alice']), 0);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = 2'), 1, "bob's suggestion keeps carol's vote");
});

test('the /privacy screen counts giveaway entries, suggestions and votes', async () => {
  const { run } = db.api;
  await run("INSERT INTO giveaway_entries (giveaway_id, user_id, at) VALUES (5, 'dave', 1), (6, 'dave', 2)");
  await run("INSERT INTO suggestions (id, guild_id, channel_id, message_id, author_id, text, status, created_at) VALUES (3, 'g', 'c', 'm3', 'dave', 'x', 'open', 1)");
  await run("INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (2, 'dave', 1)");
  const d = await retention.userData('dave');
  assert.deepStrictEqual([d.entries, d.suggestions, d.votes], [2, 1, 1]);
  await retention.forgetUser('dave');
  const after = await retention.userData('dave');
  assert.deepStrictEqual([after.entries, after.suggestions, after.votes], [0, 0, 0]);
});

test('forgetting a person keeps the feeds they added but removes their id from them', async () => {
  const { run, selectOne } = db.api;
  await run("INSERT INTO feed_subscriptions (id, guild_id, kind, target, label, channel_id, enabled, seen, added_by, created_at, errors) VALUES (1, 'g', 'rss', 'https://x.test/f', 'X', 'c', 1, '[]', 'erin', 1, 0)");
  await retention.forgetUser('erin');
  const row = await selectOne('SELECT added_by FROM feed_subscriptions WHERE id = 1');
  assert.ok(row, 'the feed stays');
  assert.strictEqual(row.added_by, null);
});

test('a person with nothing stored sees all zeros', async () => {
  const d = await retention.userData('nobody');
  assert.ok(Object.values(d).every(v => v === 0));
});

test('a removed server that only has saved settings is cleaned up too (after two checks in a row)', async () => {
  configIds.push('gone-server', 'live-server');
  const client = { guilds: { cache: new Map([['live-server', {}]]) } };
  assert.strictEqual(await retention.purgeAbsent(client), 0, 'one check is never enough');
  assert.deepStrictEqual(deleted, []);
  await retention.purgeAbsent(client);
  assert.ok(deleted.includes('gone-server'), 'its settings were removed');
  assert.ok(!deleted.includes('live-server'), 'a server the bot is still in is untouched');
});
