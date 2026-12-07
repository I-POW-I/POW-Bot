// Restoring one server from a backup, and leaving every other server as it is.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { Collection } = require('discord.js');
const testDb = require('./helpers/testDb');

process.env.OWNER_IDS = '111111111111111111';
const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
const audits = [], safety = [];
let safetyOk = true;
fake('settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('diagnostics.js', { audit: (a) => audits.push(a), addBreadcrumb: () => {} });
fake('backup.js', { run: async (c, why) => { safety.push(why); return safetyOk ? { ok: true, size: 1 } : { ok: false, error: 'DMs closed' }; } });
fake('dbMigrate.js', { isBusy: () => false });

let db, restore, migrate, guildConfig, owner;
test.before(async () => {
  db = await testDb.install();
  db.api.withGate = async (fn) => fn();
  restore = require('../src/restore'); migrate = require('../src/db/migrate'); guildConfig = require('../src/guildConfig'); owner = require('../src/ownerDatabase');
});

const OWNER = { id: '111111111111111111', tag: 'owner#1' };
const G1 = '800000000000000001', G2 = '800000000000000002', GONE = '800000000000000003';
const client = { guilds: { cache: new Collection([[G1, { id: G1, name: 'First' }], [G2, { id: G2, name: 'Second' }]]) } };
const count = async (sql, p = []) => Number((await db.api.selectOne(sql, p)).n);
const TABLES_TO_CLEAR = ['giveaway_entries', 'suggestion_votes', 'giveaways', 'suggestions', 'birthdays', 'autoposts', 'mod_cases', 'vc_sessions', 'activity', 'feed_subscriptions'];

async function world() {
  const { run } = db.api;
  for (const t of TABLES_TO_CLEAR) await run(`DELETE FROM ${t}`);
  guildConfig._reset(); audits.length = 0; safety.length = 0; safetyOk = true;
  for (const [g, base] of [[G1, 10], [G2, 20]]) {
    await run('INSERT INTO giveaways (id, guild_id, prize, ends_at) VALUES (?, ?, ?, 1)', [base, g, 'prize']);
    await run('INSERT INTO giveaway_entries (giveaway_id, user_id, at) VALUES (?, ?, 1)', [base, 'u1']);
    await run('INSERT INTO suggestions (id, guild_id, author_id, text, status, created_at) VALUES (?, ?, ?, ?, ?, 1)', [base, g, 'u1', 'idea', 'open']);
    await run('INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, 1)', [base, 'u2']);
    await run('INSERT INTO birthdays (guild_id, user_id, month, day, created_at) VALUES (?, ?, 1, 1, 1)', [g, 'u1']);
    await run('INSERT INTO autoposts (id, guild_id, channel_id, name, kind) VALUES (?, ?, ?, ?, ?)', [base, g, 'c', 'daily', 'daily']);
    await run('INSERT INTO mod_cases (guild_id, number, user_id, action, created_at) VALUES (?, 1, ?, ?, 1)', [g, 'u1', 'warn']);
  }
  guildConfig.setGuildConfig(G1, { welcomeChannelId: '900000000000000011', birthdayHour: 10, stats: { joinedAt: 'a', reconnectCount: 1 } });
  guildConfig.setGuildConfig(G2, { welcomeChannelId: '900000000000000012' });
}
/** A backup of the world as it is now. */
async function backup() {
  const data = await migrate.exportAll(db.backend);
  return { tables: data.tables, docs: { 'guild-config': JSON.parse(JSON.stringify(guildConfig._snapshot())) }, source: 'a test backup', leftOut: [] };
}
/** Change the first server after the backup was taken. */
async function change() {
  const { run } = db.api;
  await run("UPDATE autoposts SET name = 'changed' WHERE guild_id = ?", [G1]);
  await run('DELETE FROM birthdays WHERE guild_id = ?', [G1]);
  await run('INSERT INTO suggestions (id, guild_id, author_id, text, status, created_at) VALUES (99, ?, ?, ?, ?, 1)', [G1, 'u9', 'new', 'open']);
  await run('DELETE FROM giveaway_entries WHERE giveaway_id = 10');
  await run("UPDATE autoposts SET name = 'changed' WHERE guild_id = ?", [G2]);
  guildConfig.setGuildConfig(G1, { welcomeChannelId: '900000000000000099', stats: { joinedAt: 'b', reconnectCount: 7 } });
}

test('the servers in a backup are listed, busiest first, with whether settings came too', async () => {
  await world();
  const p = await backup();
  const list = restore.serversIn(p);
  assert.deepStrictEqual(list.map(s => s.id).sort(), [G1, G2]);
  assert.ok(list.every(s => s.rows > 0 && s.settings));
});

test('the rows of one server follow it into the child tables, and a table the backup left out is skipped', async () => {
  await world();
  const p = await backup();
  const want = restore.rowsFor(p, G1);
  assert.strictEqual(want.giveaways.length, 1);
  assert.deepStrictEqual(want.giveaway_entries.map(r => r.giveaway_id), [10]);
  assert.deepStrictEqual(want.suggestion_votes.map(r => r.suggestion_id), [10]);
  assert.ok(want.autoposts.every(r => r.guild_id === G1));
  const trimmed = restore.rowsFor({ ...p, leftOut: ['birthdays'] }, G1);
  assert.ok(!('birthdays' in trimmed));
  assert.ok(restore.guildTables().includes('server_templates') && restore.guildTables().includes('feed_subscriptions'), 'found from the table list, so new tables are covered');
});

test('every table that belongs to a server is covered by the same list /privacy and server removal use', () => {
  const retention = require('../src/retention');
  const mine = new Set(restore.guildTables());
  for (const t of retention.GUILD_TABLES) assert.ok(mine.has(t), `${t} is deleted with a server but would not be restored`);
  for (const t of mine) assert.ok(retention.GUILD_TABLES.includes(t), `${t} has a server column but is missing from the removal list`);
});

test('restoring one server brings back its data and settings and leaves the other server alone', async () => {
  await world();
  const p = await backup();
  await change();
  const r = await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: G1 });
  assert.ok(r.ok, r.lines.join(' '));
  assert.strictEqual(await count("SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND name = 'daily'", [G1]), 1);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM birthdays WHERE guild_id = ?', [G1]), 1);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ?', [G1]), 1, 'a suggestion added after the backup is gone');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = 10'), 1, 'child rows come back too');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = 10'), 1);
  assert.strictEqual(await count("SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND name = 'changed'", [G2]), 1, 'the other server keeps what it has now');
  const cfg = guildConfig.getGuildConfig(G1);
  assert.strictEqual(cfg.welcomeChannelId, '900000000000000011', 'settings come back');
  assert.deepStrictEqual(cfg.stats, { joinedAt: 'b', reconnectCount: 7 }, 'what is happening now is kept');
  assert.strictEqual(guildConfig.getGuildConfig(G2).welcomeChannelId, '900000000000000012');
  assert.deepStrictEqual(safety, ['restore'], 'a safety backup was sent first');
  assert.ok(audits.some(a => a.action === 'Restored one server from a backup' && /First/.test(a.details)));
  assert.match(r.lines.join(' '), /Other servers were not touched/);
});

