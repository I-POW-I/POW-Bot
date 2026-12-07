// Erasing one member from /owner, in every server or just one, and what stays.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { Collection } = require('discord.js');
const testDb = require('./helpers/testDb');

process.env.OWNER_IDS = '111111111111111111';
const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
const audits = [];
fake('settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('guildConfig.js', { getGuildConfig: () => ({}), setGuildConfig: () => {}, listGuildIds: () => [], deleteGuildConfig: () => {} });
fake('diagnostics.js', { audit: (a) => audits.push(a), addBreadcrumb: () => {} });

let db, retention, member, access;
test.before(async () => {
  db = await testDb.install();
  retention = require('../src/retention');
  member = require('../src/ownerMember');
  access = require('../src/access');
});

const OWNER = { id: '111111111111111111', tag: 'owner#1' };
const U = '333333333333333333', OTHER = '444444444444444444', G1 = '555555555555555551', G2 = '555555555555555552';
const client = { guilds: { cache: new Collection([[G1, { id: G1, name: 'First' }], [G2, { id: G2, name: 'Second' }]]) } };
const mk = (customId, extra = {}) => {
  const i = { customId, user: OWNER, last: null, replied: false, deferred: false, fields: { getTextInputValue: (k) => (extra.fields || {})[k] ?? '' },
    isModalSubmit: () => !!extra.modal, update: async (v) => { i.last = v; }, editReply: async (v) => { i.last = v; }, deferUpdate: async () => { i.deferred = true; }, showModal: async (m) => { i.modal = m; } };
  return i;
};
const text = (v) => JSON.stringify(v);
const count = async (sql, p = []) => Number((await db.api.selectOne(sql, p)).n);

/** Put the same kinds of rows for one member in both servers, plus another member's rows that must survive. */
async function seed() {
  const { run } = db.api;
  for (const t of ['vc_sessions', 'stream_sessions', 'member_events', 'message_store', 'activity', 'birthdays', 'giveaway_entries', 'suggestion_votes', 'suggestions', 'giveaways', 'mod_cases', 'feed_subscriptions']) await run(`DELETE FROM ${t}`);
  for (const [g, k] of [[G1, 1], [G2, 2]]) {
    await run('INSERT INTO vc_sessions (user_id, guild_id, channel_id, channel_name, joined_at, left_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)', [U, g, 'c', 'Lobby', 1, 2, 1]);
    await run('INSERT INTO vc_sessions (user_id, guild_id, channel_id, channel_name, joined_at, left_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)', [OTHER, g, 'c', 'Lobby', 1, 2, 1]);
    await run('INSERT INTO member_events (guild_id, user_id, event, at) VALUES (?, ?, ?, ?)', [g, U, 'join', 1]);
    await run('INSERT INTO message_store (id, guild_id, channel_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?, ?)', [`m${k}`, g, 'c', U, 'secret words', 1]);
    await run('INSERT INTO activity (guild_id, user_id, day, hour, channel_id, messages) VALUES (?, ?, ?, ?, ?, ?)', [g, U, '2026-01-01', 1, 'c', 5]);
    await run('INSERT INTO birthdays (guild_id, user_id, month, day, created_at) VALUES (?, ?, ?, ?, ?)', [g, U, 1, 1, 1]);
    await run('INSERT INTO giveaways (id, guild_id, prize, ends_at) VALUES (?, ?, ?, ?)', [k, g, 'prize', 1]);
    await run('INSERT INTO giveaway_entries (giveaway_id, user_id, at) VALUES (?, ?, ?)', [k, U, 1]);
    await run('INSERT INTO suggestions (id, guild_id, author_id, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', [k, g, U, 'idea', 'open', 1]);
    await run('INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?)', [k, OTHER, 1]);
    await run('INSERT INTO mod_cases (guild_id, number, user_id, action, created_at) VALUES (?, ?, ?, ?, ?)', [g, 1, U, 'warn', 1]);
    await run('INSERT INTO feed_subscriptions (guild_id, kind, target, channel_id, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', [g, 'rss', `t${k}`, 'c', U, 1]);
  }
}
test.beforeEach(async () => { audits.length = 0; member._pending.clear(); await seed(); });

test('erasing in one server leaves the same person untouched in the other server', async () => {
  await retention.forgetUser(U, G1);
  for (const t of ['vc_sessions', 'member_events', 'activity', 'birthdays']) {
    assert.strictEqual(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ? AND guild_id = ?`, [U, G1]), 0, `${t} in the first server`);
    assert.strictEqual(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ? AND guild_id = ?`, [U, G2]), 1, `${t} in the second server`);
  }
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM message_store WHERE author_id = ? AND guild_id = ?', [U, G1]), 0);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM message_store WHERE author_id = ? AND guild_id = ?', [U, G2]), 1);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM giveaway_entries WHERE user_id = ?', [U]), 1, 'only the entry in the other server is left');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestions WHERE author_id = ? AND guild_id = ?', [U, G2]), 1);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestions WHERE author_id = ? AND guild_id = ?', [U, G1]), 0);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestion_votes'), 1, 'votes on the removed suggestion go, votes on the other stay');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM feed_subscriptions WHERE added_by = ?', [U]), 1);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM feed_subscriptions'), 2, 'the feeds themselves stay');
});

