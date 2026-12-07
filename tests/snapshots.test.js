// Scheduled snapshots: the schedule only needs the newest time, never the saved contents.
const test = require('node:test');
const assert = require('node:assert');
const testDb = require('./helpers/testDb');

let db, snapshots, selects = [];
const configs = { g1: { snapshotsOn: true, snapshotHours: 24 }, g2: { snapshotsOn: true, snapshotHours: 24 } };
test.before(async () => {
  db = await testDb.install();
  const real = db.api.selectAll;
  db.api.selectAll = (sql, p) => { selects.push(sql); return real(sql, p); };
  const gc = require.resolve('../src/guildConfig.js');
  require.cache[gc] = { id: gc, filename: gc, loaded: true, exports: { getGuildConfig: (id) => configs[id] || {}, setGuildConfig: () => {} } };
  snapshots = require('../src/snapshots');
});

const add = (guild, at, reason, roles = 2) => db.api.run('INSERT INTO snapshots (guild_id, taken_at, reason, data) VALUES (?, ?, ?, ?)', [guild, at, reason, JSON.stringify({ roles: Array(roles).fill({}), channels: [{}] })]);

test('list gives counts when asked and skips reading the contents when not', async () => {
  await add('g1', 1000, 'Scheduled', 3); await add('g1', 2000, 'Before incident', 5);
  selects = [];
  const full = await snapshots.list('g1');
  assert.deepStrictEqual(full.map(r => [r.at, r.roles, r.channels]), [[2000, 5, 1], [1000, 3, 1]]);
  assert.match(selects.at(-1), /data/);
  selects = [];
  const light = await snapshots.list('g1', { counts: false });
  assert.deepStrictEqual(light.map(r => r.at), [2000, 1000]);
  assert.doesNotMatch(selects.at(-1), /\bdata\b/);
});

test('a damaged snapshot still shows in the list instead of breaking it', async () => {
  await db.api.run("INSERT INTO snapshots (guild_id, taken_at, reason, data) VALUES ('g3', 5, 'Scheduled', 'not json')");
  const rows = await snapshots.list('g3');
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].roles, 0);
});

test('the schedule decides from the newest time with one small query', async () => {
  const taken = [];
  snapshots.take = undefined;   // the real take() needs a real server; the schedule only has to decide who is due
  const client = { guilds: { cache: new Map([['g1', { id: 'g1', name: 'one' }], ['g2', { id: 'g2', name: 'two' }]]) } };
  selects = [];
  // g1's newest snapshot is at 2000, so "now" a few hours later is not due; g2 has none, so it is due (take fails here, which tick logs and counts)
  const n = await snapshots.tick(client, 2000 + 3 * 3_600_000);
  assert.strictEqual(n, 1, 'only the server with no snapshot is due');
  assert.ok(!selects.some(q => /\bdata\b/.test(q)), 'no snapshot contents were read');
  assert.ok(await snapshots.latestAt('g1') === 2000 && await snapshots.latestAt('nobody') === null);
  void taken;
});
