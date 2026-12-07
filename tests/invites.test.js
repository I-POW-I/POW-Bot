// The two invite links and the fix guides.
const test = require('node:test');
const assert = require('node:assert');

const invites = require('../src/invites');
const botPermissions = require('../src/botPermissions');
const guides = require('../src/fixGuides');
const fixes = require('../src/setupFixes');

test('no application id, no links (and no buttons)', () => {
  assert.strictEqual(invites.links(null, null), null);
  const saved = process.env.CLIENT_ID; delete process.env.CLIENT_ID;
  assert.deepStrictEqual(invites.buttons('1'), []);
  if (saved) process.env.CLIENT_ID = saved;
});

test('the standard link carries exactly the permissions the bot lists, the full link only Administrator', () => {
  const l = invites.links(null, '1234567890');
  const std = new URL(l.standard), full = new URL(l.full);
  assert.strictEqual(std.searchParams.get('client_id'), '1234567890');
  assert.strictEqual(std.searchParams.get('permissions'), botPermissions.permissionInteger());
  assert.strictEqual(std.searchParams.get('scope'), 'bot applications.commands');
  assert.strictEqual(full.searchParams.get('permissions'), '8');
  assert.ok(!(BigInt(botPermissions.permissionInteger()) & 8n), 'the normal invite never includes Administrator');
});

test('a link for one server is pinned to it', () => {
  const l = invites.links('555', '1234567890');
  assert.strictEqual(new URL(l.standard).searchParams.get('guild_id'), '555');
  assert.strictEqual(new URL(l.standard).searchParams.get('disable_guild_select'), 'true');
});

test('every guide is complete and fits Discord', () => {
  const ids = new Set();
  for (const g of guides.GUIDES) {
    assert.ok(!ids.has(g.id), 'unique id'); ids.add(g.id);
    assert.ok(g.title && g.see && g.why && g.steps.length >= 2, g.id);
    assert.ok(g.title.length <= 100 && g.see.length > 0);
    assert.ok([null, 'standard', 'full'].includes(g.link));
  }
  assert.ok(guides.GUIDES.length <= 25, 'fits one select menu');
});

test('the guide screens build, and a link button only appears when the guide has one and the id is set', () => {
  process.env.CLIENT_ID = '1234567890';
  const guild = { id: '42' };
  for (const g of guides.GUIDES) {
    const v = fixes.viewGuide(guild, {}, g.id);
    assert.ok(JSON.stringify(v.embeds[0].toJSON()).length < 6000, g.id);
    const row = v.components[0].components;
    assert.ok(row.length <= 5);
    const links = row.filter(b => b.data.url);
    assert.strictEqual(links.length, g.link ? 1 : 0, g.id);
  }
  const list = fixes.viewList(guild, {});
  assert.ok(list.embeds[0].data.description.length <= 4000);
  assert.strictEqual(list.components[0].components[0].options.length, guides.GUIDES.length);
  assert.match(fixes.viewGuide(guild, {}, 'nope').embeds[0].data.description, /does not exist/);
});

test('the permission check points at the right guides', () => {
  const ids = guides.forCheck({ roleAbove: true, missing: false, blind: true, noAudit: true }).map(g => g.id);
  assert.deepStrictEqual(ids, ['role-too-low', 'channel-blocked', 'audit-log']);
  assert.deepStrictEqual(guides.forCheck({}), []);
});
