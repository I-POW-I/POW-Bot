/**
 * What a feed can follow, and how to read it:
 *
 *   reddit    a subreddit's new posts (its public Atom feed)
 *   rss       any RSS or Atom feed (a page that points to one is followed once)
 *   youtube   a channel's uploads, without Shorts
 *   shorts    a channel's Shorts
 *
 * resolve(kind, input)   what a person typed (a link, @name, r/name) → { kind, target, label, nsfw, note }; throws FeedError with a message fit to show
 * fetchItems(kind, target)   the newest items, newest first: { id, title, url, date, text, image, author, videoId }
 *
 * Every download goes through safeFetch (public addresses only, size and redirect limits).
 * YouTube's own feeds are used (no API quota): a channel's videos and Shorts are the two playlists YouTube keeps for them
 * (UULF… and UUSH… followed by the channel id without its first two letters).
 */

const page = require('../updates/page');
const { parseFeed } = require('../updates/feed');
const { decode, truncate } = require('../updates/format');

class FeedError extends Error { constructor(message) { super(message); this.name = 'FeedError'; } }

const KINDS = {
  reddit:  { label: 'Reddit',            short: 'Reddit',  colour: 0xFF4500, everyMin: 10, hint: 'A subreddit, like r/pcgaming' },
  rss:     { label: 'RSS or Atom feed',  short: 'RSS',     colour: 0xF26522, everyMin: 15, hint: 'A feed address, or a site that has one' },
  youtube: { label: 'YouTube videos',    short: 'YouTube', colour: 0xFF0000, everyMin: 10, hint: 'A channel link or @name' },
  shorts:  { label: 'YouTube Shorts',    short: 'Shorts',  colour: 0xFF0000, everyMin: 10, hint: 'A channel link or @name' },
};
const KIND_KEYS = Object.keys(KINDS);

const FEED_ACCEPT = 'application/atom+xml,application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8';
const MAX_ITEMS = 25;

