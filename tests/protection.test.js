// Protection levels: start Off, a level only changes what it lists, the preview matches, and the last change can be undone.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const config = {};
require.cache[src('guildConfig.js')] = { id: src('guildConfig.js'), filename: src('guildConfig.js'), loaded: true, exports: {
  getGuildConfig: (id) => config[id] || {}, setGuildConfig: (id, patch) => { config[id] = { ...(config[id] || {}), ...patch }; },
  getLogChannel: () => null, listGuildIds: () => Object.keys(config),
} };

const protection = require('../src/protection');
const raid = require('../src/raid');
const automod = require('../src/automod');
const nuke = require('../src/antinuke');
const page = require('../src/setupProtection');

test('a new server has protection off', () => {
  assert.strictEqual(protection.current('new'), 'off');
  assert.strictEqual(raid.settings('new').enabled, false);
  assert.strictEqual(automod.settings('new').enabled, false);
  assert.strictEqual(nuke.settings('new').enabled, false);
});

test('every level can be applied, is recognised afterwards, and changes the three parts', () => {
  for (const level of ['light', 'standard', 'strict']) {
    const id = `g-${level}`;
    assert.ok(protection.apply(id, level).ok);
    assert.strictEqual(protection.current(id), level, level);
    assert.strictEqual(raid.settings(id).enabled, true);
    assert.strictEqual(automod.settings(id).enabled, true);
    assert.strictEqual(nuke.settings(id).enabled, true);
  }
  assert.strictEqual(raid.settings('g-light').response, 'alert', 'light never starts raid mode');
  assert.strictEqual(nuke.settings('g-light').response, 'alert', 'light never removes anyone\'s roles');
  assert.strictEqual(raid.settings('g-strict').gateEnabled, true);
  assert.strictEqual(nuke.settings('g-strict').level, 'full');
  assert.strictEqual(nuke.settings('g-strict').limits.channelDelete, 2);
  assert.strictEqual(nuke.settings('g-standard').limits.channelDelete, 3, 'the standard limits are the normal ones');
});

test('a level leaves everything else the server chose alone', () => {
  config.keep = {
    automod: { enabled: false, logChannelId: 'L1', exemptRoleIds: ['r1'], exemptChannelIds: ['c1'], filters: { words: { on: true, response: 'delete', list: ['badword'] } } },
    raid: { alertChannelId: 'A1', pingRoleId: 'P1' }, nukeTrusted: ['u1'], logChannels: { modlog: 'M1' },
  };
  protection.apply('keep', 'standard');
  const a = automod.settings('keep'), r = raid.settings('keep');
  assert.strictEqual(a.logChannelId, 'L1');
  assert.deepStrictEqual(a.exemptRoleIds, ['r1']);
  assert.deepStrictEqual(a.exemptChannelIds, ['c1']);
  assert.deepStrictEqual(a.filters.words.list, ['badword'], 'blocked words are kept');
  assert.strictEqual(a.filters.words.on, true, 'a filter the level does not list is not switched off');
  assert.strictEqual(r.alertChannelId, 'A1');
  assert.strictEqual(r.pingRoleId, 'P1');
  assert.deepStrictEqual(nuke.settings('keep').trusted, ['u1']);
  assert.strictEqual(config.keep.logChannels.modlog, 'M1');
});

test('own settings are reported as custom, and Off switches everything off', () => {
  protection.apply('c1', 'standard');
  raid.patch('c1', { joins: 20 });
  assert.strictEqual(protection.current('c1'), 'custom');
  protection.apply('c1', 'off');
  assert.strictEqual(protection.current('c1'), 'off');
  assert.strictEqual(raid.settings('c1').enabled, false);
  assert.strictEqual(nuke.settings('c1').enabled, false);
});

test('undo puts back exactly what was there before the last change, once', () => {
  config.u = { raid: { joins: 11, seconds: 20, enabled: true }, nukeEnabled: true, nukeResponse: 'ban', nukeLimits: { ban: 9 } };
  const before = { raid: raid.settings('u'), auto: automod.settings('u'), nuke: nuke.settings('u') };
  assert.strictEqual(protection.canUndo('u'), false);
  protection.apply('u', 'strict');
  assert.notDeepStrictEqual(raid.settings('u'), before.raid);
  assert.ok(protection.canUndo('u'));
  assert.ok(protection.undo('u').ok);
  assert.deepStrictEqual(raid.settings('u'), before.raid);
  assert.deepStrictEqual(automod.settings('u'), before.auto);
  assert.deepStrictEqual(nuke.settings('u'), before.nuke);
  assert.strictEqual(protection.undo('u').ok, false);
  assert.strictEqual(nuke.settings('u').limits.ban, 9);
});

test('the preview says what will change, and nothing when nothing does', () => {
  const lines = protection.plan('p1', 'standard').join('\n');
  assert.match(lines, /Raid protection.*8 joins in 30 seconds/);
  assert.match(lines, /scam links \(time out\)/);
  assert.match(lines, /Anti-nuke/);
  assert.deepStrictEqual(protection.plan('p-off', 'off'), [], 'turning off what is already off says nothing');
  assert.deepStrictEqual(protection.plan('p1', 'nope'), []);
});

test('the screen builds within Discord limits and the apply button is disabled for the current level', () => {
  const guild = { id: 'g-standard', name: 'T', members: { me: { permissions: { has: () => true } } } };
  const v = page.view(guild, {}, 'standard');
  assert.ok(JSON.stringify(v.embeds[0].toJSON()).length < 6000);
  const [menu, buttons] = v.components.map(r => r.components);
  assert.strictEqual(menu[0].options.length, 4);
  assert.strictEqual(buttons[0].data.disabled, true, 'standard is already applied');
  const other = page.view(guild, {}, 'strict');
  assert.strictEqual(other.components[1].components[0].data.disabled, false);
  assert.ok(other.embeds[0].data.fields.length === 2);
});
