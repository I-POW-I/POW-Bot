/**
 * Feeds: a server follows a subreddit, an RSS or Atom feed, or a YouTube channel (its videos or its Shorts), and the bot posts
 * what is new in a channel of the server. (What can be followed and how it is read: src/feeds/sources.js. The /setup page: src/setupFeeds.js.)
 *
 * How a round goes (every 5 minutes):
 *   - every followed source is read once, however many servers follow it, when its own time is up (Reddit and YouTube 10 minutes, RSS 15)
 *   - rounds never overlap, and at most four sources are read at once
 *   - a feed only posts what appeared after it was added; items older than a week are never posted as new
 *   - at most five posts per feed per round
 *   - a source the bot owner has switched off, or a server the owner has switched feeds off for, is skipped
 *
 * Stored in feed_subscriptions: one row per server, source and channel. `seen` is the ids of the latest items, so a post that
 * is deleted at the source or moves in the list is not posted again.
 */

const { EmbedBuilder } = require('discord.js');
const { selectAll, selectOne, run } = require('./database');
const { log } = require('./logger');
const expiry = require('./expiry');
const globalConfig = require('./globalConfig');
const sources = require('./feeds/sources');

const { KINDS } = sources;
const SEEN_KEEP = 60, POSTS_PER_ROUND = 5, TOO_OLD_MS = 7 * 86_400_000, PARALLEL = 4, TICK_MS = 5 * 60_000;
const ERRORS_BEFORE_PAUSE = 12;   // a feed that fails this many rounds in a row is paused (about two hours for Reddit and YouTube, three for RSS)
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TIMING = { betweenFetches: 600, betweenPosts: 1000 };   // tests set both to 0

const now = () => Date.now();
const words = (text) => String(text || '').split(/[\n,]+/).map(w => w.trim()).filter(Boolean).slice(0, 30);
const parseSeen = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };

// ── The owner's switches ──────────────────────────────────────────────────────

const featureOn = (guildId) => globalConfig.featureEnabled('feeds', guildId);
/** Is this kind of source switched on? The bot owner can stop one (Reddit blocking the host, say) without touching the rest. */
const sourceOn = (kind) => globalConfig.get().feedSources?.[kind] !== false;
function setSource(kind, on) {
  if (!KINDS[kind]) return false;
  globalConfig.update((c) => { c.feedSources = { ...(c.feedSources || {}), [kind]: !!on }; if (on) delete c.feedSources[kind]; });
  return true;
}

// ── Rows ──────────────────────────────────────────────────────────────────────

const all = (guildId) => selectAll('SELECT * FROM feed_subscriptions WHERE guild_id = ? ORDER BY id', [guildId]);
const one = (id, guildId) => selectOne('SELECT * FROM feed_subscriptions WHERE id = ?' + (guildId ? ' AND guild_id = ?' : ''), guildId ? [id, guildId] : [id]);
const countFor = async (guildId) => (await all(guildId)).length;

/**
 * Follow a source in a channel. `resolved` is what sources.resolve() returned. Whatever the source holds right now counts as already
 * seen, so only newer items are posted. Returns { ok, sub } or { ok: false, text }.
 */
async function add({ guild, by, resolved, channelId, roleId = null, style = null }) {
  const cap = require('./limits').of(guild.id, 'feeds');
  if ((await countFor(guild.id)) >= cap) return { ok: false, text: `This server already follows ${cap} feeds. Remove one first.` };
  if (await selectOne('SELECT id FROM feed_subscriptions WHERE guild_id = ? AND kind = ? AND target = ? AND channel_id = ?', [guild.id, resolved.kind, resolved.target, channelId])) return { ok: false, text: 'That channel already gets this feed.' };
  let items = [];
  try { items = await sources.fetchItems(resolved.kind, resolved.target); } catch { /* the first round will try again */ }
  const row = await selectOne(
    'INSERT INTO feed_subscriptions (guild_id, kind, target, label, channel_id, role_id, style, enabled, seen, added_by, created_at, errors) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0) RETURNING id',
    [guild.id, resolved.kind, resolved.target, resolved.label, channelId, roleId, style || defaultStyle(resolved.kind), JSON.stringify(items.map(i => i.id).slice(0, SEEN_KEEP)), by?.id || null, now()]);
  if (!row) return { ok: false, text: 'I could not save that feed just now. Try again in a moment.' };
  return { ok: true, sub: await one(row.id), latest: items[0] || null };
}

const defaultStyle = (kind) => (kind === 'youtube' || kind === 'shorts' ? 'link' : 'card');