test('a failure part way puts that server back exactly as it was', async () => {
  await world();
  const p = await backup();
  await change();
  p.tables.giveaways = p.tables.giveaways.map(r => (r.guild_id === G1 ? { ...r, prize: null } : r));   // a row the database will refuse
  const before = JSON.stringify(await db.api.selectAll('SELECT * FROM autoposts WHERE guild_id = ? ORDER BY id', [G1]));
  const cfgBefore = JSON.stringify(guildConfig.getGuildConfig(G1));
  const r = await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: G1 });
  assert.strictEqual(r.ok, false);
  assert.match(r.lines.join(' '), /previous data was put back/);
  assert.strictEqual(JSON.stringify(await db.api.selectAll('SELECT * FROM autoposts WHERE guild_id = ? ORDER BY id', [G1])), before);
  assert.strictEqual(JSON.stringify(guildConfig.getGuildConfig(G1)), cfgBefore);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ?', [G1]), 2, 'the later suggestion is still there');
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = 10'), 0, 'the entry deleted before the attempt stays deleted: the live state, not the backup');
});

test('rows whose ids another server uses now are refused before anything is changed', async () => {
  await world();
  const p = await backup();
  await db.api.run("UPDATE autoposts SET guild_id = ? WHERE id = 10", [G2]);   // an id from the backup is now a row of the other server
  const r = await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: G1 });
  assert.strictEqual(r.ok, false);
  assert.match(r.lines.join(' '), /belong to another server/);
  assert.deepStrictEqual(safety, [], 'stopped before the safety backup');
});

test('a server the bot has left, a server the backup does not hold, and a bad id are all refused', async () => {
  await world();
  const p = await backup();
  assert.match((await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: GONE })).lines.join(' '), /not in that server/);
  const c2 = { guilds: { cache: new Collection([[GONE, { id: GONE, name: 'Gone' }]]) } };
  assert.match((await restore.applyGuild({ client: c2, by: OWNER, parsed: p, guildId: GONE })).lines.join(' '), /holds nothing/);
  assert.match((await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: 'abc' })).lines.join(' '), /not a server ID/);
});

