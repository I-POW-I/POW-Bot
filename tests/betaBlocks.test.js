// Beta features (on only for servers the owner lists) and temporary blocks (a block that ends by itself).
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };
fake('settingsStore.js', { read: () => null, write: () => true, flush: async () => {}, isPostgres: () => false });
fake('logger.js', { log: () => {}, warnOnce: () => {} });
fake('guildConfig.js', { getGuildConfig: () => ({}), setGuildConfig: () => {} });

const gc = require('../src/globalConfig');
const features = require('../src/features');
test.beforeEach(() => { gc._reset(); });

test('a fresh install starts with Feeds and Templates in beta, open to no server', () => {
  assert.deepStrictEqual(features.inBeta().sort(), ['feeds', 'serverTemplates']);
  assert.strictEqual(features.on('feeds', 'G1'), false);
  assert.strictEqual(features.on('serverTemplates', 'G1'), false);
  assert.strictEqual(features.on('giveaways', 'G1'), true, 'other features are untouched');
});

test('a server the owner adds can use the feature, others still cannot', () => {
  assert.ok(features.setBetaGuild('feeds', 'G1', true));
  assert.strictEqual(features.on('feeds', 'G1'), true);
  assert.strictEqual(features.on('feeds', 'G2'), false);
  assert.deepStrictEqual(features.betaGuilds('feeds'), ['G1']);
  features.setBetaGuild('feeds', 'G1', false);
  assert.strictEqual(features.on('feeds', 'G1'), false);
});

test('taking a feature out of beta opens it to every server, and putting it back remembers the list', () => {
  features.setBetaGuild('feeds', 'G1', true);
  features.setBeta('feeds', false);
  assert.strictEqual(features.on('feeds', 'G9'), true);
  assert.ok(!features.inBeta().includes('feeds'));
  features.setBeta('feeds', true);
  assert.strictEqual(features.on('feeds', 'G9'), false);
  features.setBeta('feeds', true);                      // switching it on twice keeps the servers
  features.setBetaGuild('feeds', 'G1', true); features.setBeta('feeds', true);
  assert.deepStrictEqual(features.betaGuilds('feeds'), ['G1']);
});

test('taking a feature out of beta is remembered, the launch default is not applied again', () => {
  features.setBeta('feeds', false);
  const saved = JSON.parse(JSON.stringify(gc.get()));
  assert.strictEqual(saved.betaSeeded, true);
  assert.ok(!saved.beta.feeds);
});

test('beta does not weaken the other switches', () => {
  features.setBetaGuild('feeds', 'G1', true);
  features.setLock('G1', 'feeds', true);
  assert.strictEqual(features.on('feeds', 'G1'), false, 'a lock still wins');
  features.setLock('G1', 'feeds', false);
  features.setGlobal('feeds', false);
  assert.strictEqual(features.on('feeds', 'G1'), false, 'the global switch still wins');
});

test('beta guild list can only change while the feature is in beta, and unknown names are refused', () => {
  assert.strictEqual(features.setBetaGuild('giveaways', 'G1', true), false);
  assert.strictEqual(features.setBeta('not-a-feature', true), false);
});

test('a server held back by beta is told so, not that the feature is switched off', () => {
  const plain = (r) => JSON.stringify(r.embeds[0].toJSON());
  assert.match(plain(features.offReply('feeds', 'G1', 'Test server')), /beta/i);
  features.setLock('G1', 'feeds', true); features.setBetaGuild('feeds', 'G1', true);
  assert.match(plain(features.offReply('feeds', 'G1', 'Test server')), /switched off/i);
});

test('a temporary block works until it ends, then the person can use the bot again', () => {
  const now = Date.now();
  gc.update(s => { s.blacklist.users.U1 = { reason: 'x', at: now, by: 'owner', until: now + 60_000 }; s.blacklist.guilds.G1 = { reason: null, at: now, by: 'owner', until: now - 1 }; s.blacklist.users.U2 = { reason: null, at: now, by: 'owner' }; });
  assert.strictEqual(gc.isUserBanned('U1'), true);
  assert.strictEqual(gc.isGuildBanned('G1'), false, 'an ended block no longer applies, even before it is cleared away');
  assert.strictEqual(gc.isUserBanned('U2'), true, 'a block with no end stays');
  assert.deepStrictEqual(Object.keys(gc.activeBlocks().users).sort(), ['U1', 'U2']);
});

test('finished blocks are removed and reported, running ones are kept', () => {
  const now = Date.now();
  gc.update(s => { s.blacklist.users.U1 = { at: now, until: now - 1000 }; s.blacklist.users.U2 = { at: now, until: now + 60_000 }; s.blacklist.guilds.G1 = { at: now, until: now - 5 }; });
  const lifted = gc.pruneBlocks();
  assert.deepStrictEqual(lifted.map(l => `${l.kind}:${l.id}`).sort(), ['server:G1', 'user:U1']);
  assert.deepStrictEqual(Object.keys(gc.get().blacklist.users), ['U2']);
  assert.deepStrictEqual(gc.pruneBlocks(), [], 'nothing to do the second time');
});

test('the audit keeps the last 1000 changes', () => {
  for (let i = 0; i < 1005; i++) gc.pushAudit({ action: `a${i}` });
  const a = gc.get().audit;
  assert.strictEqual(a.length, 1000);
  assert.strictEqual(a[0].action, 'a5');
});
