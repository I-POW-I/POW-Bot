// Long patch notes: the channel gets the first part, the rest opens from a button in a private message.
const test = require('node:test');
const assert = require('node:assert');
const testDb = require('./helpers/testDb');

let env;
test.before(async () => { env = await testDb.install(); });

const long = (n) => Array.from({ length: n }, (_, i) => `<li>Changed thing number ${i + 1}: the quick brown fox jumps over the lazy dog again and again so this line is long enough to count.</li>`).join('');
const body = (n) => `<h2>Big update</h2><h3>Fixes</h3><ul>${long(n)}</ul>`;

const reload = () => {
  for (const f of ['patchReader', 'updates/format', 'gamePoller']) delete require.cache[require.resolve(`../src/${f}`)];
  return { format: require('../src/updates/format'), reader: require('../src/patchReader') };
};

test('a short update has no reader and keeps one embed', () => {
  const { format } = reload();
  const card = format.buildUpdateCard({ game: 'G', title: 'Small', url: 'https://x.test/p', body: body(5), bodyKind: 'html' }, 7);
  assert.strictEqual(card.rest.length, 0);
  assert.strictEqual(card.embeds.length, 1);
  const labels = card.components[0].components.map(b => b.data.label);
  assert.deepStrictEqual(labels, ['Read full notes']);
});

test('a long update: first part in the channel, the rest in pages that fit Discord', () => {
  const { format } = reload();
  const card = format.buildUpdateCard({ game: 'G', title: 'Huge', url: 'https://x.test/p', body: body(120), bodyKind: 'html', buttons: [1, 2, 3, 4, 5].map(i => ({ label: `L${i}`, url: `https://x.test/${i}` })) }, 7);
  assert.strictEqual(card.embeds.length, 1, 'only the first part is posted');
  assert.ok(card.embeds[0].data.description.length <= 3600);
  assert.ok(card.rest.length >= 1);
  for (const page of card.rest) assert.ok(page.length <= 3100, 'each page fits one embed');
  const row = card.components[0].components;
  assert.ok(row.length <= 5, 'at most five buttons in a row');
  assert.strictEqual(row[0].data.label, 'Read the rest');
  assert.strictEqual(row[0].data.custom_id, 'patch:open:7');
  assert.strictEqual(card.components.length, 1);
  const total = JSON.stringify(card.embeds[0].toJSON()).length;
  assert.ok(total < 6000, 'embed under the 6000 total');
});

test('without a stored copy there is no button yet', () => {
  const { format } = reload();
  const card = format.buildUpdateCard({ game: 'G', title: 'Huge', body: body(120), bodyKind: 'html' });
  assert.ok(card.rest.length >= 1);
  assert.strictEqual(card.components.length, 0);
});

test('save, attach, discard', async () => {
  const { reader } = reload();
  assert.strictEqual(await reader.save('g1', 'c1', { title: 't', url: null, pages: [] }), null);
  const id = await reader.save('g1', 'c1', { title: 't', url: 'https://x.test', pages: ['one', 'two'] });
  assert.ok(id > 0);
  await reader.attach(id, 'm1');
  assert.strictEqual((await env.backend.one('SELECT message_id FROM patch_posts WHERE id = ?', [id])).message_id, 'm1');
  await reader.discard(id);
  assert.strictEqual(await env.backend.one('SELECT id FROM patch_posts WHERE id = ?', [id]), null);
});

const press = (customId, calls) => ({
  isButton: () => true, customId, message: { embeds: [{ color: 123 }] },
  reply: async (p) => { calls.push(['reply', p]); }, update: async (p) => { calls.push(['update', p]); },
});

test('the button opens page one privately, then Next and Back move through', async () => {
  const { reader } = reload();
  const id = await reader.save('g1', 'c1', { title: 'Patch', url: 'https://x.test/p', pages: ['first rest page', 'second', 'third'] });
  const calls = [];
  assert.strictEqual(await reader.handle(press(`patch:open:${id}`, calls)), true);
  assert.strictEqual(calls[0][0], 'reply');
  assert.ok(calls[0][1].flags, 'private to whoever pressed it');
  assert.strictEqual(calls[0][1].embeds[0].data.description, 'first rest page');
  assert.match(calls[0][1].embeds[0].data.footer.text, /Part 1 of 3/);
  const [back, next, link] = calls[0][1].components[0].components;
  assert.strictEqual(back.data.disabled, true);
  assert.strictEqual(next.data.disabled, false);
  assert.strictEqual(link.data.label, 'Open in browser');

  await reader.handle(press(next.data.custom_id, calls));
  assert.strictEqual(calls[1][0], 'update');
  assert.strictEqual(calls[1][1].embeds[0].data.description, 'second');
  await reader.handle(press(`patch:${id}:2`, calls));
  assert.strictEqual(calls[2][1].components[0].components[1].data.disabled, true, 'no Next on the last page');
  await reader.handle(press(`patch:${id}:99`, calls));
  assert.match(calls[3][1].embeds[0].data.footer.text, /Part 3 of 3/, 'a page past the end is held at the last one');
});

test('a button whose pages were cleared says so instead of failing', async () => {
  const { reader } = reload();
  const calls = [];
  await reader.handle(press('patch:open:999999', calls));
  assert.match(calls[0][1].content, /no longer stored/);
});

test('buttons that are not ours are left alone', async () => {
  const { reader } = reload();
  assert.strictEqual(await reader.handle({ isButton: () => true, customId: 'other:1' }), false);
});

test('postUpdate keeps the rest, posts one message and ties them together; a failed send leaves nothing behind', async () => {
  const { reader } = reload();
  const poller = require('../src/gamePoller');
  const sent = [];
  let fail = false;
  const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async (m) => { if (fail) throw new Error('missing access'); sent.push(m); return { id: 'msg-1' }; } }) } };
  const sub = { guild_id: 'gp', channel_id: 'cp', game_name: 'Game', role_id: null };
  const update = { title: 'Huge', url: 'https://x.test/p', body: body(120), bodyKind: 'html' };

  await poller.postUpdate(client, sub, update);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].embeds.length, 1);
  assert.strictEqual(sent[0].rest, undefined, 'the stored pages are not sent to Discord');
  const row = await env.backend.one("SELECT id, message_id FROM patch_posts WHERE guild_id = 'gp'");
  assert.strictEqual(row.message_id, 'msg-1');
  assert.strictEqual(sent[0].components[0].components[0].data.custom_id, `patch:open:${row.id}`);

  fail = true;
  await assert.rejects(poller.postUpdate(client, sub, update));
  const count = await env.backend.one("SELECT COUNT(*) AS n FROM patch_posts WHERE guild_id = 'gp'");
  assert.strictEqual(Number(count.n), 1, 'the failed post left no pages behind');
  void reader;
});