test('if the safety backup cannot be sent nothing changes', async () => {
  await world();
  const p = await backup();
  await change(); safetyOk = false;
  const r = await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: G1 });
  assert.strictEqual(r.ok, false);
  assert.match(r.lines.join(' '), /safety backup could not be sent/);
  assert.strictEqual(await count("SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND name = 'changed'", [G1]), 1);
});

test('a table the backup left out keeps what the server has now', async () => {
  await world();
  const p = await backup(); p.leftOut = ['birthdays']; delete p.tables.birthdays;
  await change();
  const r = await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: G1 });
  assert.ok(r.ok);
  assert.strictEqual(await count('SELECT COUNT(*) AS n FROM birthdays WHERE guild_id = ?', [G1]), 0, 'left alone, so still as it is now (deleted)');
  const pl = await restore.planGuild(p, G1);
  assert.match(pl.lines.join('\n'), /birthdays: left out of this backup/);
});

test('a backup with no settings for the server leaves its current settings alone', async () => {
  await world();
  const p = await backup(); delete p.docs['guild-config'][G1];
  await change();
  await restore.applyGuild({ client, by: OWNER, parsed: p, guildId: G1 });
  assert.strictEqual(guildConfig.getGuildConfig(G1).welcomeChannelId, '900000000000000099');
});

// ── The screens ──

const mk = (customId, extra = {}) => {
  const i = { customId, user: OWNER, client, last: null, replied: false, deferred: false, values: extra.values || null, fields: { getTextInputValue: (k) => (extra.fields || {})[k] ?? '' },
    isModalSubmit: () => !!extra.modal, isStringSelectMenu: () => !!extra.values, isButton: () => !extra.modal && !extra.values,
    update: async (v) => { i.last = v; }, reply: async (v) => { i.last = v; }, editReply: async (v) => { i.last = v; }, deferUpdate: async () => { i.deferred = true; }, showModal: async (m) => { i.modal = m; } };
  return i;
};
const text = (v) => JSON.stringify(v);
const comps = (i) => i.last.components.map(r => r.toJSON().components).flat();

test('the restore screens lead from the whole backup to one server and back', async () => {
  await world();
  const p = await backup(); await change();
  const nonce = 'abc123';
  owner._confirms.set(nonce, { kind: 'restore', userId: OWNER.id, expires: Date.now() + 60_000, parsed: p });
  const pick = mk(`owner:db_rone:${nonce}`); await owner.handle(pick, client);
  const menu = comps(pick).find(c => c.type === 3);
  assert.deepStrictEqual(menu.options.map(o => o.label).sort(), ['First', 'Second']);
  const ask = mk(`owner:db_rpick:${nonce}`, { values: [G1] }); await owner.handle(ask, client);
  assert.match(text(ask.last), /Restore First only/); assert.match(text(ask.last), /autoposts/);
  assert.strictEqual(await count("SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND name = 'changed'", [G1]), 1, 'asking changes nothing');
  const go = mk(`owner:db_rgoone:${nonce}:${G1}`); await owner.handle(go, client);
  assert.match(text(go.last), /Restore finished/);
  assert.strictEqual(await count("SELECT COUNT(*) AS n FROM autoposts WHERE guild_id = ? AND name = 'daily'", [G1]), 1);
  assert.ok(!owner._confirms.has(nonce), 'one use only');
  const again = mk(`owner:db_rgoone:${nonce}:${G1}`); await owner.handle(again, client);
  assert.match(text(again.last), /expired/);
});

test('a server can also be chosen by ID, someone else cannot use your confirmation, and Back returns to the full restore', async () => {
  await world();
  const p = await backup();
  const nonce = 'def456';
  owner._confirms.set(nonce, { kind: 'restore', userId: OWNER.id, expires: Date.now() + 60_000, parsed: p });
  const modal = mk(`owner:db_rid:${nonce}`); await owner.handle(modal, client);
  assert.match(text(modal.modal.toJSON()), /Server ID/);
  const bad = mk(`owner:db_ridsave:${nonce}`, { modal: true, fields: { id: 'nope' } }); await owner.handle(bad, client);
  assert.match(text(bad.last), /not a server ID/);
  const ok = mk(`owner:db_ridsave:${nonce}`, { modal: true, fields: { id: G2 } }); await owner.handle(ok, client);
  assert.match(text(ok.last), /Restore Second only/);
  const thief = mk(`owner:db_rone:${nonce}`); thief.user = { id: '222222222222222222' }; await owner.handle(thief, client);
  assert.match(text(thief.last), /expired/);
  const back = mk(`owner:db_rback:${nonce}`); await owner.handle(back, client);
  assert.match(text(back.last), /Restore everything/); assert.match(text(back.last), /Only one server/);
});
