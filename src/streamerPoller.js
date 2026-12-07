/**
 * Streamer polling engine.
 *
 * Intervals: Kick 60s · Twitch 60s · YouTube 5min
 *
 * Twitch also has instant push events (EventSub — see platforms/twitchEventSub.js).
 * While those are healthy, Twitch streamers they cover are only re-checked every
 * 5 minutes as a safety net; everything else is polled as above.
 *
 * API errors are throttled — same failure only logs once per 30 minutes
 * per streamer to keep the console clean.
 *
 * When a stream ends the Discord message is deleted (not edited).
 * While live the post is refreshed every 5 minutes: viewer count, category, title, a new stream picture and a new "Updated … ago" line.
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { log }            = require('./logger');
const { selectAll, selectOne, run } = require('./database');

const kick    = require('./platforms/kick');
const twitch  = require('./platforms/twitch');
const youtube = require('./platforms/youtube');
const twitchEventSub = require('./platforms/twitchEventSub');
const expiry = require('./expiry');

const INTERVALS      = { kick: 60_000, twitch: 60_000, youtube: 5 * 60_000 };
const UPDATE_COOLDOWN = 5 * 60_000;   // Min time between live embed refreshes
const RECONCILE_MS    = 5 * 60_000;   // Safety-net poll interval for streamers EventSub covers
const ERROR_THROTTLE  = 30 * 60_000;  // Only log same error once per 30 min

const COLOURS = { kick: 0x53FC18, twitch: 0x9146FF, youtube: 0xFF0000 };
// One line an hour instead of one per refresh: how many live posts were kept up to date.
let refreshes = 0, refreshSince = Date.now();
function noteRefresh() {
  refreshes++;
  if (Date.now() - refreshSince < 3_600_000) return;
  log('INFO', `Live posts kept up to date in the last hour: ${refreshes}`, { tag: 'STREAM' });
  refreshes = 0; refreshSince = Date.now();
}

const NAMES   = { kick: 'Kick',   twitch: 'Twitch', youtube: 'YouTube' };
const ICONS   = {
  kick:    'https://www.google.com/s2/favicons?domain=kick.com&sz=64',
  twitch:  'https://www.google.com/s2/favicons?domain=twitch.tv&sz=64',
  youtube: 'https://www.youtube.com/favicon.ico',
};

/**
 * A stream's picture keeps the same address for the whole stream while the picture itself changes every few minutes.
 * Discord and the card drawing both remember a picture by its address, so a value that changes every minute is added:
 * each refresh then fetches the current picture instead of showing the first one again.
 */
function freshPicture(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    if ([...u.searchParams.keys()].some(k => /sig|token|expires|policy|key-pair/i.test(k))) return url;   // a signed address must not be altered
    u.searchParams.set('pb', String(Math.floor(Date.now() / 60_000)));
    return u.toString();
  } catch { return url; }
}

// Track last error log time per streamer to avoid spam
const errorLastLogged = new Map();
expiry.track('streamerPoller.errorLastLogged', errorLastLogged, { stale: expiry.olderThan(24 * 3_600_000) });

function throttleLog(key, message, extra = {}) {
  const last = errorLastLogged.get(key) || 0;
  if (Date.now() - last < ERROR_THROTTLE) return;
  errorLastLogged.set(key, Date.now());
  log('WARN', message, extra);
}

// ── Embed builder ──────────────────────────────────────────────────────────────

// Kick posts show no picture for some people. Say once per streamer what Kick sent, so the cause can be read from the console.
const kickNoted = new Set();
function noteKickPicture(status) {
  const key = status.url;
  if (kickNoted.has(key)) return;
  if (kickNoted.size > 500) kickNoted.clear();
  kickNoted.add(key);
  let what = 'Kick sent no picture address';
  try { if (status.thumbnail) { const u = new URL(status.thumbnail); what = `picture address ${u.host}${u.pathname.slice(0, 60)}${u.search ? ' (with a query part)' : ''}`; } } catch { what = 'Kick sent an address that is not a web address'; }
  log('INFO', `Kick: ${status.displayName || status.url}: ${what}`, { tag: 'STREAM' });
}

