/**
 * Game alerts polling engine.
 *
 * Game updates     — every 15 minutes (Steam, Minecraft, Riot, RSS — see src/updates/)
 * Epic free games  — every 6 hours
 * Steam and GOG free games — every 3 hours (short-window promos)
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { log }            = require('./logger');
const { selectAll, run } = require('./database');
const { getSteamFree, buildSteamFreeEmbed } = require('./platforms/steamFree');
const { getGiveaways, buildGiveawayEmbed } = require('./platforms/giveaways');
const { fetchLatest, isUpdateKey } = require('./updates/sources');
const { buildUpdateCard } = require('./updates/format');
const patchReader = require('./patchReader');
const { getFreeGames } = require('./platforms/epicGames');
const { STORES } = require('./freeGames');
const expiry = require('./expiry');

const UPDATE_INTERVAL     = 15 * 60 * 1000;
const EPIC_INTERVAL       =  6 * 60 * 60 * 1000;
const STEAM_FREE_INTERVAL =  3 * 60 * 60 * 1000; // 3h — catches shorter promotions

const EPIC_COLOUR  = 0x0078F2;

function formatTagLine(tags) {
  if (!tags?.length) return null;
  return tags.map((t) => `**${t}**`).join('  ');
}

// ── Reliable channel fetch ─────────────────────────────────────────────────────
// guild.channels.fetch() can return inconsistent objects — use client.channels.fetch() instead
async function fetchChannel(client, channelId) {
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased()) return null;
    return channel;
  } catch { return null; }
}

// ── Steam game update embed ────────────────────────────────────────────────────
function buildEpicGameEmbed(game) {
  const endsAt    = game.endsAt
    ? `<t:${Math.floor(new Date(game.endsAt).getTime() / 1000)}:D>`
    : null;
  const priceLine = [
    game.origPrice ? `~~${game.origPrice}~~` : null,
    '**Free**',
    endsAt ? `until ${endsAt}` : null,
  ].filter(Boolean).join(' ');

  const tagLine = formatTagLine(game.tags);
  const desc = [
    game.description || null,
    '',
    priceLine,
    '',
    `[Open in browser ↗](${game.url})`,
    tagLine ? '' : null,
    tagLine,
  ].filter(v => v !== null).join('\n');

  const embed = new EmbedBuilder()
    .setColor(EPIC_COLOUR)
    .setTitle(game.title)
    .setURL(game.url)
    .setDescription(desc)
    .setFooter({ text: 'Epic Games Store • Free Game' });

  if (game.image) embed.setImage(game.image);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Claim free game')
      .setURL(game.url)
      .setStyle(ButtonStyle.Link)
  );
  return { embed, row };
}

// ── Check a Steam game subscription ───────────────────────────────────────────
// ── Game updates (every source) ────────────────────────────────────────────────

/** Post one update card to a subscription's channel. */
async function postUpdate(client, sub, update) {
  const channel = await fetchChannel(client, sub.channel_id);
  if (!channel) return false;
  const post = { ...update, game: sub.game_name || update.game };
  let card = buildUpdateCard(post);
  // a long update: the channel gets the first part, and the rest is kept for the "Read the rest" button
  const readerId = card.rest.length ? await patchReader.save(sub.guild_id, sub.channel_id, { title: post.title, url: post.url, pages: card.rest }) : null;
  if (readerId) card = buildUpdateCard(post, readerId);
  const { rest, ...message } = card;
  let sent;
  try {
    // patch notes are read and copied, so they always go out as a classic embed, whatever look the server chose (free games and streams stay cards)
    sent = await channel.send({ content: sub.role_id ? `<@&${sub.role_id}>` : undefined, ...message, plainEmbeds: true, allowedMentions: sub.role_id ? { roles: [sub.role_id] } : { parse: [] } });   // the one role this subscription pings
  } catch (err) {
    await patchReader.discard(readerId);   // it never went out, so its stored pages are not needed
    throw err;
  }
  await patchReader.attach(readerId, sent?.id);
  return true;
}

const warnedAt = new Map();
expiry.track('gamePoller.warnedAt', warnedAt, { stale: expiry.olderThan(3 * 3_600_000) });
const warnOnce = (key, message, ctx) => {
  if (Date.now() - (warnedAt.get(key) || 0) < 3600_000) return;
  warnedAt.set(key, Date.now());
  log('WARN', message, ctx);
};

/** Servers the owner has switched game alerts off for are left out. */
const unlocked = (subs) => subs.filter(s => !require('./globalConfig').isLocked(s.guild_id, 'gameAlerts'));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TIMING = { feedPause: 1000, betweenPosts: 1000 };   // feedPause: each reader waits this long after a feed, so a site is never hammered. Tests set both to 0
const FETCH_PARALLEL = 3;     // feeds read at once
const FEEDS_PER_ROUND = 30;   // feeds held in memory at once (a patch note can be large)

