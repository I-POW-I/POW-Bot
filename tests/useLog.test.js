// The command and button logs share one writer: it posts to the log channel when there is one, and never throws.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
let dest = 'chan-1';
const calls = [];
require.cache[src('logs.js')] = { id: src('logs.js'), filename: src('logs.js'), loaded: true, exports: { dest: (guild, type, who) => { calls.push({ type, who }); return dest; } } };
const { _writeUseLog: write } = require('../events/interactionCreate');

const sent = [];
const client = { channels: { fetch: async (id) => (id === 'chan-1' ? { isTextBased: () => true, send: async (m) => { sent.push(m); } } : null) } };
const interaction = { guild: { id: 'g' }, user: { id: 'u', tag: 'Sam#0', displayAvatarURL: () => 'https://cdn.example.test/a.png' }, member: { toString: () => '<@u>' }, channel: { id: 'c' }, channelId: 'c' };

test('a command or button is written to the log channel with who, where and what', async () => {
  await write(client, interaction, 'cmdSlash', 0x5865F2, '/serverinfo', [{ name: 'Options', value: 'a', inline: false }]);
  assert.strictEqual(sent.length, 1);
  const e = sent[0].embeds[0].toJSON();
  assert.strictEqual(e.title, '/serverinfo');
  assert.deepStrictEqual(e.fields.map(f => f.name), ['Used by', 'Channel', 'Options']);
  assert.strictEqual(calls.at(-1).type, 'cmdSlash');
  await write(client, interaction, 'cmdButton', 0x9C59D1, 'Button: Join');
  assert.strictEqual(sent[1].embeds[0].toJSON().title, 'Button: Join');
  assert.strictEqual(calls.at(-1).type, 'cmdButton');
});

test('nothing is written when the log is off, the channel is gone, or it is a DM', async () => {
  const before = sent.length;
  dest = null; await write(client, interaction, 'cmdSlash', 1, 't');
  dest = 'missing'; await write(client, interaction, 'cmdSlash', 1, 't');
  dest = 'chan-1'; await write(client, { ...interaction, guild: null }, 'cmdSlash', 1, 't');
  assert.strictEqual(sent.length, before);
});

test('a failure while writing never reaches the command', async () => {
  const broken = { channels: { fetch: async () => ({ isTextBased: () => true, send: async () => { throw new Error('Missing Permissions'); } }) } };
  await assert.doesNotReject(write(broken, interaction, 'cmdSlash', 1, 't'));
});
