// Small community features: suggestions, custom replies, planned events and stat channels. Failure cases that used to lose or mix up data.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
const store = {};
fake('guildConfig.js', { getGuildConfig: (id) => store[id] || (store[id] = {}), setGuildConfig: (id, patch) => { store[id] = { ...(store[id] || {}), ...patch }; }, getLogChannel: () => null });
fake('logger.js', { log: () => {} });
fake('diagnostics.js', { audit: () => {} });
fake('features.js', { on: () => true });
fake('limits.js', { of: () => 25 });
fake('messages.js', { plain: (k) => `msg:${k}`, render: () => ({ title: 't', description: 'd' }), embedOf: () => ({}) });

const { install } = require('./helpers/testDb');
let suggestions, replies, events, stats;
test.before(async () => {
  await install();
  suggestions = require('../src/suggestions'); replies = require('../src/customReplies'); events = require('../src/serverEvents'); stats = require('../src/statChannels');
});
const db = () => require('../src/database');

const guildWith = (send) => ({ id: 'g1', name: 'G', channels: { fetch: async () => ({ id: 'c1', isTextBased: () => true, send }) } });

test('a suggestion is saved with its own post, even when someone else suggests at the same moment', async () => {
  store.g1 = { suggestOn: true, suggestChannelId: 'c1' };
  let n = 0;
  const guild = guildWith(async () => ({ id: `m${++n}` }));
  const [a, b] = await Promise.all([suggestions.submit(guild, { id: 'u1' }, 'first idea'), suggestions.submit(guild, { id: 'u2' }, 'second idea')]);
  assert.ok(a.ok && b.ok);
  const rows = await db().selectAll('SELECT author_id, text, message_id FROM suggestions ORDER BY id');
  assert.strictEqual(rows.length, 2);
  assert.ok(rows.every(r => r.message_id), 'both have a post');
  assert.strictEqual(rows.find(r => r.author_id === 'u1').text, 'first idea');
  assert.strictEqual(rows.find(r => r.author_id === 'u2').text, 'second idea');
});

test('a suggestion that could not be posted is not kept', async () => {
  store.g1 = { suggestOn: true, suggestChannelId: 'c1' };
  const before = (await db().selectAll('SELECT id FROM suggestions')).length;
  const r = await suggestions.submit(guildWith(async () => { throw new Error('Missing Access'); }), { id: 'u3' }, 'lost idea');
  assert.strictEqual(r.ok, false);
  assert.strictEqual((await db().selectAll('SELECT id FROM suggestions')).length, before);
});

test('a custom reply comes back as the one just made, and a bad cooldown falls back to 5 seconds', async () => {
  const r = await replies.add({ guildId: 'g1', kind: 'command', trigger: '!Rules', reply: 'Be kind', cooldown: 'abc', by: 'u1' });
  assert.strictEqual(r.trigger, 'rules');
  assert.strictEqual(Number(r.cooldown_s), 5);
  const k = await replies.add({ guildId: 'g1', kind: 'keyword', trigger: 'rules', reply: 'See #rules', cooldown: 99999, by: 'u1' });
  assert.strictEqual(k.kind, 'keyword');
  assert.strictEqual(Number(k.cooldown_s), 3600);
});

test('a planned event is only forgotten when Discord says it is gone, not when the answer fails', async () => {
  const plan = { repeat: 'weekly', remind: 0, reminded: false, name: 'Game night', startMs: Date.now() + 1e7 };
  store.g1 = { eventPlans: { e1: plan } };
  const client = (fetch) => ({ guilds: { cache: new Map([['g1', { id: 'g1', name: 'G', scheduledEvents: { fetch } }]]) } });
  await events.tick(client(async () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); }));
  assert.ok(store.g1.eventPlans.e1, 'a failed answer keeps the plan');
  await events.tick(client(async () => { throw Object.assign(new Error('Unknown event'), { code: 10070 }); }));
  assert.strictEqual(store.g1.eventPlans.e1, undefined, 'a deleted event is forgotten');
});

test('stat channels are left alone while Discord reports the server as down', async () => {
  store.g2 = { statChannels: [{ id: 'ch1', stat: 'members', at: 0 }] };
  const guild = { id: 'g2', name: 'Down', available: false, channels: { cache: new Map() }, memberCount: 5 };
  await stats.tick({ guilds: { cache: new Map([['g2', guild]]) } });
  assert.strictEqual(store.g2.statChannels.length, 1);
  guild.available = true;
  await stats.tick({ guilds: { cache: new Map([['g2', guild]]) } });
  assert.strictEqual(store.g2.statChannels.length, 0, 'a channel that is really gone is dropped');
});