/** Run `fn` over `items`, at most `limit` at a time. */
async function inParallel(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

let pollingUpdates = false;

/** Check every game-update subscription (one fetch per game, shared by all servers watching it). */
async function pollUpdates(client) {
  if (!require('./globalConfig').featureEnabled('gameAlerts')) return;   // global switch (/owner features)
  // A round that is still running when the next one is due (many feeds, a slow site) must not be started a second time on top of itself
  if (pollingUpdates) { warnOnce('poll-running', 'The game update check is still running, so this round was skipped. If this repeats, the bot is watching more feeds than it can read in 15 minutes.', { tag: 'GAMES' }); return; }
  pollingUpdates = true;
  try {
    const subs = unlocked(await selectAll(`SELECT * FROM game_subscriptions WHERE app_id NOT IN ${require('./freeGames').SQL_IDS}`, []));
    const byFeed = new Map();   // app_id → every server's subscription to it
    for (const sub of subs) if (isUpdateKey(sub.app_id)) byFeed.set(sub.app_id, [...(byFeed.get(sub.app_id) || []), sub]);
    const feeds = [...byFeed.keys()];

    for (let at = 0; at < feeds.length; at += FEEDS_PER_ROUND) {
      const round = feeds.slice(at, at + FEEDS_PER_ROUND), fetched = new Map();   // app_id → update | null | Error
      await inParallel(round, FETCH_PARALLEL, async (id) => {
        const first = byFeed.get(id)[0];
        try { fetched.set(id, await fetchLatest(first)); }
        // a refused request is one plain line, anything else keeps its trace
        catch (err) { fetched.set(id, err); warnOnce(id, `Could not read updates for ${first.game_name}`, /answered \d{3}|would not let/i.test(err.message) ? { tag: 'GAMES', source: id, error: err.message } : { tag: 'GAMES', source: id, err }); }
        await sleep(TIMING.feedPause);
      });
      for (const id of round) for (const sub of byFeed.get(id)) await handleUpdate(client, sub, fetched.get(id));
    }
  } finally { pollingUpdates = false; }
}

/** One server's subscription, given the latest post of the feed it follows. */
async function handleUpdate(client, sub, update) {
  if (!update || update instanceof Error) return;

  // A post can be known by more than one number (Steam's feed and its news API number the same post differently, and which
  // one answers can change from one check to the next), so every number and the title are remembered. Seeing any of them again is the same post.
  const seen = (sub.last_post_id || '').split(',').filter(Boolean);
  const keys = postKeys(update);
  const remember = () => [...keys, ...seen.filter(k => !keys.includes(k))].slice(0, 12).join(',');
  if (keys.some(k => seen.includes(k))) return;
  if (update.date && Date.now() - update.date > 7 * 86_400_000) { await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [remember(), sub.id]); return; }   // never announce an old post as new: if numbering ever changes, just remember it
  if (!seen.length) { await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [remember(), sub.id]); return; }   // no baseline yet: remember, don't spam

  try {
    if (await postUpdate(client, sub, update)) {
      await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [remember(), sub.id]);
      log('INFO', `Posted update: ${update.title}`, { tag: 'GAMES', game: sub.game_name, guild: sub.guild_id });
    }
  } catch (err) { log('WARN', 'Failed to post a game update', { game: sub.game_name, err }); }
}

/** Every way a post can be recognised: its number(s) and its title (letters and digits only, no commas). */
function postKeys(update) {
  const title = String(update.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 48);
  return [...new Set([String(update.id), ...(update.altIds || []).map(String), title && `t:${title}`].filter(Boolean))];
}