test('erasing everywhere removes them from every server, and moderation cases stay', async () => {
  await retention.forgetUser(U);
  for (const t of ['vc_sessions', 'member_events', 'activity', 'birthdays']) assert.strictEqual(await count(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, [U]), 0, t);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM message_store WHERE author_id = ?', [U]), 0);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM mod_cases WHERE user_id = ?', [U]), 2);
});

test('someone else is never touched', async () => {
  await retention.forgetUser(U);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM vc_sessions WHERE user_id = ?', [OTHER]), 2);
});

test('the counts can be asked for one server or all', async () => {
  const all = await retention.userData(U), one = await retention.userData(U, G1);
  assert.strictEqual(all.voice, 2); assert.strictEqual(one.voice, 1);
  assert.strictEqual(all.entries, 2); assert.strictEqual(one.entries, 1);
  assert.strictEqual(all.suggestions, 2); assert.strictEqual(one.suggestions, 1);
  assert.strictEqual(one.votes, 0, 'the member voted on nothing');
  assert.strictEqual(await retention.caseCount(U), 2);
  assert.strictEqual(await retention.caseCount(U, G2), 1);
});

test('the owner screen asks for the member, shows counts but never what they wrote, and erases only after the button', async () => {
  const open = mk('owner:mb_open'); await member.handle(open, client);
  assert.match(text(open.modal.toJSON()), /Member ID/);
  const look = mk('owner:mb_look', { modal: true, fields: { user: U, guild: G1 } });
  await member.handle(look, client);
  const shown = text(look.last);
  assert.match(shown, /First/); assert.match(shown, /1 stored message logs/); assert.match(shown, /1 moderation case/);
  assert.ok(!/secret words/.test(shown), 'the text a member wrote is never shown');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM vc_sessions WHERE user_id = ?', [U]), 2, 'nothing is erased by looking');
  const yes = look.last.components[0].toJSON().components[0].custom_id;
  const done = mk(yes); await member.handle(done, client);
  assert.match(text(done.last), /Erased/);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM vc_sessions WHERE user_id = ?', [U]), 1);
  assert.ok(audits.some(a => a.action === 'Owner: erased a member' && /First/.test(a.details) && a.details.includes(U)));
  assert.ok(!audits.some(a => /secret/.test(JSON.stringify(a))));
  const again = mk(yes); await member.handle(again, client);
  assert.match(text(again.last), /took too long/);
});

test('an empty server field means every server, and a person with nothing stored gets told so', async () => {
  const look = mk('owner:mb_look', { modal: true, fields: { user: U, guild: '' } });
  await member.handle(look, client);
  assert.match(text(look.last), /every server/);
  await member.handle(mk(look.last.components[0].toJSON().components[0].custom_id), client);
  const empty = mk('owner:mb_look', { modal: true, fields: { user: '666666666666666666', guild: '' } });
  await member.handle(empty, client);
  assert.match(text(empty.last), /Nothing to erase/);
  assert.ok(!text(empty.last).includes('mb_yes'), 'no erase button when there is nothing to erase');
});

test('bad ids are refused before anything is looked up', async () => {
  const a = mk('owner:mb_look', { modal: true, fields: { user: 'abc', guild: '' } });
  await member.handle(a, client);
  assert.match(text(a.last), /not a member ID/);
  const b = mk('owner:mb_look', { modal: true, fields: { user: U, guild: 'x' } });
  await member.handle(b, client);
  assert.match(text(b.last), /not a server ID/);
});

test('erasing a member has its own permission, off for bot admins unless the owner gives it', () => {
  assert.strictEqual(access.needs('owner:mb_yes:abc'), 'erase_member');
  assert.strictEqual(access.CAPS.find(c => c.key === 'erase_member').admin, false);
});