function buildLiveEmbed(platform, sub, status) {
  const name  = sub.display_name || status.displayName || sub.username;
  const embed = new EmbedBuilder()
    .setColor(COLOURS[platform])
    .setAuthor({ name: NAMES[platform], iconURL: ICONS[platform] })
    .setTitle(`${name} is now live!`)
    .setURL(status.url)
    .setDescription(status.title || 'No stream title')
    .setTimestamp()
    .setFooter({ text: `${NAMES[platform]} • Live` });

  if (status.category) {
    embed.addFields({ name: 'Playing', value: status.category, inline: true });
  }

  if (status.viewers !== null && status.viewers >= 0) {
    embed.addFields({ name: 'Viewers', value: status.viewers.toLocaleString(), inline: true });
  }

  if (status.thumbnail) embed.setImage(freshPicture(status.thumbnail));
  if (platform === 'kick') noteKickPicture(status);

  return embed;
}

function buildWatchButton(url) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Watch stream')
      .setURL(url)
      .setStyle(ButtonStyle.Link)
  );
}

// ── Per-subscription lock ──────────────────────────────────────────────────────
// A poll and an EventSub push can land for the same streamer at the same moment.
// Running them one after another (each re-reading the row first) guarantees only
// one of them posts the "is live" message.

const locks = new Map();

function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(id, next);
  next.catch(() => {}).finally(() => { if (locks.get(id) === next) locks.delete(id); });
  return next;
}

// ── Check a single subscription ────────────────────────────────────────────────

function checkSubscription(client, sub) {
  return withLock(sub.id, async () => {
    const fresh = await selectOne('SELECT * FROM streamer_subscriptions WHERE id = ?', [sub.id]);
    if (!fresh) return;                        // removed while we were waiting
    return checkSubscriptionLocked(client, fresh);
  });
}