async function checkEpicGames(client) {
  if (!require('./globalConfig').featureEnabled('gameAlerts')) return;   // global switch (/owner features)
  const subs = unlocked(await selectAll('SELECT * FROM game_subscriptions WHERE app_id = ?', ['epic']));
  if (!subs.length) return;

  const { current, upcoming } = await getFreeGames();
  if (!current.length) return;

  const currentKey = current.map(g => g.title).sort().join('|');

  for (const sub of subs) {
    if (sub.last_post_id === currentKey) continue;
    // After a post that failed half way, "<key>#2" means the first two games were already posted (and the role pinged): carry on from there
    const done = sub.last_post_id?.startsWith(`${currentKey}#`) ? Number(sub.last_post_id.slice(currentKey.length + 1)) || 0 : 0;
    try {
      const channel = await fetchChannel(client, sub.channel_id);
      if (!channel) continue;

      const content = sub.role_id ? `<@&${sub.role_id}>` : undefined;

      for (let i = done; i < current.length; i++) {
        const { embed, row } = buildEpicGameEmbed(current[i]);
        await channel.send({ content: i === 0 ? content : undefined, embeds: [embed], components: [row], showpiece: 'links', allowedMentions: sub.role_id ? { roles: [sub.role_id] } : { parse: [] } });
        await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [`${currentKey}#${i + 1}`, sub.id]);   // written after every post, so a failure later in the batch never repeats this one
        if (i < current.length - 1) await sleep(TIMING.betweenPosts);
      }

      if (upcoming.length > 0) {
        const upEmbed = new EmbedBuilder()
          .setColor(EPIC_COLOUR)
          .setTitle('Coming up free on Epic')
          .setDescription(upcoming.map(g => {
            const starts = g.startsAt
              ? `<t:${Math.floor(new Date(g.startsAt).getTime() / 1000)}:D>`
              : 'Soon';
            return `**${g.title}** — free from ${starts}${g.origPrice ? ` (normally ${g.origPrice})` : ''}`;
          }).join('\n'))
          .setFooter({ text: 'Epic Games Store' });
        await channel.send({ embeds: [upEmbed], showpiece: 'links' });
      }

      await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [currentKey, sub.id]);
      log('INFO', `Posted ${current.length} Epic free game(s)`, { guild: sub.guild_id });
    } catch (err) {
      log('WARN', 'Failed to post Epic free games', { err });
    }
  }
}

// ── Steam and GOG free games ───────────────────────────────────────────────────
/** Post new free-to-keep games for one store ('steam_free' or 'gog_free') to every server that follows it. */
async function checkGiveaways(client, appId) {
  if (!require('./globalConfig').featureEnabled('gameAlerts')) return;   // global switch (/owner features)
  const subs = unlocked(await selectAll('SELECT * FROM game_subscriptions WHERE app_id = ?', [appId]));
  if (!subs.length) return;
  const { label, platform } = STORES[appId];

  // Steam comes straight from the Steam store. GOG uses GamerPower, which lists GOG's own giveaways
  let games;
  if (appId === 'steam_free') {
    games = (await getSteamFree()).map(g => ({ key: g.key, build: async () => buildSteamFreeEmbed(g) }));
  } else {
    const giveaways = await getGiveaways(platform);
    if (!giveaways) { warnOnce('gamerpower', 'GamerPower unreachable, skipping GOG free games', {}); return; }
    games = giveaways.map(g => ({ key: g.id, build: async () => buildGiveawayEmbed(g, label) }));
  }
  if (!games.length) return;

  for (const sub of subs) {
    const seenIds  = (sub.last_post_id || '').split(',').filter(Boolean);
    const newGames = games.filter(g => !seenIds.includes(g.key));
    if (!newGames.length) continue;

    try {
      const channel = await fetchChannel(client, sub.channel_id);
      if (!channel) continue;
      const content = sub.role_id ? `<@&${sub.role_id}>` : undefined;

      const posted = [...seenIds];
      for (let i = 0; i < newGames.length; i++) {
        const { embed, row } = await newGames[i].build();
        await channel.send({ content: i === 0 ? content : undefined, embeds: [embed], components: [row], showpiece: 'links', allowedMentions: sub.role_id ? { roles: [sub.role_id] } : { parse: [] } });
        posted.push(newGames[i].key);
        await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [[...new Set(posted)].slice(-200).join(','), sub.id]);   // written after every post, so a failure later in the batch never repeats this one
        if (i < newGames.length - 1) await sleep(TIMING.betweenPosts);
      }

      const allSeen = [...new Set([...seenIds, ...games.map(g => g.key)])].slice(-200).join(',');
      await run('UPDATE game_subscriptions SET last_post_id = ? WHERE id = ?', [allSeen, sub.id]);
      log('INFO', `Posted ${newGames.length} ${label} free game(s)`, { guild: sub.guild_id });
    } catch (err) {
      log('WARN', `Failed to post ${label} free games`, { err });
    }
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────
function startGamePoller(client) {
  log('INFO', 'Game poller started');

  // Game updates (Steam, Minecraft, Riot, RSS) — every 15 minutes
  setTimeout(() => {
    pollUpdates(client);
    setInterval(() => pollUpdates(client), UPDATE_INTERVAL);
  }, 20000);

  // Epic free games — every 6 hours
  setTimeout(() => {
    checkEpicGames(client);
    setInterval(() => checkEpicGames(client), EPIC_INTERVAL);
  }, 30000);

  // Steam and GOG free games — every 3 hours
  setTimeout(() => {
    const both = () => { checkGiveaways(client, 'steam_free'); checkGiveaways(client, 'gog_free'); };
    both();
    setInterval(both, STEAM_FREE_INTERVAL);
  }, 40000);
}

module.exports = { startGamePoller, pollUpdates, checkEpicGames, checkGiveaways, postUpdate, postKeys, _timing: TIMING };