const COLUMNS = new Set(['channel_id', 'role_id', 'include_words', 'exclude_words', 'style', 'enabled', 'label']);
async function update(id, patch) {
  const keys = Object.keys(patch).filter(k => COLUMNS.has(k));
  if (!keys.length) return;
  await run(`UPDATE feed_subscriptions SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map(k => patch[k]), id]);
}
const remove = (id) => run('DELETE FROM feed_subscriptions WHERE id = ?', [id]);
/** Switch a paused feed back on and forget its old errors. */
const resume = (id) => run('UPDATE feed_subscriptions SET enabled = 1, errors = 0, error = NULL WHERE id = ?', [id]);

// ── What gets posted ──────────────────────────────────────────────────────────

/** Does the item pass this feed's word filters? Words are matched like AutoMod's (whole words, * is a wildcard). */
function passes(item, sub) {
  const { hasWord } = require('./automod');
  const text = `${item.title}\n${item.text || ''}`;
  const inc = words(sub.include_words), exc = words(sub.exclude_words);
  if (inc.length && !inc.some(w => hasWord(text, w))) return false;
  if (exc.some(w => hasWord(text, w))) return false;
  return true;
}

/** The message for one item: a card, or the plain link with a line above it. */
function build(sub, item, { test = false } = {}) {
  const messages = require('./messages');
  const kind = KINDS[sub.kind] || KINDS.rss;
  const ping = !test && sub.role_id ? `<@&${sub.role_id}>` : '';
  const payload = { allowedMentions: { parse: [], roles: ping ? [sub.role_id] : [] } };
  if (sub.style === 'link' && item.url) {
    const key = sub.kind === 'shorts' ? 'feed.short' : sub.kind === 'youtube' ? 'feed.video' : 'feed.link';
    const line = messages.plain(key, sub.guild_id, { label: sub.label || kind.short, title: item.title, url: item.url });
    payload.content = [ping, line].filter(Boolean).join(' ').slice(0, 2000);
    return payload;
  }
  const embed = new EmbedBuilder().setColor(kind.colour).setTitle(item.title.slice(0, 256));
  if (item.url) embed.setURL(item.url);
  if (item.text) embed.setDescription(item.text.slice(0, 1000));
  if (item.author) embed.setAuthor({ name: item.author.slice(0, 100) });
  if (item.image) (sub.kind === 'youtube' || sub.kind === 'shorts' || sub.kind === 'rss' ? embed.setImage(item.image) : embed.setThumbnail(item.image));
  embed.setFooter({ text: `${sub.label || kind.short}${test ? ' · test post' : ''}` });
  if (ping) payload.content = ping;
  payload.embeds = [embed];
  return payload;
}

const PROBLEMS = { 10003: 'the channel was deleted', 50001: 'I cannot see the channel', 50013: 'I am missing permissions in the channel' };

async function channelOf(client, sub) {
  try { const c = await client.channels.fetch(sub.channel_id); return c?.isTextBased() ? c : null; } catch (err) { return err?.code === 10003 ? 'deleted' : null; }
}

/** Why the bot cannot post in this channel, or null when it can. */
function cannotPost(channel, guild) {
  const p = channel.permissionsFor?.(guild?.members?.me || channel.guild?.members?.me);
  if (!p) return null;
  const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter(x => !p.has(x));
  return missing.length ? `I am missing ${missing.join(', ')} in ${channel}` : null;
}

/** Send the newest item of the feed once, without pinging the role. For the setup page's test button. */
async function sendLatest(client, sub) {
  const channel = await channelOf(client, sub);
  if (!channel || channel === 'deleted') throw new Error('I cannot find the channel any more.');
  const why = cannotPost(channel, channel.guild); if (why) throw new Error(why);
  const items = await sources.fetchItems(sub.kind, sub.target);
  if (!items.length) throw new Error('The feed has nothing in it yet.');
  await channel.send(build(sub, items[0], { test: true }));
  return items[0];
}

// ── A round ───────────────────────────────────────────────────────────────────

const lastFetch = new Map();   // "kind:target" → when it was last read
expiry.track('feeds.lastFetch', lastFetch, { stale: expiry.olderThan(2 * 3_600_000) });
const warnedAt = new Map();
expiry.track('feeds.warnedAt', warnedAt, { stale: expiry.olderThan(3 * 3_600_000) });
const warnOnce = (key, message, ctx) => { if (now() - (warnedAt.get(key) || 0) < 3_600_000) return; warnedAt.set(key, now()); log('WARN', message, ctx); };

const stats = { lastRound: null, sources: 0, read: 0, failed: 0, posted: 0, skipped: 0 };
let polling = false;

async function inParallel(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

async function pollAll(client) {
  if (!globalConfig.featureEnabled('feeds')) return;
  if (polling) { warnOnce('running', 'The feed check is still running, so this round was skipped. If this repeats, the bot follows more feeds than it can read in the time.', { tag: 'FEEDS' }); return; }
  polling = true;
  const round = { sources: 0, read: 0, failed: 0, posted: 0, skipped: 0 };
  try {
    const subs = (await selectAll('SELECT * FROM feed_subscriptions WHERE enabled = 1', [])).filter(s => KINDS[s.kind] && featureOn(s.guild_id));
    const byKey = new Map();
    for (const s of subs) { const k = `${s.kind}:${s.target}`; byKey.set(k, [...(byKey.get(k) || []), s]); }

    const due = [...byKey.keys()].filter((k) => {
      const [kind] = k.split(':', 1);
      if (!sourceOn(kind)) { round.skipped += byKey.get(k).length; return false; }
      return now() - (lastFetch.get(k) || 0) >= KINDS[kind].everyMin * 60_000 - 30_000;
    });
    round.sources = due.length;
    const results = new Map();   // key → items | Error
    await inParallel(due, PARALLEL, async (k) => {
      const [kind, ...rest] = k.split(':'), target = rest.join(':');
      lastFetch.set(k, now());
      try { results.set(k, await sources.fetchItems(kind, target)); round.read++; }
      catch (err) { results.set(k, err); round.failed++; warnOnce(k, `Could not read a feed: ${k}`, { tag: 'FEEDS', error: sources.friendly(err) }); }
      await sleep(TIMING.betweenFetches);
    });

    for (const k of due) for (const sub of byKey.get(k)) {
      try { round.posted += await handle(client, sub, results.get(k)); }
      catch (err) { log('WARN', 'A feed could not be handled', { tag: 'FEEDS', feed: sub.id, err }); }
    }
  } finally {
    polling = false;
    Object.assign(stats, round, { lastRound: now() });
  }
  return round;
}

/** One server's feed, given what its source holds now. Returns how many posts went out. */
async function handle(client, sub, items) {
  if (items instanceof Error || !Array.isArray(items)) {
    const errors = (sub.errors || 0) + 1;
    await run('UPDATE feed_subscriptions SET last_checked = ?, error = ?, errors = ?, enabled = ? WHERE id = ?', [now(), sources.friendly(items), errors, errors >= ERRORS_BEFORE_PAUSE ? 0 : 1, sub.id]);
    return 0;
  }
  const seen = parseSeen(sub.seen), known = new Set(seen);
  const keep = () => JSON.stringify([...items.map(i => i.id), ...seen.filter(id => !items.some(i => i.id === id))].slice(0, SEEN_KEEP));
  const save = (fields) => run(`UPDATE feed_subscriptions SET ${Object.keys(fields).map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(fields), sub.id]);

  // no baseline yet (the first read failed when the feed was added): remember what is there, post nothing
  if (!seen.length) { await save({ seen: keep(), last_checked: now(), error: null, errors: 0 }); return 0; }

  const fresh = items.filter(i => !known.has(i.id));
  let posted = 0, error = null, enabled = 1, wanted = 0;
  if (fresh.length) {
    // oldest first, so the channel reads in order; an item older than a week is a catch-up, never news
    const toPost = fresh.filter(i => !i.date || now() - i.date < TOO_OLD_MS).reverse().filter(i => passes(i, sub)).slice(-POSTS_PER_ROUND);
    wanted = toPost.length;
    if (wanted) {
      const channel = await channelOf(client, sub), why = channel && channel !== 'deleted' ? cannotPost(channel, channel.guild) : null;
      if (channel === 'deleted') { error = 'The channel was deleted. Pick a new one in /setup > Feeds.'; enabled = 0; }
      else if (!channel) error = 'I cannot find the channel.';
      else if (why) error = `${why}.`;
      else {
        for (const item of toPost) {
          try { await channel.send(build(sub, item)); posted++; await sleep(TIMING.betweenPosts); }
          catch (err) { error = PROBLEMS[err?.code] ? `I could not post: ${PROBLEMS[err.code]}.` : 'Discord would not take a post.'; log('WARN', 'Could not post a feed item', { tag: 'FEEDS', feed: sub.id, err }); break; }
        }
      }
    }
  }
  const errors = error ? (sub.errors || 0) + 1 : 0;
  // when nothing could be posted because of the channel, the items stay unseen and are tried again next round
  const retry = !!error && wanted > 0 && posted === 0;
  await save({
    seen: retry ? sub.seen : keep(), last_checked: now(), last_posted: posted ? now() : (sub.last_posted ?? null),
    error, errors, enabled: errors >= ERRORS_BEFORE_PAUSE ? 0 : enabled,
  });
  return posted;
}

function startFeedPoller(client) {
  log('INFO', 'Feed poller started');
  setTimeout(() => {
    pollAll(client).catch(err => log('WARN', 'Feed round failed', { tag: 'FEEDS', err }));
    const timer = setInterval(() => pollAll(client).catch(err => log('WARN', 'Feed round failed', { tag: 'FEEDS', err })), TICK_MS);
    timer.unref?.();
  }, 90_000).unref?.();
}

module.exports = {
  SEEN_KEEP, POSTS_PER_ROUND, ERRORS_BEFORE_PAUSE, TIMING,
  all, one, countFor, add, update, remove, resume, defaultStyle, passes, build, sendLatest, cannotPost, sourceOn, setSource, words, parseSeen,
  pollAll, handle, startFeedPoller, stats, _lastFetch: lastFetch,
};
