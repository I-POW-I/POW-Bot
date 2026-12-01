/**
 * Game Updates Hub — the bot's own Discord server gets a copy of every game update, one channel per game.
 *
 * Set GAME_UPDATES_HUB_GUILD_ID to that server's ID (the bot needs Manage Channels there). The first time a game is seen its
 * channel is created under a "Game Updates" category, and from then on each new patch is posted there once, however many servers
 * follow the game. If the channels are Announcement channels (the server needs Community turned on), anyone can follow them from
 * their own server with Discord's Follow button. Other servers are not affected at all: they keep their own updates channel.
 */

const { ChannelType, PermissionFlagsBits, Routes } = require('discord.js');
const { log }          = require('./logger');
const { selectAll }    = require('./database');
const globalConfig     = require('./globalConfig');
const { buildUpdateCard } = require('./updates/format');

const CATEGORY = 'Game Updates';
const BOT_POST = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory];
const PER_CATEGORY = 50;                                  // Discord's limit of channels in one category
const guildId = () => (process.env.GAME_UPDATES_HUB_GUILD_ID || '').trim();
const enabled = () => /^\d{15,25}$/.test(guildId());

const slug = (name) => String(name || 'game').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'game';
const data = () => {
  const c = globalConfig.get(); c.gameHub = c.gameHub || {};
  for (const k of ['channels', 'seen', 'games', 'paused', 'opts', 'last', 'follows']) c.gameHub[k] = c.gameHub[k] || {};
  return c.gameHub;
};
const change = (fn) => globalConfig.update(c => { c.gameHub = c.gameHub || {}; for (const k of ['channels', 'seen', 'games', 'paused', 'opts', 'last', 'follows']) c.gameHub[k] = c.gameHub[k] || {}; fn(c.gameHub); });
/** A short, safe reference for a game (its id can contain colons and web addresses, which do not fit in a button id). */
const refOf = (appId) => require('crypto').createHash('md5').update(String(appId)).digest('hex').slice(0, 8);

const warned = new Map();
const warnOnce = (key, message, ctx) => { if (Date.now() - (warned.get(key) || 0) < 3600_000) return; warned.set(key, Date.now()); log('WARN', message, { tag: 'GAMES', ...ctx }); };

