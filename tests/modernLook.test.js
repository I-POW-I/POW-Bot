// The new panel look: /setup and /owner screens sent as Discord's components layout, with every limit Discord sets and a way back.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

const cfg = { uiStyle: {} }, glob = { features: {}, uiOverrides: {} };
fake('guildConfig.js', { getGuildConfig: () => cfg });
fake('globalConfig.js', { get: () => glob, featureEnabled: (k) => glob.features[k] !== false });
fake('logger.js', { log: () => {} });

const discord = require('discord.js');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags } = discord;
const modern = require('../src/ui/modern');

const V2 = MessageFlags.IsComponentsV2, EPH = MessageFlags.Ephemeral;
const btn = (id, label = 'Go') => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Secondary);
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const screen = (extra = {}) => ({
  embeds: [new EmbedBuilder().setColor(0x5865F2).setTitle('Logs').setDescription('Pick where logs go.').addFields({ name: 'Voice', value: 'on', inline: true }, { name: 'Notes', value: 'a longer value\nover two lines' }).setFooter({ text: 'Setup' })],
  components: [row(btn('setup:home', 'Back'))], ...extra,
});

const reset = () => { cfg.uiStyle = {}; glob.features = {}; glob.uiOverrides = {}; };

// a stand-in for an interaction: records what reaches discord.js
class Fake {
  constructor(o = {}) { Object.assign(this, { calls: [], deferred: false, replied: false, guildId: 'g1', failures: [] }, o); }
  async _do(kind, p) { const f = this.failures.shift(); this.calls.push([kind, p]); if (f) throw f; return { kind }; }
  async deferReply() { this.deferred = true; return {}; }
  async deferUpdate() { this.deferred = true; return {}; }
  async reply(p) { const r = await this._do('reply', p); this.replied = true; return r; }
  async followUp(p) { return this._do('followUp', p); }
  async editReply(p) { const r = await this._do('editReply', p); this.replied = true; return r; }
  async update(p) { const r = await this._do('update', p); this.replied = true; return r; }
}
for (const n of ['reply', 'followUp', 'editReply', 'update']) modern._wrap(Fake.prototype, n);
modern._tag(Fake.prototype, 'deferReply', 'reply');
modern._tag(Fake.prototype, 'deferUpdate', 'update');

const command = (name = 'setup', o = {}) => new Fake({ commandName: name, ...o });
const button = (id, v2, o = {}) => new Fake({ customId: id, message: { flags: { has: (f) => v2 && f === V2 }, components: [] }, ...o });
const sent = (i) => i.calls.at(-1)[1];
const isV2 = (p) => (Number(new discord.MessageFlagsBitField(p.flags ?? 0).bitfield) & V2) !== 0;