async function checkSubscriptionLocked(client, sub) {
  const modules  = { kick, twitch, youtube };
  const mod      = modules[sub.platform];
  if (!mod) return;

  const errKey = `${sub.platform}:${sub.username}`;
  const status  = await mod.getStreamStatus(sub.username);

  // API returned an error object
  if (!status || status.error) {
    const errCode = status?.error;
    if (errCode === 403) {
      throttleLog(errKey, `${NAMES[sub.platform]}: access blocked for ${sub.display_name || sub.username} (403) — Kick/Twitch may be blocking this server's IP or credentials are wrong`);
    } else if (typeof errCode === 'string') {
      throttleLog(errKey, `${NAMES[sub.platform]} check failed for ${sub.display_name || sub.username}`, { error: errCode });
    } else {
      throttleLog(errKey, `${NAMES[sub.platform]} check failed for ${sub.display_name || sub.username}`);
    }
    return;
  }

  // Clear error throttle on successful response
  errorLastLogged.delete(errKey);

  const wasLive   = sub.is_live === 1;
  const isNowLive = status.isLive;

  // ── Post the "is live" message ──────────────────────────────────────────────
  // Also used to recover: a stream the database says is live but whose message is gone (deleted by someone, or
  // lost around a restart) gets a fresh post, so the alert never silently stops updating.
  const post = async (reason) => {
    try {
      const guild   = await client.guilds.fetch(sub.guild_id);
      const channel = await guild.channels.fetch(sub.discord_channel_id);
      if (!channel?.isTextBased()) return;

      const content = sub.role_id && reason === 'new' ? `<@&${sub.role_id}>` : undefined;   // recovery posts don't ping again
      const message = await channel.send({
        content,
        allowedMentions: content ? { roles: [sub.role_id] } : { parse: [] },
        embeds:     [buildLiveEmbed(sub.platform, sub, status)],
        components: [buildWatchButton(status.url)],
        liveStamp:  true,
        showpiece:  'links',
      });

      await run(
        `UPDATE streamer_subscriptions
         SET is_live = 1, last_message_id = ?, last_went_live = COALESCE(?, last_went_live),
             last_stream_title = ?, last_updated_at = ?
         WHERE id = ?`,
        [message.id, reason === 'new' ? Date.now() : null, status.title, Date.now(), sub.id]
      );
    } catch (err) {
      // a channel that was deleted would otherwise be reported again every minute for as long as the stream lasts
      throttleLog(`post:${sub.id}`, `Failed to post live notification for ${sub.display_name || sub.username}`, { guild: sub.guild_id, err });
    }
  };

  // ── Just went live ──────────────────────────────────────────────────────────
  if (!wasLive && isNowLive) {
    log('INFO', `${NAMES[sub.platform]}: ${sub.display_name || sub.username} went live`);
    await post('new');
  }

  // ── Still live — refresh embed viewer count every 5 min ────────────────────
  else if (wasLive && isNowLive) {
    if (!sub.last_message_id) { log('INFO', `${NAMES[sub.platform]}: ${sub.display_name || sub.username} is live with no post, posting it`); return post('recover'); }
    const lastUpdated = sub.last_updated_at || 0;
    if (Date.now() - lastUpdated < UPDATE_COOLDOWN) return;

    let guild = null;
    try {
      guild = await client.guilds.fetch(sub.guild_id);
      const channel = await guild.channels.fetch(sub.discord_channel_id);
      const message = await channel?.messages.fetch(sub.last_message_id).catch(() => null);
      if (!message) { log('INFO', `${NAMES[sub.platform]}: the post for ${sub.display_name || sub.username} is gone, posting it again`); return post('recover'); }

      // keep whatever the post says above the picture (the role ping), minus the old "Updated" line, which is renewed by liveStamp
      const kept = String(message.content || '').split('\n').filter(l => !l.startsWith('-# Updated')).join('\n').trim();
      await message.edit({
        content:         kept || undefined,
        embeds:          [buildLiveEmbed(sub.platform, sub, status)],
        components:      [buildWatchButton(status.url)],
        allowedMentions: { parse: [] },          // an edit never pings anyone again
        liveStamp:       true,
        showpiece:       'links',
      });

      await run(
        'UPDATE streamer_subscriptions SET last_stream_title = ?, last_updated_at = ? WHERE id = ?',
        [status.title, Date.now(), sub.id]
      );
      log('DEBUG', `${NAMES[sub.platform]}: refreshed the live post for ${sub.display_name || sub.username}`, { guild: guild.name, viewers: status.viewers ?? 'unknown' });
      noteRefresh();
    } catch (err) {
      throttleLog(`edit:${sub.id}`, `Could not update the live post for ${sub.display_name || sub.username}`, { guild: guild?.name || sub.guild_id, err });
    }
  }

  // ── Just went offline — delete the message ─────────────────────────────────
  else if (wasLive && !isNowLive) {
    log('INFO', `${NAMES[sub.platform]}: ${sub.display_name || sub.username} went offline`);

    if (sub.last_message_id) {
      try {
        const guild   = await client.guilds.fetch(sub.guild_id);
        const channel = await guild.channels.fetch(sub.discord_channel_id);
        const message = await channel?.messages.fetch(sub.last_message_id).catch(() => null);
        if (message) await message.delete();
      } catch { /* message already gone */ }
    }

    await run('UPDATE streamer_subscriptions SET is_live = 0, last_message_id = NULL, last_updated_at = NULL WHERE id = ?', [sub.id]);
  }
}

// ── Poll platform ──────────────────────────────────────────────────────────────

const lastReconciled = new Map();   // subscription id → last time we checked it

const polling = new Map();   // platform → when its current poll started

async function pollPlatform(client, platform) {
  if (!require('./globalConfig').featureEnabled('streamerAlerts')) return;   // global switch (/owner features)
  // a poll that is still running is left to finish; one stuck for over 5 minutes is not waited for
  const running = polling.get(platform);
  if (running && Date.now() - running < 5 * 60_000) return;
  polling.set(platform, Date.now());
  try { await pollSubscriptions(client, platform); }
  finally { polling.delete(platform); }
}