/** The category with room for another channel, made if needed ("Game Updates", then "Game Updates 2"…). */
async function categoryWithRoom(guild) {
  const cats = [...guild.channels.cache.filter(c => c.type === ChannelType.GuildCategory && (c.name === CATEGORY || /^Game Updates \d+$/.test(c.name))).values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  for (const cat of cats) if (cat.children.cache.size < PER_CATEGORY) return cat;
  return guild.channels.create({ name: cats.length ? `${CATEGORY} ${cats.length + 1}` : CATEGORY, type: ChannelType.GuildCategory, reason: 'Game Updates Hub' });
}

/** The channel for one game: the remembered one, one with the same name, or a new read-only one. */
async function channelFor(guild, appId, gameName) {
  const store = data();
  const known = store.channels[appId] && guild.channels.cache.get(store.channels[appId]);
  if (known) return known;
  const name = slug(gameName);
  let channel = guild.channels.cache.find(c => c.name === name && c.isTextBased() && c.parent?.name?.startsWith(CATEGORY));
  if (!channel) {
    const parent = await categoryWithRoom(guild);
    const announce = guild.features.includes('COMMUNITY');
    channel = await guild.channels.create({
      name, parent: parent.id,
      type: announce ? ChannelType.GuildAnnouncement : ChannelType.GuildText,
      topic: `Patch notes and updates for ${gameName}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.SendMessages], allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] },
        // the "everyone" block above applies to the bot too unless the bot is allowed back in by name
        ...(guild.members?.me ? [{ id: guild.members.me.id, allow: BOT_POST }] : []),
      ],
      reason: `Game Updates Hub: ${gameName}`,
    });
    log('INFO', `Created hub channel for ${gameName}`, { tag: 'GAMES', channel: `#${name}` });
  }
  globalConfig.update(c => { c.gameHub = c.gameHub || {}; c.gameHub.channels = c.gameHub.channels || {}; c.gameHub.channels[appId] = channel.id; });
  return channel;
}

/** Channels made by an earlier version block the bot too (read-only for everyone). Let the bot post in them, if it is allowed to. */
async function ensureCanPost(channel, guild) {
  const me = guild.members?.me;
  if (!me || channel.permissionsFor(me)?.has(BOT_POST)) return;
  await channel.permissionOverwrites.edit(me.id, { ViewChannel: true, SendMessages: true, EmbedLinks: true, AttachFiles: true, ReadMessageHistory: true }, { reason: 'Game Updates Hub: let the bot post here' });
}

/**
 * Copy one update into the hub. Called once per game per check (not once per server).
 * The first time a game is seen only its channel is made and the post is remembered, so nothing old is posted as new.
 * Returns true when a post was made.
 */
async function mirror(client, appId, gameName, update, keys, { force = false } = {}) {
  if (!enabled() || !update) return false;
  if (data().paused[appId] && !force) return false;
  const guild = client.guilds.cache.get(guildId());
  if (!guild) { warnOnce('missing', 'The Game Updates Hub server could not be found. Check GAME_UPDATES_HUB_GUILD_ID and that the bot is in it', {}); return false; }
  try {
    const store = data();
    const seen = store.seen[appId] || [];
    const channel = await channelFor(guild, appId, gameName);
    await ensureCanPost(channel, guild).catch(() => {});   // if this is not allowed the post below says why
    const fresh = !keys.some(k => seen.includes(k));
    const remember = () => globalConfig.update(c => { c.gameHub.seen[appId] = [...keys, ...seen.filter(k => !keys.includes(k))].slice(0, 12); });
    if (!fresh && !force) return false;
    const includeOld = !!data().opts[appId]?.includeOld;
    const old = update.date && Date.now() - update.date > 7 * 86_400_000;
    if (!force && !includeOld && (!seen.length || old)) { remember(); return false; }
    const message = await channel.send({ ...buildUpdateCard({ ...update, game: gameName }), showpiece: 'links' });
    if (channel.type === ChannelType.GuildAnnouncement) await message.crosspost().catch(() => {});   // reaches servers that follow the channel
    remember();
    change(h => { h.last[appId] = { title: String(update.title || '').slice(0, 200), url: update.url || null, at: Date.now() }; });
    log('INFO', `Mirrored update to the hub: ${update.title}`, { tag: 'GAMES', game: gameName });
    return true;
  } catch (err) {
    warnOnce(`fail:${appId}`, `Could not post ${gameName} to the Game Updates Hub`, { game: gameName, ...(err?.code === 50013 ? { hint: 'The bot cannot post in the hub server. Give its role Administrator there (or Manage Roles plus Send Messages), or delete the empty game channels so they are made again' } : {}), err });
    return false;
  }
}


// ── Owner controls (/owner > Game Hub) ────────────────────────────────────────

/** Every game the hub covers: the ones servers follow, plus the ones you added yourself. Newest-added and busiest first. */
async function overview() {
  const { parseKey, isUpdateKey } = require('./updates/sources');
  const rows = await selectAll(`SELECT app_id, MAX(game_name) AS game_name, COUNT(*) AS servers FROM game_subscriptions WHERE app_id NOT IN ${require('./freeGames').SQL_IDS} GROUP BY app_id`, []);
  const store = data(), out = new Map();
  for (const r of rows) if (isUpdateKey(r.app_id)) out.set(String(r.app_id), { appId: String(r.app_id), name: r.game_name || String(r.app_id), servers: Number(r.servers) || 0, own: false });
  for (const [appId, g] of Object.entries(store.games)) { const e = out.get(appId); if (e) e.own = true; else out.set(appId, { appId, name: g.name || appId, servers: 0, own: true }); }
  return [...out.values()].map(g => ({ ...g, ref: refOf(g.appId), source: parseKey(g.appId).source, paused: !!store.paused[g.appId], includeOld: !!store.opts[g.appId]?.includeOld, channelId: store.channels[g.appId] || null, last: store.last[g.appId] || null, follows: store.follows[g.appId] || [] }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

const byRef = async (ref) => (await overview()).find(g => g.ref === ref) || null;

function addGame(appId, name) {
  appId = String(appId);
  if (data().games[appId]) return { ok: false, error: `${name} is already on your list.` };
  change(h => { h.games[appId] = { name: String(name).slice(0, 100), addedAt: Date.now() }; });
  return { ok: true };
}
/** Take a game off your own list. Games that servers follow stay (pause them instead). */
function removeGame(appId) {
  change(h => { delete h.games[appId]; });
}
function setPaused(appId, paused) { change(h => { if (paused) h.paused[appId] = true; else delete h.paused[appId]; }); }
function setIncludeOld(appId, on) { change(h => { h.opts[appId] = { ...(h.opts[appId] || {}), includeOld: !!on }; }); }

/** Fetch the newest update for a game and post it to the hub now (a test, or to catch up). */
async function postLatestNow(client, game) {
  if (!enabled()) return { ok: false, error: 'The hub is not set up. Add GAME_UPDATES_HUB_GUILD_ID to the bot variables.' };
  const { parseKey, fetchLatestFor } = require('./updates/sources');
  const { postKeys } = require('./gamePoller');
  try {
    const { source, value } = parseKey(game.appId);
    const upd = await fetchLatestFor(source, value, game.name);
    if (!upd) return { ok: false, error: 'That source has no update yet.' };
    const done = await mirror(client, game.appId, game.name, upd, postKeys(upd), { force: true });
    return done ? { ok: true, title: upd.title } : { ok: false, error: 'It could not be posted. Check the console for the reason (usually the bot\'s permissions in the hub server).' };
  } catch (err) { return { ok: false, error: err.message }; }
}

/** Make the game's channel if it is missing, or let the bot post in it again if it can't. */
async function fixChannel(client, game) {
  if (!enabled()) return { ok: false, error: 'The hub is not set up.' };
  const guild = client.guilds.cache.get(guildId());
  if (!guild) return { ok: false, error: 'The bot is not in the hub server.' };
  try {
    const stored = data().channels[game.appId];
    if (stored && !guild.channels.cache.get(stored)) change(h => { delete h.channels[game.appId]; });
    const channel = await channelFor(guild, game.appId, game.name);
    await ensureCanPost(channel, guild);
    return { ok: true, channel };
  } catch (err) {
    return { ok: false, error: err?.code === 50013 ? 'Missing permissions in the hub server. Give the bot Manage Channels and Manage Roles there (or Administrator).' : err.message };
  }
}


// ── Following another server's announcement channel ───────────────────────────
// Many game servers post hotfixes in an Announcement channel that never reach Steam's news. Discord lets a channel "follow" one:
// the bot makes the follow into the game's hub channel, and Discord then delivers each new post there by itself.

const followsOf = (appId) => data().follows[appId] || [];

const FOLLOW_ERRORS = {
  10003: 'Discord does not know a channel with that ID. Check you copied the channel ID (not the server ID).',
  50001: 'Discord will not let the bot follow that channel. It has to be a public Announcement channel that its server allows others to follow.',
  50013: 'The bot needs the Manage Webhooks permission in the hub server (or Administrator).',
  50024: 'That is not an Announcement channel, so it can\'t be followed. Only channels with the megaphone icon can.',
  40005: 'Discord refused the follow because the request was too large.',
  30007: 'The hub channel already has the maximum number of webhooks.',
};

async function follow(client, game, sourceId) {
  if (!enabled()) return { ok: false, error: 'The hub is not set up. Add GAME_UPDATES_HUB_GUILD_ID to the bot variables.' };
  sourceId = String(sourceId || '').trim();
  if (!/^\d{15,25}$/.test(sourceId)) return { ok: false, error: 'A channel ID is just numbers, 17 to 20 of them.' };
  if (followsOf(game.appId).some(f => f.sourceId === sourceId)) return { ok: false, error: 'The hub already follows that channel for this game.' };
  const fixed = await fixChannel(client, game);
  if (!fixed.ok) return fixed;
  try {
    const res = await client.rest.post(Routes.channelFollowers(sourceId), { body: { webhook_channel_id: fixed.channel.id } });
    change(h => { h.follows[game.appId] = [...(h.follows[game.appId] || []), { sourceId, webhookId: res?.webhook_id || null, at: Date.now() }]; });
    log('INFO', `Following a channel for ${game.name}`, { tag: 'GAMES', source: sourceId });
    return { ok: true, channel: fixed.channel };
  } catch (err) {
    return { ok: false, error: FOLLOW_ERRORS[err?.code] || `Discord refused: ${err?.message || 'unknown reason'}` };
  }
}

/** Stop following. Removing the follow's webhook is what ends it; if it is already gone that is fine. */
async function unfollow(client, game, sourceId) {
  const f = followsOf(game.appId).find(x => x.sourceId === sourceId);
  if (!f) return { ok: false, error: 'That follow is not on the list.' };
  try { if (f.webhookId) await client.rest.delete(Routes.webhook(f.webhookId)); }
  catch (err) { if (err?.code !== 10015 && err?.status !== 404) return { ok: false, error: FOLLOW_ERRORS[err?.code] || `Discord refused: ${err?.message}` }; }
  change(h => { h.follows[game.appId] = (h.follows[game.appId] || []).filter(x => x.sourceId !== sourceId); if (!h.follows[game.appId].length) delete h.follows[game.appId]; });
  return { ok: true };
}

/** Games you added yourself that no server follows are checked here, so they are covered whoever is watching. */
async function pollOwned(client, alreadyDone = new Set()) {
  if (!enabled()) return;
  const { parseKey, fetchLatestFor } = require('./updates/sources');
  const { postKeys } = require('./gamePoller');
  for (const [appId, g] of Object.entries(data().games)) {
    if (alreadyDone.has(appId) || data().paused[appId]) continue;
    try {
      const { source, value } = parseKey(appId);
      if (!source) continue;
      const upd = await fetchLatestFor(source, value, g.name);
      if (upd) await mirror(client, appId, g.name, upd, postKeys(upd));
    } catch (err) { warnOnce(`own:${appId}`, `Could not read updates for ${g.name} (Game Hub)`, { game: g.name, source: appId, err }); }
    await new Promise(r => setTimeout(r, 1000));
  }
}

/** For /owner: whether it is on, and how many games have a channel. */
function status() {
  return { enabled: enabled(), guildId: guildId() || null, channels: Object.keys(data().channels).length };
}

module.exports = { mirror, status, enabled, slug, overview, byRef, refOf, addGame, removeGame, setPaused, setIncludeOld, postLatestNow, fixChannel, pollOwned, follow, unfollow, followsOf };