test('a screen becomes one container: accent colour, heading, short fields on one line, long ones under their name, the buttons inside', () => {
  const out = modern.toModern(screen(), { withFlags: true });
  assert.strictEqual(out.embeds, undefined);
  assert.strictEqual(out.content, undefined);
  assert.strictEqual(out.components.length, 1);
  const c = out.components[0].toJSON();
  assert.strictEqual(c.type, 17);
  assert.strictEqual(c.accent_color, 0x5865F2);
  const texts = c.components.filter(x => x.type === 10).map(x => x.content);
  assert.match(texts[0], /^## Logs\nPick where logs go\.$/);
  assert.match(texts[1], /\*\*Voice:\*\* on\n\n\*\*Notes\*\*\na longer value\nover two lines/);
  assert.strictEqual(texts[2], '-# Setup');
  assert.ok(c.components.some(x => x.type === 1), 'the buttons are inside the card');
});

test('a new message keeps its private flag, an edit only says it is in the new layout', () => {
  const p = screen({ flags: [EPH] });
  assert.strictEqual(modern.toModern(p, { withFlags: true }).flags, V2 | EPH);
  assert.strictEqual(modern.toModern(p, { withFlags: false }).flags, V2);
  assert.strictEqual(modern.toModern({ ...screen(), ephemeral: true }, { withFlags: true }).flags, V2 | EPH);
});

test('text from a page with a preview: two cards, the buttons under both', () => {
  const p = screen();
  p.embeds.push(new EmbedBuilder().setColor(0xED4245).setTitle('Preview').setDescription('what members see'));
  const out = modern.toModern(p, { withFlags: false });
  assert.deepStrictEqual(out.components.map(c => c.toJSON().type), [17, 17, 1]);
  assert.strictEqual(out.components[1].toJSON().accent_color, 0xED4245);
});

test('the text of the whole message is kept inside Discord\'s 4000 characters', () => {
  const big = new EmbedBuilder().setTitle('T').setDescription('d'.repeat(3000)).addFields(...Array.from({ length: 10 }, (_, i) => ({ name: `Field ${i}`, value: 'v'.repeat(900) }))).setFooter({ text: 'foot' });
  const out = modern.toModern({ embeds: [big], components: [] }, { withFlags: false });
  const chars = out.components[0].toJSON().components.filter(x => x.type === 10).reduce((a, x) => a + x.content.length, 0);
  assert.ok(chars <= modern.MAX_TEXT, `${chars} characters`);
});

test('five full rows still fit the 40 components Discord allows', () => {
  const rows = Array.from({ length: 5 }, (_, r) => row(...Array.from({ length: 5 }, (_, i) => btn(`setup:x:${r}${i}`, `B${r}${i}`))));
  const out = modern.toModern({ embeds: [screen().embeds[0]], components: rows }, { withFlags: false });
  const n = out.components.reduce((a, c) => a + modern.count(c.toJSON()), 0);
  assert.ok(n <= modern.MAX_COMPONENTS, `${n} components`);
  assert.strictEqual(JSON.stringify(out.components.map(c => c.toJSON())).match(/"custom_id"/g).length, 25, 'no button is lost');
});

test('a menu counts too, and a clipped mention does not leave half a tag', () => {
  const menu = row(new StringSelectMenuBuilder().setCustomId('setup:pick').addOptions(Array.from({ length: 25 }, (_, i) => ({ label: `o${i}`, value: `${i}` }))));
  const out = modern.toModern({ embeds: [screen().embeds[0]], components: [menu] }, { withFlags: false });
  assert.ok(out.components.reduce((a, c) => a + modern.count(c.toJSON()), 0) <= modern.MAX_COMPONENTS);
  assert.strictEqual(modern.clip('hello <@12345678901234', 14), 'hello…');
  assert.strictEqual(modern.clip('short', 50), 'short');
});

test('plain text with buttons becomes a card; text alone is a text block; nothing at all still has something to show', () => {
  const a = modern.toModern({ content: 'Not allowed.', components: [row(btn('setup:home'))] }, { withFlags: false });
  assert.strictEqual(a.components[0].toJSON().type, 17);
  const b = modern.toModern({ content: 'Not allowed.' }, { withFlags: false });
  assert.strictEqual(b.components[0].toJSON().type, 10);
  const c = modern.toModern({ components: [] }, { withFlags: false });
  assert.strictEqual(c.components[0].toJSON().type, 10);
});

// ── which look ──

test('/setup and /owner open in the new look; other commands and previews do not', async () => {
  reset();
  const a = command('setup'); await a.reply({ ...screen(), flags: [EPH] });
  assert.ok(isV2(sent(a)) && (sent(a).flags & EPH), 'private and new');
  const o = command('owner', { guildId: null }); await o.reply(screen({ components: [row(btn('owner:home'))], flags: [EPH] }));
  assert.ok(isV2(sent(o)));
  const other = command('help'); await other.reply(screen());
  assert.ok(!isV2(sent(other)) && sent(other).embeds, 'help is untouched');
  const preview = command('setup'); await preview.reply({ embeds: [new EmbedBuilder().setTitle('Welcome')], components: [row(btn('verify:go'))] });
  assert.ok(!isV2(sent(preview)), 'a real post shown as a preview is not a screen');
});

test('a screen follows the look it started with', async () => {
  reset();
  const v2 = button('setup:logs', true); await v2.update(screen());
  assert.ok(isV2(sent(v2)) && sent(v2).flags === V2, 'an edit of a new-look message stays new');
  const old = button('setup:logs', false); await old.update(screen());
  assert.ok(!isV2(sent(old)) && sent(old).embeds, 'an old classic screen is left alone');
  glob.features.modernPanels = false;
  const still = button('setup:logs', true); await still.update(screen());
  assert.ok(isV2(sent(still)), 'switching the look off does not break a screen that is already open');
  const fresh = command('setup'); await fresh.reply({ ...screen(), flags: [EPH] });
  assert.ok(!isV2(sent(fresh)), 'but it applies to the next one that is opened');
});

test('edits after a defer follow the right message', async () => {
  reset();
  const a = button('setup:logs', true); await a.deferUpdate(); await a.editReply(screen());
  assert.ok(isV2(sent(a)) && sent(a).flags === V2);
  const b = button('setup:logs', false); await b.deferUpdate(); await b.editReply(screen());
  assert.ok(!isV2(sent(b)));
  const c = command('setup'); await c.deferReply(); await c.editReply({ ...screen(), flags: [EPH] });
  assert.ok(isV2(sent(c)) && sent(c).flags === V2, 'a deferred first answer is a new message, and the edit does not repeat the private flag');
  const d = command('setup'); await d.deferReply(); await d.reply({ ...screen(), flags: [EPH] });
  assert.strictEqual(d.calls.at(-1)[0], 'editReply', 'a reply after a defer is sent as the edit it really is');
  assert.ok(isV2(sent(d)));
  const e = command('setup'); await e.reply({ ...screen(), flags: [EPH] }); await e.editReply(screen());
  assert.ok(isV2(sent(e)), 'editing what was just sent stays in the new look');
});

test('a server can keep classic embeds for its setup screens, and the owner can force a server', async () => {
  reset(); cfg.uiStyle = { setup: 'embed' };
  const a = command('setup'); await a.reply({ ...screen(), flags: [EPH] }); assert.ok(!isV2(sent(a)));
  reset(); cfg.uiStyle = { all: 'embed' };
  const b = command('setup'); await b.reply({ ...screen(), flags: [EPH] }); assert.ok(!isV2(sent(b)));
  reset(); cfg.uiStyle = { all: 'embed', setup: 'card' };
  const c = command('setup'); await c.reply({ ...screen(), flags: [EPH] }); assert.ok(isV2(sent(c)), 'an explicit choice for setup wins over "everything"');
  reset(); glob.uiOverrides = { g1: 'embed' };
  const d = command('setup'); await d.reply({ ...screen(), flags: [EPH] }); assert.ok(!isV2(sent(d)));
  reset(); cfg.uiStyle = { setup: 'embed' };
  const o = command('owner', { guildId: 'g1' }); await o.reply(screen({ components: [row(btn('owner:home'))] }));
  assert.ok(isV2(sent(o)), 'a server\'s choice never changes the owner screens');
});

// ── when Discord says no ──

test('a new screen Discord refuses is sent classic instead', async () => {
  reset();
  const err = Object.assign(new Error('Invalid Form Body'), { code: 50035 });
  const a = command('setup', { failures: [err] }); await a.reply({ ...screen(), flags: [EPH] });
  assert.strictEqual(a.calls.length, 2);
  assert.ok(!isV2(sent(a)) && sent(a).embeds, 'the second try is the classic one');
  await a.editReply(screen());
  assert.ok(!isV2(sent(a)), 'and the screen stays classic from then on');
});

test('an error that is not about the message is not retried', async () => {
  reset();
  const err = Object.assign(new Error('Unknown interaction'), { code: 10062 });
  const a = command('setup', { failures: [err] });
  await assert.rejects(a.reply({ ...screen(), flags: [EPH] }), /Unknown interaction/);
  assert.strictEqual(a.calls.length, 1);
});

test('a screen already in the new look that cannot be sent gets a card saying so', async () => {
  reset();
  const err = () => Object.assign(new Error('Invalid Form Body'), { code: 50035 });
  const a = button('setup:logs', true, { failures: [err(), err()] }); await a.update(screen());
  assert.strictEqual(a.calls.length, 3);
  assert.ok(isV2(sent(a)) && /could not be shown/.test(JSON.stringify(sent(a).components.map(c => c.toJSON()))));
});

test('a payload that is already in the new layout, or is not a plain object, passes through', async () => {
  reset();
  const a = command('setup'); const own = { components: [new discord.ContainerBuilder().addTextDisplayComponents(new discord.TextDisplayBuilder().setContent('x'))], flags: V2 };
  await a.reply(own); assert.strictEqual(sent(a), own);
  const b = command('setup'); await b.reply('just text'); assert.strictEqual(sent(b), 'just text');
});

test('startup says which discord.js it runs on, and the version has the layout', () => {
  assert.ok(modern.supported());
  assert.ok(discord.version);
});
