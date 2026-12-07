// A raid must not make the bot draw hundreds of welcome pictures.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const src = (f) => require.resolve(path.join('..', 'src', f));
const fake = (f, exports) => { require.cache[src(f)] = { id: src(f), filename: src(f), loaded: true, exports }; };

let drawn = 0;
fake('imageGenerator.js', { generateCard: async () => { drawn++; return Buffer.from('png'); } });
fake('cards.js', { contextFor: () => ({ user: { name: 'x' }, count: 1 }), compose: () => ({ text: 'Welcome!', card: true, image: null, format: 'card' }) });
fake('database.js', { selectOne: async () => null });
fake('guildConfig.js', { getGuildConfig: () => ({}) });
const welcome = require('../src/welcome');

const member = { id: 'u', user: { displayAvatarURL: () => 'https://cdn.discordapp.com/a.png' } };
const guild = { id: 'g' };

test('only the first few joins each minute get a picture', () => {
  const t = 1_000_000;
  const results = Array.from({ length: 12 }, (_, i) => welcome.cardAllowed('raidy', t + i * 100));
  assert.deepStrictEqual(results, [...Array(welcome.CARD_BURST).fill(true), ...Array(12 - welcome.CARD_BURST).fill(false)]);
  assert.strictEqual(welcome.cardAllowed('raidy', t + 61_000), true, 'a minute later pictures are back');
  assert.strictEqual(welcome.cardAllowed('quiet-server', t), true, 'another server is not affected');
});

test('past the limit the text still goes out, without drawing a picture', async () => {
  drawn = 0;
  const normal = await welcome.buildPost(guild, 'welcome', member, {});
  assert.strictEqual(drawn, 1); assert.strictEqual(normal.files.length, 1);
  const raid = await welcome.buildPost(guild, 'welcome', member, { drawCard: false });
  assert.strictEqual(drawn, 1, 'no second picture was drawn');
  assert.strictEqual(raid.files, undefined);
  assert.strictEqual(raid.content, 'Welcome!');
});
