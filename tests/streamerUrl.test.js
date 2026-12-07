// Pasted streamer links: which ones are understood, and which junk is turned away before it is ever sent to a platform.
const test = require('node:test');
const assert = require('node:assert');
const { parseStreamerUrl: parse } = require('../src/platforms/parseUrl');

test('Kick, Twitch and YouTube links are read, with or without www, https or the phone address', () => {
  assert.deepStrictEqual(parse('https://kick.com/XQC'), { platform: 'kick', username: 'xqc', displayHint: 'xqc' });
  assert.strictEqual(parse('www.twitch.tv/Shroud').username, 'shroud');
  assert.strictEqual(parse('https://m.twitch.tv/shroud').platform, 'twitch');
  assert.deepStrictEqual(parse('https://m.youtube.com/@MrBeast'), { platform: 'youtube', username: '@MrBeast', displayHint: '@MrBeast', needsResolve: true });
  assert.strictEqual(parse('youtube.com/c/somename').username, 'somename');
});

test('a YouTube channel link only counts when the channel ID looks like a real one', () => {
  const id = 'UC' + 'a'.repeat(22);
  assert.strictEqual(parse(`https://youtube.com/channel/${id}`).username, id);
  assert.strictEqual(parse('https://youtube.com/channel/UCshort'), null);
  assert.strictEqual(parse('https://youtube.com/channel/x&key=abc'), null);
});

test('other sites, bare names and sites that only end in a platform name are not accepted', () => {
  for (const bad of ['https://example.com/xqc', 'https://notkick.com/x', 'https://kick.com/', 'https://evilwww.kick.com.example.org/x', 'xqc', '']) assert.strictEqual(parse(bad), null, bad);
});