async function pollSubscriptions(client, platform) {
  const subs = (await selectAll('SELECT * FROM streamer_subscriptions WHERE platform = ?', [platform])).filter(x => !require('./globalConfig').isLocked(x.guild_id, 'streamerAlerts'));

  for (const sub of subs) {
    // EventSub is delivering for this streamer → only do the occasional safety-net check
    if (platform === 'twitch' && twitchEventSub.covers(sub.username) &&
        Date.now() - (lastReconciled.get(sub.id) || 0) < RECONCILE_MS) continue;

    // one broken subscription must never stop the ones after it
    try { await checkSubscription(client, sub); }
    catch (err) { throttleLog(`check:${sub.id}`, `Could not check ${sub.display_name || sub.username}`, { guild: sub.guild_id, err }); }
    lastReconciled.set(sub.id, Date.now());
    await new Promise(r => setTimeout(r, 500));
  }

  const live = new Set(subs.map(s => s.id));                // forget removed subscriptions
  for (const id of lastReconciled.keys()) if (!live.has(id)) lastReconciled.delete(id);
}

// ── EventSub push handler ──────────────────────────────────────────────────────
// Twitch's "streams" API can lag a few seconds behind the push event, so if it
// doesn't show the expected state yet we look again a little later.

async function handleEventSubSignal(client, login, kind, opts = {}) {
  if (!require('./globalConfig').featureEnabled('streamerAlerts')) return;
  const delays = opts.delays || (kind === 'online' ? [0, 4_000, 12_000, 30_000] : [0, 8_000]);
  const find   = async () => (await selectAll(
    "SELECT * FROM streamer_subscriptions WHERE platform = 'twitch' AND LOWER(username) = ?", [login.toLowerCase()]
  )).filter(x => !require('./globalConfig').isLocked(x.guild_id, 'streamerAlerts'));

  for (const delay of delays) {
    if (delay) await new Promise(r => setTimeout(r, delay));

    const subs = await find();
    if (subs.length === 0) return;
    for (const sub of subs) {
      await checkSubscription(client, sub);
      lastReconciled.set(sub.id, Date.now());
    }

    const settled = (await find()).every(s => kind === 'online' ? s.is_live === 1 : s.is_live !== 1);
    if (settled) return;
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────

async function startStreamerPoller(client) {
  const hasTwitch  = twitch.hasCredentials();
  const hasYoutube = !!process.env.YOUTUBE_API_KEY;
  const hasKick    = kick.hasCredentials();

  log('INFO', 'Streamer poller online', {
    kick:    hasKick ? 'enabled (official API)' : 'legacy unofficial API — set KICK_CLIENT_ID + KICK_CLIENT_SECRET',
    twitch:  hasTwitch  ? 'enabled' : 'disabled — set TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET',
    youtube: hasYoutube ? 'enabled' : 'disabled — set YOUTUBE_API_KEY',
  });

  await kick.validateCredentials();
  if (hasTwitch) {
    await twitch.validateCredentials();
    // Instant push alerts; polling keeps running as the safety net either way.
    twitchEventSub.start({
      onSignal: (login, kind) => handleEventSubSignal(client, login, kind),
    }).catch(err => log('WARN', `Twitch EventSub failed to start: ${err.message}`));
  }

  const tick = (platform) => pollPlatform(client, platform).catch(err => log('WARN', `${NAMES[platform]} poll failed`, { err }));
  setTimeout(() => { tick('kick'); setInterval(() => tick('kick'), INTERVALS.kick); }, 5000);
  if (hasTwitch)  setTimeout(() => { tick('twitch'); setInterval(() => tick('twitch'), INTERVALS.twitch); }, 10000);
  if (hasYoutube) setTimeout(() => { tick('youtube'); setInterval(() => tick('youtube'), INTERVALS.youtube); }, 15000);
}

module.exports = { startStreamerPoller, handleEventSubSignal, pollPlatform, checkSubscription, freshPicture, buildLiveEmbed, buildWatchButton };
