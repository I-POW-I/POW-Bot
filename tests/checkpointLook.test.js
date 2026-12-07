// The "Do not post" warning: a server can pick or write its own message and colour, and reset to the standard red one.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const guilds = {}; const owner = {};
fake('guildConfig.js', { getGuildConfig: (id) => guilds[id] || {}, setGuildConfig: (id, patch) => { guilds[id] = { ...(guilds[id] || {}), ...patch }; }, listGuildIds: () => Object.keys(guilds) });
fake('globalConfig.js', { get: () => owner, update: (fn) => fn(owner), featureEnabled: () => true, isLocked: () => false });

const messages = require('../src/messages');
const checkpoint = require('../src/setupCheckpoint');

const vars = { server: 'Test', action: 'softbanned' };
const fieldsOf = (o) => ({ getTextInputValue: (k) => o[k] ?? '' });
const guild = { id: 'g1', name: 'Test' };

test('standard: red, the standard wording', () => {
  const r = messages.render('checkpoint.warning', 'g1', vars);
  assert.strictEqual(r.colour, 0xED4245);
  assert.match(r.title, /Do not post/);
});

test('a server can write its own message and colour', () => {
  const res = messages.setServerText('g1', 'checkpoint.warning', 'Stay out', 'Do not post, {server} will {action} you.', 0x3366FF);
  assert.ok(res.ok);
  const r = messages.render('checkpoint.warning', 'g1', vars);
  assert.strictEqual(r.colour, 0x3366FF);
  assert.strictEqual(r.title, 'Stay out');
  assert.match(r.description, /Test will softbanned you/);
});

test('editing the text keeps the colour; null goes back to red', () => {
  messages.setServerText('g1', 'checkpoint.warning', 'New title', 'New text');
  assert.strictEqual(messages.render('checkpoint.warning', 'g1', vars).colour, 0x3366FF);
  messages.setServerText('g1', 'checkpoint.warning', 'New title', 'New text', null);
  assert.strictEqual(messages.render('checkpoint.warning', 'g1', vars).colour, 0xED4245);
});

test('reset removes everything the server changed', () => {
  messages.setServerText('g1', 'checkpoint.warning', 'A', 'B', 0x112233);
  messages.setServerText('g1', 'checkpoint.warning', null, null);
  const r = messages.render('checkpoint.warning', 'g1', vars);
  assert.strictEqual(r.colour, 0xED4245);
  assert.match(r.title, /Do not post/);
});

test('other servers and other messages are not affected, and only this message takes a colour', () => {
  messages.setServerText('g1', 'checkpoint.warning', 'Mine', 'Mine', 0x00FF00);
  assert.strictEqual(messages.render('checkpoint.warning', 'g2', vars).colour, 0xED4245);
  const ok = messages.setServerText('g1', 'giveaway.post', 'T', 'B', 0x00FF00);
  assert.ok(ok.ok);
  assert.strictEqual(messages.serverText('g1', 'giveaway.post').colour, undefined, 'a message that does not allow a colour ignores it');
});

test('a locked message cannot be changed by the server', () => {
  messages.setServersMayChange('checkpoint.warning', false);
  assert.strictEqual(messages.setServerText('g1', 'checkpoint.warning', 'x', 'y').ok, false);
  assert.strictEqual(messages.render('checkpoint.warning', 'g1', vars).colour, 0xED4245, 'the server\'s old colour is not used while locked');
  messages.setServersMayChange('checkpoint.warning', true);
});

test('the screen shows a preview in the chosen colour, and the reset is only offered once something is changed', async () => {
  const calls = [];
  const interaction = { deferred: false, replied: false, isFromMessage: () => true, update: async (v) => { calls.push(v); } };
  const g = { id: 'g9', name: 'Test', channels: { cache: new Map() } };
  const open = () => checkpoint.handle(interaction, { guild: g, by: {}, action: 'look' });

  await open();
  const plain = calls.at(-1);
  assert.strictEqual(plain.embeds[1].data.color, 0xED4245);
  assert.strictEqual(plain.components[1].components[1].data.disabled, true, 'nothing to reset yet');
  assert.strictEqual(plain.components[0].components[0].options.length, 3, 'the three ready-made messages');

  messages.setServerText('g9', 'checkpoint.warning', 'Hi', 'There', 0x00AA55);
  await open();
  const changed = calls.at(-1);
  assert.strictEqual(changed.embeds[1].data.color, 0x00AA55);
  assert.strictEqual(changed.components[1].components[1].data.disabled, false);
  assert.match(changed.embeds[0].data.description, /#00AA55/);
});

test('the colour box takes hex, with or without #, and rejects anything else', () => {
  // saveLook is private: go through handle() with a modal submit
  const calls = [];
  const interaction = (fields) => ({ fields: fieldsOf(fields), deferred: false, replied: false, isFromMessage: () => true, update: async (v) => { calls.push(v); }, deferUpdate: async function () { this.deferred = true; }, editReply: async (v) => { calls.push(v); }, showModal: async () => {} });
  const run = (fields) => checkpoint.handle(interaction(fields), { guild: { ...guild, id: 'g7', channels: { cache: new Map() }, members: { me: {} } }, by: { tag: 'x' }, action: 'looksave' });
  return (async () => {
    await run({ title: 'T', body: 'B', colour: 'blue' });
    assert.match(calls.at(-1).embeds[0].data.description, /not a colour/);
    assert.strictEqual(messages.serverText('g7', 'checkpoint.warning'), null, 'nothing saved on a bad colour');
    await run({ title: '', body: 'B', colour: '' });
    assert.match(calls.at(-1).embeds[0].data.description, /cannot be empty/);
    await run({ title: 'T', body: 'B {nope}', colour: '33f' });
    assert.strictEqual(messages.serverText('g7', 'checkpoint.warning').colour, 0x3333FF);
    assert.match(calls.at(-1).embeds[0].data.description, /\{nope\}/);
    await run({ title: 'T', body: 'B', colour: '' });
    assert.strictEqual(messages.serverText('g7', 'checkpoint.warning').colour, undefined, 'an empty box means red');
  })();
});