/** Text from a piece of HTML: paragraphs and line breaks kept, tags and entities gone. */
function plain(html) {
  return decode(String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** An RSS <author> is often an email address; only a name is ever shown. */
function cleanAuthor(a) {
  const text = String(a ?? '').trim();
  if (!text) return null;
  const named = /\(([^)]+)\)/.exec(text);
  if (named) return named[1].trim().slice(0, 80);
  return /@/.test(text) && !/\s/.test(text) ? null : text.slice(0, 80);
}

// ── Reddit ────────────────────────────────────────────────────────────────────

const SUB_RE = /^[A-Za-z0-9_]{2,21}$/;
function subredditOf(input) {
  const text = String(input ?? '').trim();
  const fromUrl = /reddit\.com\/r\/([A-Za-z0-9_]+)/i.exec(text);
  const bare = fromUrl ? fromUrl[1] : text.replace(/^\/?r\//i, '').replace(/\/.*$/, '');
  if (!SUB_RE.test(bare)) throw new FeedError('That does not look like a subreddit. Use its name, like **r/pcgaming**, or its link.');
  return bare;
}
const redditFeedUrl = (sub) => `https://www.reddit.com/r/${sub}/new/.rss?limit=${MAX_ITEMS}`;

async function resolveReddit(input) {
  const sub = subredditOf(input);
  let nsfw = null, name = sub, note = null;
  try {
    const about = await page.fetchJson(`https://www.reddit.com/r/${sub}/about.json`);
    const d = about?.data;
    if (about?.reason === 'banned' || about?.reason === 'private') throw new FeedError(`r/${sub} is ${about.reason}, so its posts cannot be followed.`);
    if (d) { name = d.display_name || sub; nsfw = !!d.over18; }
  } catch (err) {
    if (err instanceof FeedError) throw err;
    const m = /answered (\d{3})/.exec(err.message);
    if (m && m[1] === '404') throw new FeedError(`There is no subreddit called r/${sub}.`);
    if (m && m[1] === '403') throw new FeedError(`r/${sub} is private or banned, so its posts cannot be followed.`);
    note = 'Reddit would not say whether this subreddit is for adults, so it was not checked.';
  }
  await fetchItems('reddit', name).catch((err) => { throw new FeedError(`I could not read r/${name}: ${friendly(err)}`); });
  return { kind: 'reddit', target: name, label: `r/${name}`, nsfw, note };
}

// ── RSS ───────────────────────────────────────────────────────────────────────

/** The feed a web page points to, if it points to one. */
function discover(html, base) {
  const links = String(html).match(/<link\b[^>]*>/gi) || [];
  for (const l of links) {
    if (!/rel\s*=\s*["']alternate["']/i.test(l) || !/type\s*=\s*["']application\/(rss|atom)\+xml["']/i.test(l)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(l)?.[1];
    if (!href) continue;
    try { return new URL(decode(href), base).href; } catch { /* next one */ }
  }
  return null;
}

async function resolveRss(input) {
  let url = String(input ?? '').trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (/^http:\/\//i.test(url)) throw new FeedError('Only https:// addresses can be used.');
  let text, feed;
  try { text = await page.fetchText(url, { accept: FEED_ACCEPT }); } catch (err) { throw new FeedError(`I could not open that address: ${friendly(err)}`); }
  try { feed = parseFeed(text); }
  catch {
    const found = discover(text, url);
    if (!found) throw new FeedError('That address is not an RSS or Atom feed, and the page does not point to one. Look for a link called RSS or Feed on the site.');
    if (!/^https:\/\//i.test(found)) throw new FeedError('That site\'s feed is not on an https:// address, so it cannot be used.');
    url = found;
    try { feed = parseFeed(await page.fetchText(url, { accept: FEED_ACCEPT })); } catch (err) { throw new FeedError(`The site's feed would not open: ${friendly(err)}`); }
  }
  if (url.length > 500) throw new FeedError('That address is too long.');
  return { kind: 'rss', target: url, label: truncate(feed.title || new URL(url).hostname, 80), nsfw: null, note: feed.items.length ? null : 'The feed has no posts in it yet.' };
}

// ── YouTube ───────────────────────────────────────────────────────────────────

const CHANNEL_RE = /^UC[\w-]{22}$/;
const ytFeedUrl = (kind, channelId) => {
  const rest = channelId.slice(2);
  return kind === 'shorts' ? `https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH${rest}` : `https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${rest}`;
};
const ytChannelFeedUrl = (channelId) => `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;

/** A channel id from a link, an @name or the id itself; the name needs its page looked up. */
async function channelIdOf(input) {
  const text = String(input ?? '').trim();
  if (CHANNEL_RE.test(text)) return text;
  let path = text;
  try { const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text.startsWith('@') ? `www.youtube.com/${text}` : text}`); if (!/(^|\.)youtube\.com$|^youtu\.be$/i.test(u.hostname)) throw 0; path = u.pathname; }
  catch { throw new FeedError('Paste a YouTube channel link or its @name.'); }
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'channel' && CHANNEL_RE.test(parts[1] || '')) return parts[1];
  const handle = parts[0]?.startsWith('@') ? parts[0] : null;
  const legacy = ['c', 'user'].includes(parts[0]) && parts[1] ? `/${parts[0]}/${parts[1]}` : null;
  if (!handle && !legacy) throw new FeedError('That is not a channel link. Open the channel and copy its address, or use its @name.');
  const html = await page.fetchText(`https://www.youtube.com${handle ? `/${handle}` : legacy}`, { browser: true }).catch((err) => { throw new FeedError(`I could not open that channel: ${friendly(err)}`); });
  const id = /videos\.xml\?channel_id=(UC[\w-]{22})/.exec(html)?.[1] || /"(?:channelId|externalId)":"(UC[\w-]{22})"/.exec(html)?.[1] || /<meta[^>]+itemprop="(?:channelId|identifier)"[^>]+content="(UC[\w-]{22})"/.exec(html)?.[1];
  if (!id) throw new FeedError('I could not find that channel. Check the name, or paste the link that has /channel/ in it.');
  return id;
}

async function resolveYoutube(kind, input) {
  const id = await channelIdOf(input);
  let feed;
  try { feed = parseFeed(await page.fetchText(ytChannelFeedUrl(id), { accept: FEED_ACCEPT })); }
  catch (err) { throw new FeedError(`YouTube would not show that channel's feed: ${friendly(err)}`); }
  let note = null;
  try { const own = await fetchItems(kind, id); if (!own.length) note = kind === 'shorts' ? 'No Shorts found for this channel yet. They will be posted when it makes some.' : 'No videos found for this channel yet.'; }
  catch { note = `YouTube returned nothing for this channel's ${kind === 'shorts' ? 'Shorts' : 'videos'} list. If it has none yet that is normal, and it will be posted when there is one.`; }
  return { kind, target: id, label: truncate(feed.title || id, 80), nsfw: null, note };
}

// ── Public ────────────────────────────────────────────────────────────────────

const friendly = (err) => {
  const m = /answered (\d{3})/.exec(err?.message || '');
  if (m) return m[1] === '429' ? 'it asked me to slow down (too many requests), so try again in a few minutes' : m[1] === '404' ? 'it was not found' : `it answered with an error (${m[1]})`;
  return String(err?.message || 'unknown problem').slice(0, 160);
};

async function resolve(kind, input) {
  if (!KINDS[kind]) throw new FeedError('Pick what to follow first.');
  if (kind === 'reddit') return resolveReddit(input);
  if (kind === 'rss') return resolveRss(input);
  return resolveYoutube(kind, input);
}

const feedUrl = (kind, target) => (kind === 'reddit' ? redditFeedUrl(target) : kind === 'rss' ? target : ytFeedUrl(kind, target));

function normalise(kind, raw) {
  const url = kind === 'youtube' && raw.videoId ? `https://www.youtube.com/watch?v=${raw.videoId}` : kind === 'shorts' && raw.videoId ? `https://www.youtube.com/shorts/${raw.videoId}` : raw.url;
  let text = plain(raw.content);
  if (kind === 'reddit') text = text.replace(/\s*submitted by\s+(?:\/u\/\S+\s*)?(?:\[link\]\s*)?(?:\[comments\]\s*)?$/i, '').trim();
  return {
    id: String(raw.id || url || raw.title), title: truncate(plain(raw.title), 250) || '(no title)', url: url || null, date: raw.date || null,
    text: truncate(text, 400), image: /^https:\/\//.test(raw.image || '') ? raw.image : null, author: cleanAuthor(raw.author), videoId: raw.videoId || null,
  };
}

/** The newest items of a source, newest first. Throws with a plain message when it cannot be read. */
async function fetchItems(kind, target) {
  const feed = parseFeed(await page.fetchText(feedUrl(kind, target), { accept: FEED_ACCEPT }));
  return feed.items.slice(0, MAX_ITEMS).map(i => normalise(kind, i));
}

module.exports = { KINDS, KIND_KEYS, FeedError, resolve, fetchItems, feedUrl, discover, plain, cleanAuthor, subredditOf, channelIdOf, friendly, normalise, ytFeedUrl, MAX_ITEMS };
