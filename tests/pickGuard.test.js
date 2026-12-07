// Channel pickers: the person choosing has to be able to see the channel.
const test = require('node:test');
const assert = require('node:assert');
const { Collection, PermissionFlagsBits: P } = require('discord.js');
const guard = require('../src/pickGuard');

const channel = (id, canSee) => ({ id, toString: () => `<#${id}>`, permissionsFor: () => (canSee === null ? null : { has: (f) => canSee && f === P.ViewChannel }) });
const pick = (channels, extra = {}) => {
  const cache = new Collection(channels.map(c => [c.id, c]));
  const i = { guild: { channels: { cache } }, member: { id: 'u' }, user: { id: 'u' }, channels: new Collection(channels.map(c => [c.id, { id: c.id }])), isChannelSelectMenu: () => true, replies: [], reply: async function (v) { this.replies.push(v); }, ...extra };
  return i;
};

test('a channel the person can see is accepted and nothing is said', async () => {
  const i = pick([channel('1', true)]);
  assert.strictEqual(await guard.refuse(i), false);
  assert.strictEqual(i.replies.length, 0);
});

test('a channel hidden from the person is refused, privately, and names the channel', async () => {
  const i = pick([channel('1', true), channel('2', false)]);
  assert.strictEqual(await guard.refuse(i), true);
  assert.strictEqual(i.replies.length, 1);
  assert.match(i.replies[0].content, /<#2>/);
  assert.doesNotMatch(i.replies[0].content, /<#1>/);
  assert.deepStrictEqual(i.replies[0].allowedMentions, { parse: [] });
});

test('buttons, menus of other kinds and unknown channels pass straight through', async () => {
  assert.strictEqual(await guard.refuse({ isChannelSelectMenu: () => false }), false);
  assert.strictEqual(await guard.refuse({ isButton: () => true }), false);
  assert.strictEqual(await guard.refuse(pick([channel('3', null)])), false, 'when it cannot be worked out, the bot\'s own checks decide');
  assert.strictEqual(await guard.refuse(pick([], { channels: new Collection() })), false);
});

test('the /setup entry point refuses a hidden channel before any page sees it', async () => {
  const { PermissionFlagsBits } = require('discord.js');
  const setup = require('../src/setup');
  const i = pick([channel('9', false)], { customId: 'setup:logs:chn', memberPermissions: { has: (f) => f === PermissionFlagsBits.ManageGuild } });
  assert.strictEqual(await setup.handleInteraction(i, {}), true);
  assert.strictEqual(i.replies.length, 1);
  assert.match(i.replies[0].content, /can't see/);
});
