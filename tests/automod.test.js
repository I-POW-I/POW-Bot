// AutoMod: what counts as a link, which sites count as fake Discord/Steam, and the blocked-word matcher.
const test = require('node:test');
const assert = require('node:assert');
const automod = require('../src/automod');

const scam = (text, extra, allow) => automod.scamReason(text, extra, allow);

test('real fake sites are caught', () => {
  for (const u of ['https://discord-gift.com/abc', 'discordnitro.xyz', 'https://dlscord.gift/free', 'discorcl.com', 'steamcommunlty.com/login', 'stearncommunity.com', 'https://steamcommunity.com.evil.xyz/trade',
    'discord.com.free-nitro.ru', 'steam-gift.net', 'steamnitro.top', 'discordd.com', 'discorde.gift', 'd1scord.com', 'dlscordapp.com', 'support-discord.com', 'discordapp-support.com', 'steampowered.com.login-verify.top'])
    assert.ok(scam(`look ${u}`), u);
});

test('real sites around Discord and Steam are left alone', () => {
  for (const u of ['https://discord.com/channels/1/2', 'https://cdn.discordapp.com/attachments/1/2/a.png', 'https://discord.gg/abc', 'https://discord.js.org/docs', 'https://discordjs.guide/', 'https://store.steampowered.com/app/10',
    'https://steamcommunity.com/id/me', 'https://steamdb.info/app/730', 'https://www.mainstream.com', 'https://upsteam.example.com', 'https://steamboat.org', 'https://stream.example.com', 'https://steal.com', 'https://steak.com', 'https://discordia.fm',
    'https://steamcdn-a.akamaihd.net/x.jpg', 'https://example.com/discord-bots', 'https://youtube.com/watch?v=abc', 'https://top.gg/bot/1'])
    assert.strictEqual(scam(`look ${u}`), null, u);
});

test('a site the server allows is never flagged, and a blocked one always is', () => {
  assert.ok(scam('see https://discord-fan.xyz/a'));
  assert.strictEqual(scam('see https://discord-fan.xyz/a', [], ['discord-fan.xyz']), null);
  assert.ok(scam('see https://example.org/a', ['example.org']));
  assert.strictEqual(scam('free nitro https://discord-fan.xyz/a', [], ['discord-fan.xyz']), null, 'an allowed link is not a lure');
});

test('"free nitro" with a link is still a lure', () => {
  assert.ok(scam('free nitro for everyone https://example.com/claim'));
  assert.strictEqual(scam('free nitro for everyone, no link here'), null);
});

test('what counts as a link', () => {
  const l = (t) => automod.links(t);
  assert.deepStrictEqual(l('see https://www.example.com/a?b=1 and example.org/x'), ['example.com', 'example.org']);
  assert.deepStrictEqual(l('check bit.ly/abc and t.co/xyz'), ['bit.ly', 't.co']);
  assert.deepStrictEqual(l('visit example.com.'), ['example.com']);
  // things that are not links
  for (const t of ['I said yes.to everything', 'go.to the shop', 'tell.me more', 'sorry.Together we can', 'ok.cool', 'done.mean', 'mail me at someone@example.com', 'e.g. this.is fine', 'end.Tomorrow we go', 'v1.2.3 is out', 'version 3.10 released'])
    assert.deepStrictEqual(l(t), [], t);
});

test('blocked words: plain words, stars, boundaries', () => {
  const has = automod.hasWord;
  assert.ok(has('you are a badword!', 'badword'));
  assert.ok(has('BADWORD', 'badword'));
  assert.ok(!has('a badwords list', 'badword'));            // whole words only
  assert.ok(!has('abadword', 'badword'));
  assert.ok(has('some big phrase here', 'some*phrase'));
  assert.ok(!has('some big phrases here', 'some*phrase'));
  assert.ok(has('badwords', 'badword*'));
  assert.ok(has('sbadword', '*badword'));
  assert.ok(has('first line\nsome phrase', 'some*phrase'));
  assert.ok(!has('some\nphrase', 'some*phrase'), 'a star never reaches across lines');
  assert.ok(has('hello wörld', 'wörld'));
  assert.ok(has('naïve test', 'naïve'));
  assert.ok(!has('anything at all', '***'), 'a word of only stars matches nothing');
  assert.ok(!has('anything', ''));
});

test('the matcher agrees with the old regular expression on ordinary input', () => {
  const old = (word) => new RegExp(`(?<![\\p{L}\\p{N}])${word.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^\\n]*?')}(?![\\p{L}\\p{N}])`, 'iu');
  const words = ['bad', 'b*d', '*ad', 'ba*', 'bad*word', 'a*b*c', 'x.y', 'what?', '(hi)', 'a+b'];
  const texts = ['bad', 'a bad day', 'badly', 'bad word', 'bad  words and badword', 'abc', 'a b c', 'a x c b', 'x.y', 'xzy', 'what?', 'what', '(hi) there', 'a+b=c', 'BAD', 'b\nd', 'xad', 'ba', 'bad_word', 'ad'];
  for (const w of words) for (const t of texts) assert.strictEqual(automod.hasWord(t, w), old(w).test(t), `${JSON.stringify(w)} in ${JSON.stringify(t)}`);
});

test('a pattern with many stars cannot freeze the bot', () => {
  const evil = 'a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b', text = 'a'.repeat(4000);
  const t0 = Date.now();
  assert.strictEqual(automod.hasWord(text, evil), false);
  assert.ok(Date.now() - t0 < 200, `took ${Date.now() - t0} ms`);
});

test('a site typed any way people type it becomes one plain name, and anything else is not a site', () => {
  const c = automod.cleanSite;
  for (const [typed, want] of [['example.com', 'example.com'], ['https://www.Example.com:8080/page?x=1#top', 'example.com'], ['*.example.com', 'example.com'], ['  WWW.Example.COM.  ', 'example.com'], ['user@sub.example.co.uk/x', 'sub.example.co.uk'], ['bücher.de', 'xn--bcher-kva.de']])
    assert.strictEqual(c(typed), want, typed);
  for (const bad of ['', '   ', 'hello world', 'localhost', 'a..b', '-bad.com', 'bad-.com', 'https://', '*', 'yes please.com'])
    assert.strictEqual(c(bad), null, JSON.stringify(bad));
});

test('a cleaned allow-list entry works against the real link check', () => {
  const allow = ['https://www.Discord-Fan.xyz/page', '*.example.org'].map(automod.cleanSite);
  assert.strictEqual(scam('see https://discord-fan.xyz/a', [], allow), null);
  assert.strictEqual(scam('see https://news.discord-fan.xyz/a', [], allow), null, 'a sub-site of an allowed site is allowed too');
});

test('the scam summary line counts both lists', () => {
  const f = { on: true, response: 'delete', list: ['a.com'], allow: ['b.com', 'c.com'] };
  assert.match(automod.filterSummary(f, 'scam'), /1 blocked · 2 always fine/);
});
