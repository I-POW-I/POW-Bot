/**
 * /demo: the support server's "try it" panel. Everything here is a preview that only the person who asked can see.
 * Nothing is saved, nothing is posted in a channel, and nothing is sent to anyone else.
 *
 * It uses the bot's real post builders (the same code that makes a live alert, a patch note post, a feed post, a welcome post and
 * so on), so what a tester sees is what a server would get. The lookups go to the live services (Twitch, Kick, YouTube, Steam,
 * Epic, GOG, the feed's own address), through the same safe fetching the bot always uses.
 *
 * Buttons: pnl:demo:<action>. The panel is opened by commands/demo.js and answered by src/commandPanels.js.
 */

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, MessageFlags,
} = require('discord.js');
const { log } = require('./logger');

const eph = [MessageFlags.Ephemeral], BLUE = 0x5865F2;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const linkButton = (label, url) => new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
const clip = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const input = (id, label, o = {}) => row(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(o.max || 200).setPlaceholder(o.placeholder || ''));
const modal = (id, title, ...rows) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...rows);
const textOf = (i, id) => { try { return i.fields.getTextInputValue(id).trim(); } catch { return ''; } };
const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

/** Said above every preview, so nobody thinks a real post went out. */
const NOTE = '-# Preview. Only you can see this and nothing was posted or saved.';

const PAGES = {
  alerts: { label: 'Alerts and feeds', desc: 'Streamers, game updates, free games and feeds, fetched live' },
  posts: { label: 'Welcome and member posts', desc: 'Welcome, leave, birthday, giveaway and leaderboard, in each look' },
  safety: { label: 'Safety', desc: 'The Security Check Point post and its stats page' },
};
const lookOf = (d) => { const f = require('./cards').FORMATS; return f[d.look] ? { format: d.look } : {}; };
const lookLabel = (d) => require('./cards').FORMATS[d.look]?.label || 'this server\'s own';
const styleLabel = (d) => require('./cards').STYLES[d.style]?.label || 'this server\'s own';
const cpLabel = (d) => { const a = require('./checkpoint').ACTIONS; return (a[d.cpact] || a.softban).label; };
const PLATFORMS = [['twitch', 'Twitch'], ['kick', 'Kick'], ['youtube', 'YouTube']];
const NAMES = Object.fromEntries(PLATFORMS);
const COLOURS = { twitch: 0x9146FF, kick: 0x53FC18, youtube: 0xFF0000 };
const COOLDOWN_MS = 6000;
const lastUse = new Map();   // user → when they last asked for a lookup (the lookups go to other websites, so they are paced)
const tooSoon = (userId) => {
  const now = Date.now(), at = lastUse.get(userId) || 0;
  if (lastUse.size > 500) for (const [k, v] of lastUse) if (now - v > 60_000) lastUse.delete(k);
  if (now - at < COOLDOWN_MS) return Math.ceil((COOLDOWN_MS - (now - at)) / 1000);
  lastUse.set(userId, now); return 0;
};

/** Shown in place of a result when the lookup itself failed, in words a person can use. */
const sorry = (what) => ({ content: `${NOTE}\n${what}`.slice(0, 2000), allowedMentions: { parse: [] } });

const demo = {
  async view(i, d, note) {
    const page = PAGES[d.page] ? d.page : 'alerts';
    const pageMenu = new StringSelectMenuBuilder().setCustomId('pnl:demo:page').setPlaceholder('What do you want to try?')
      .addOptions(Object.entries(PAGES).map(([value, p]) => ({ label: p.label, description: p.desc, value, default: value === page })));
    const lines = {
      alerts: [
        'Pick something to preview. The bot fetches the real thing and shows you the post a server would get. Only you see it, and nothing is posted or saved.', '',
        '**Streamer alert** a Twitch, Kick or YouTube channel, by name or link. If they are live you get the live alert. If not, the latest stream or upload where the site gives one',
        '**Game update** a game\'s newest patch notes: Steam games by name, plus Minecraft, Fortnite, League of Legends, VALORANT and TFT, or any RSS link',
        '**Free game** what is free right now on Epic, Steam and GOG',
        '**Feed or link** any RSS link, a YouTube channel or a subreddit'],
      posts: [
        'Sample posts with made-up details. Pick a look and a picture style first, then press a button. A server chooses these in `/setup`.', '',
        '**Welcome and Leave** the post a member gets when they join or leave',
        '**Birthday** the post on someone\'s birthday',
        '**Giveaway** a running giveaway, the button does nothing here',
        '**Leaderboard** the voice leaderboard with made-up names and times',
        `**Look** ${lookLabel(d)} · **Picture style** ${styleLabel(d)}`],
      safety: [
        'The Security Check Point is a channel that catches spam bots and hacked accounts. These are the post and the stats page it shows, with made-up numbers.', '',
        '**Check Point post** what sits in the trap channel. The button on it opens the stats page',
        '**Stats page** what the button opens: this server, then every server, and a small joke',
        `**What happens to them** ${cpLabel(d)}`],
    }[page];
    const embed = new EmbedBuilder().setColor(BLUE).setTitle('Try the bot').setDescription([note, ...lines].filter(Boolean).join('\n'));
    const rows = [row(pageMenu)];
    if (page === 'alerts') {
      const platform = d.platform || 'twitch';
      rows.push(
        row(new StringSelectMenuBuilder().setCustomId('pnl:demo:platform').setPlaceholder('Streamer platform (used when you type a name, not a link)')
          .addOptions(PLATFORMS.map(([value, label]) => ({ label, value, default: value === platform })))),
        row(button('pnl:demo:streamer', 'Streamer alert…', ButtonStyle.Primary), button('pnl:demo:game', 'Game update…', ButtonStyle.Primary), button('pnl:demo:free', 'Free game', ButtonStyle.Primary), button('pnl:demo:feed', 'Feed or link…', ButtonStyle.Primary)));
    } else if (page === 'posts') {
      const cards = require('./cards'), look = d.look || 'auto', style = d.style || 'auto';
      rows.push(
        row(new StringSelectMenuBuilder().setCustomId('pnl:demo:look').setPlaceholder('How welcome, leave and birthday posts look')
          .addOptions([{ label: 'This server\'s own look', value: 'auto', description: 'What /setup has chosen here', default: look === 'auto' }, ...Object.entries(cards.FORMATS).map(([value, f]) => ({ label: f.label, description: f.desc, value, default: look === value }))])),
        row(new StringSelectMenuBuilder().setCustomId('pnl:demo:style').setPlaceholder('Picture style (for the looks with an image)')
          .addOptions([{ label: 'This server\'s own style', value: 'auto', default: style === 'auto' }, ...Object.entries(cards.STYLES).map(([value, s]) => ({ label: s.label, description: s.desc, value, default: style === value }))])),
        row(button('pnl:demo:welcome', 'Welcome'), button('pnl:demo:leave', 'Leave'), button('pnl:demo:birthday', 'Birthday'), button('pnl:demo:giveaway', 'Giveaway'), button('pnl:demo:leaderboard', 'Leaderboard')));
    } else {
      const cp = require('./checkpoint'), act = cp.ACTIONS[d.cpact] ? d.cpact : 'softban';
      rows.push(
        row(new StringSelectMenuBuilder().setCustomId('pnl:demo:cpact').setPlaceholder('What happens to someone who posts there?')
          .addOptions(Object.entries(cp.ACTIONS).map(([value, a]) => ({ label: a.label, description: a.desc, value, default: value === act })))),
        row(button('pnl:demo:cpost', 'Check Point post', ButtonStyle.Primary), button('pnl:demo:cstats', 'Stats page', ButtonStyle.Primary)));
    }
    return { embeds: [embed], components: rows };
  },

  async handle(i, action, arg, d) {
    const support = require('./supportServer');
    if (!support.isSupport(i.guildId)) { await i.reply({ content: 'This one only works in the POW-Bot support server.', flags: eph }).catch(() => {}); return true; }
    if (i.isStringSelectMenu() && action === 'platform') { d.platform = PLATFORMS.some(p => p[0] === i.values[0]) ? i.values[0] : 'twitch'; await i.update(await this.view(i, d)); return true; }
    if (i.isStringSelectMenu() && ['page', 'look', 'style', 'cpact'].includes(action)) {
      const v = i.values[0], cards = require('./cards'), cp = require('./checkpoint');
      if (action === 'page' && PAGES[v]) d.page = v;
      else if (action === 'look' && (v === 'auto' || cards.FORMATS[v])) d.look = v;
      else if (action === 'style' && (v === 'auto' || cards.STYLES[v])) d.style = v;
      else if (action === 'cpact' && cp.ACTIONS[v]) d.cpact = v;
      await i.update(await this.view(i, d)); return true;
    }

    // buttons that ask a question first
    if (i.isButton()) {
      if (action === 'streamer') { await i.showModal(modal('pnl:demo:streamerm', 'Streamer alert', input('who', 'Name or link', { placeholder: 'shroud, kick.com/xqc, youtube.com/@MrBeast' }))); return true; }
      if (action === 'game') { await i.showModal(modal('pnl:demo:gamem', 'Game update', input('game', 'Game name, or an RSS link', { max: 300, placeholder: 'Rust, Minecraft, Valorant, Fortnite…' }))); return true; }
      if (action === 'feed') { await i.showModal(modal('pnl:demo:feedm', 'Feed or link', input('link', 'RSS link, YouTube channel or subreddit', { max: 300, placeholder: 'https://site.com/feed, @MrBeast, r/pcgaming' }))); return true; }
    }

    // everything else answers with a private message of its own, so the panel stays where it is
    if (['streamerm', 'gamem', 'feedm', 'free'].includes(action)) {
      const wait = tooSoon(i.user.id);
      if (wait) { await i.reply({ content: `Give it ${wait} more second${wait === 1 ? '' : 's'}. These go and ask other websites, so they are paced.`, flags: eph }); return true; }
    }
    await i.deferReply({ flags: eph });
    try {
      const out = await this.build(i, action, d);
      if (!out) { await i.editReply({ content: 'That one is not available.' }); return true; }
      const [first, ...more] = Array.isArray(out) ? out : [out];
      await i.editReply(first);
      for (const m of more.slice(0, 4)) await i.followUp({ ...m, flags: (m.flags || 0) | MessageFlags.Ephemeral });
    } catch (err) {
      log('WARN', 'Demo preview failed', { tag: 'DEMO', action, err });
      await i.editReply({ content: 'Something went wrong making that preview. Try again in a moment.' }).catch(() => {});
    }
    return true;
  },

  /** The private message(s) for one action: a text line above the post saying what it is, then the post itself. */
  async build(i, action, d = {}) {
    switch (action) {
      case 'streamerm': return streamer(textOf(i, 'who'), d.platform);
      case 'gamem': return game(textOf(i, 'game'));
      case 'feedm': return feed(i, textOf(i, 'link'));
      case 'free': return freeGames();
      case 'welcome': return welcome(i, 'welcome', d);
      case 'leave': return welcome(i, 'leave', d);
      case 'birthday': return birthday(i, d);
      case 'cpost': return checkpointPost(i, d);
      case 'cstats': return checkpointStats(i);
      case 'giveaway': return giveaway(i);
      case 'leaderboard': return leaderboard(i);
    }
    return null;
  },
};

/** The line above a preview: the note, then what this is. */
const say = (lines, payload = {}) => ({ ...payload, content: [NOTE, ...[].concat(lines || [])].filter(Boolean).join('\n').slice(0, 2000), allowedMentions: { parse: [] } });

const NAME_RE = /^[A-Za-z0-9_-]{2,40}$/;

/** What was typed → { platform, name, handle }. A link says which site it is; a plain name uses the platform picked in the panel. */
function whoIs(text, picked) {
  const parsed = text.includes('.') || text.includes('/') ? require('./platforms/parseUrl').parseStreamerUrl(text) : null;
  if (parsed) return { platform: parsed.platform, name: parsed.username, needsResolve: !!parsed.needsResolve };
  const platform = PLATFORMS.some(p => p[0] === picked) ? picked : 'twitch';
  const name = text.replace(/^@/, '').trim();
  return { platform, name: platform === 'youtube' ? `@${name}` : name, needsResolve: platform === 'youtube' };
}

const plainError = (platform, error) => {
  if (typeof error === 'number') return `${NAMES[platform]} would not answer (${error}). Try again in a minute.`;
  const text = String(error || '');
  if (/not found/i.test(text)) return text.replace(/^./, c => c.toUpperCase()).slice(0, 200) + '.';
  if (/YOUTUBE_API_KEY/.test(text)) return 'The bot has no YouTube key set up here, so it cannot check YouTube channels.';
  if (/429|quota/i.test(text)) return `${NAMES[platform]} asked the bot to slow down. Try again in a few minutes.`;
  return `I could not check that ${NAMES[platform]} channel right now.`;
};

async function streamer(text, picked) {
  if (!text) return sorry('Type a channel name or link first.');
  const who = whoIs(text, picked), { platform } = who;
  if (!who.needsResolve && !NAME_RE.test(who.name)) return sorry(`That does not look like a ${NAMES[platform]} channel name. Use the name or the link.`);

  const { buildLiveEmbed, buildWatchButton } = require('./streamerPoller');
  let channelId = who.name, status;
  if (platform === 'youtube') {
    const yt = require('./platforms/youtube');
    if (who.needsResolve) {
      channelId = await yt.resolveHandle(who.name);
      if (!channelId) return sorry('I could not find that YouTube channel. Check the @name, or paste the channel link.');
    }
    status = await yt.getStreamStatus(channelId);
  } else status = await require(`./platforms/${platform}`).getStreamStatus(who.name);

  if (status?.error) return sorry(plainError(platform, status.error));

  const name = status.displayName || who.name;
  if (status.isLive) {
    return say(`**${name}** is live right now, so this is the alert a server would get.`, {
      embeds: [buildLiveEmbed(platform, { display_name: name, username: who.name }, status)], components: [buildWatchButton(status.url)], showpiece: 'links',
    });
  }

  // not live: show what the site gives for the last stream, so the card can still be seen
  const last = platform === 'twitch' ? await lastTwitchStream(who.name) : platform === 'youtube' ? await lastYoutubeUpload(channelId) : null;
  if (last) {
    return say([`**${name}** is not live right now, and the real alert only posts when they go live.`, `Here is their ${platform === 'youtube' ? 'latest upload' : 'last stream'} instead, so you can see how a card looks.`], {
      embeds: [last.embed], components: [row(linkButton(last.label, last.url))], showpiece: 'links',
    });
  }
  const sample = buildLiveEmbed(platform, { display_name: name, username: who.name }, {
    isLive: true, title: 'Sample stream title', category: 'Sample game', viewers: 1234, thumbnail: null, url: status.url, displayName: name,
  });
  return say([`**${name}** is not live right now, and ${NAMES[platform]} does not give a past stream to show.`, 'This is a **sample** card with made-up details, so you can see the look. Try a channel that is live for the real thing.'], {
    embeds: [sample], components: [buildWatchButton(status.url)], showpiece: 'links',
  });
}

/** The last finished Twitch stream (its saved video), or null. */
async function lastTwitchStream(login) {
  try {
    const { helixRequest } = require('./platforms/twitch');
    const user = (await helixRequest('GET', `users?login=${encodeURIComponent(login.toLowerCase())}`)).data?.data?.[0];
    if (!user) return null;
    const video = (await helixRequest('GET', `videos?user_id=${user.id}&first=1&type=archive`)).data?.data?.[0];
    if (!video) return null;
    const { duration } = require('./duration');
    const length = (() => { const m = /(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/.exec(video.duration || ''); return m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 : 0; })();
    const embed = new EmbedBuilder().setColor(COLOURS.twitch).setAuthor({ name: 'Twitch' }).setTitle(`${user.display_name} was last live`)
      .setURL(video.url).setDescription(clip(video.title || 'No stream title', 300))
      .addFields({ name: 'Length', value: length ? duration(length) : 'Unknown', inline: true }, { name: 'Streamed', value: stamp(Date.parse(video.created_at)), inline: true }, { name: 'Views', value: Number(video.view_count || 0).toLocaleString(), inline: true })
      .setFooter({ text: 'Twitch • Last stream' });
    const thumb = String(video.thumbnail_url || '').replace('%{width}', '1280').replace('%{height}', '720');
    if (/^https:\/\//.test(thumb)) embed.setImage(thumb);
    return { embed, url: video.url, label: 'Watch last stream' };
  } catch (err) { log('WARN', 'Demo: Twitch last stream lookup failed', { tag: 'DEMO', err }); return null; }
}

/** A YouTube channel's newest upload, from its public feed, or null. */
async function lastYoutubeUpload(channelId) {
  try {
    const feeds = require('./feeds/sources');
    const item = (await feeds.fetchItems('youtube', channelId))[0];
    if (!item?.url) return null;
    const embed = new EmbedBuilder().setColor(COLOURS.youtube).setAuthor({ name: 'YouTube' }).setTitle(clip(item.title, 250)).setURL(item.url)
      .setFooter({ text: 'YouTube • Latest upload' });
    if (item.date) embed.addFields({ name: 'Uploaded', value: stamp(Date.parse(item.date) || Number(item.date) || Date.now()), inline: true });
    if (item.image) embed.setImage(item.image);
    return { embed, url: item.url, label: 'Watch video' };
  } catch (err) { log('WARN', 'Demo: YouTube upload lookup failed', { tag: 'DEMO', err }); return null; }
}

/** Names people type for games that are not on Steam's list the usual way. */
const KNOWN_GAMES = {
  minecraft: ['minecraft', 'java'], 'minecraft java': ['minecraft', 'java'], 'minecraft bedrock': ['minecraft', 'bedrock'], bedrock: ['minecraft', 'bedrock'],
  fortnite: ['fortnite', 'patch-notes'],
  'league of legends': ['riot', 'lol'], league: ['riot', 'lol'], lol: ['riot', 'lol'],
  valorant: ['riot', 'valorant'], tft: ['riot', 'tft'], 'teamfight tactics': ['riot', 'tft'],
};

async function game(text) {
  if (!text) return sorry('Type a game name or an RSS link first.');
  const { fetchLatestFor } = require('./updates/sources');
  const { buildUpdateCard } = require('./updates/format');
  let source, value, name = null;
  const known = KNOWN_GAMES[text.toLowerCase().trim()];
  if (/^https?:\/\//i.test(text)) { source = 'rss'; value = text; }
  else if (known) { [source, value] = known; }
  else {
    const found = (await require('./platforms/steam').searchGames(text))[0];
    if (!found) return sorry(`I could not find a Steam game called "${clip(text, 60)}". Try the exact name, or paste an RSS link for the game's news.`);
    source = 'steam'; value = String(found.appid); name = found.name;
  }
  let update;
  try { update = await fetchLatestFor(source, value, name); }
  catch (err) { log('WARN', 'Demo: game update lookup failed', { tag: 'DEMO', err }); return sorry('I could not read that game\'s news right now. Try again in a moment.'); }
  if (!update) return sorry(`${name || 'That game'} has no patch notes I can find right now.`);
  const { rest, ...card } = buildUpdateCard({ ...update, game: name || update.game });
  return say([`The newest update for **${clip(name || update.game || 'that game', 80)}**, the way a server's alert would show it.`, rest.length ? 'A long update is cut here, and the real post gets a "Read the rest" button for the remainder.' : null], { ...card, plainEmbeds: true });
}

async function freeGames() {
  const { epicEmbed } = require('../commands/free-games');
  const { getFreeGames } = require('./platforms/epicGames');
  const { getSteamFree, buildSteamFreeEmbed } = require('./platforms/steamFree');
  const { getGiveaways, buildGiveawayEmbed } = require('./platforms/giveaways');
  const [epic, steam, gog] = await Promise.all([
    getFreeGames().catch(() => ({})), getSteamFree().catch(() => []), getGiveaways('gog').catch(() => []),
  ]);
  const cards = [
    ...(epic.current || []).map(g => epicEmbed(g)),
    ...(steam || []).map(g => buildSteamFreeEmbed(g)),
    ...((gog || []).slice(0, 3)).map(g => buildGiveawayEmbed(g, 'GOG')),
  ].slice(0, 5);
  if (!cards.length) return sorry('Nothing is free on Epic, Steam or GOG right now, or the stores did not answer. Try again later.');
  return cards.map(({ embed, row: r }, n) => (n === 0 ? say('What is free right now, the way a server\'s free game alert shows it.', { embeds: [embed], components: [r], showpiece: 'links' }) : { embeds: [embed], components: [r], showpiece: 'links' }));
}

/** What kind of feed a typed link or name is. */
function feedKind(text) {
  if (/^\/?r\/[A-Za-z0-9_]+\/?$/i.test(text) || /reddit\.com\/r\//i.test(text)) return 'reddit';
  if (/^@/.test(text) || /(^|\/\/|\.)(youtube\.com|youtu\.be)/i.test(text)) return 'youtube';
  return 'rss';
}

async function feed(i, text) {
  if (!text) return sorry('Type a link, a YouTube channel or a subreddit first.');
  const sources = require('./feeds/sources'), feeds = require('./feeds');
  const kind = feedKind(text);
  let found, items;
  try {
    found = await sources.resolve(kind, text);
    items = await sources.fetchItems(found.kind, found.target);
  } catch (err) {
    return sorry(err instanceof sources.FeedError ? err.message : `I could not read that: ${sources.friendly(err)}.`);
  }
  if (!items.length) return sorry(`${found.label} has no posts in it yet, so there is nothing to show.`);
  const post = feeds.build({ kind: found.kind, label: found.label, style: 'card', guild_id: i.guildId, role_id: null }, items[0], { test: true });
  return withNote(`The newest post from **${clip(found.label, 80)}**, the way a feed alert would show it.`, post);
}

async function welcome(i, type = 'welcome', d = {}) {
  const cards = require('./cards'), look = { ...lookOf(d), ...(cards.STYLES[d.style] ? { style: d.style } : {}) };
  const post = await require('./welcome').buildPost(i.guild, type, i.member, { count: i.guild.memberCount, mention: false, look, joinedMs: type === 'leave' ? (i.member.joinedTimestamp || null) : null });
  return withNote(type === 'leave' ? 'A leave post, with you as the member who left.' : 'A welcome post, with you as the new member.', post);
}

async function birthday(i, d = {}) {
  const cards = require('./cards'), look = { ...lookOf(d), ...(cards.STYLES[d.style] ? { style: d.style } : {}) };
  const now = new Date();
  const post = await require('./birthdays').buildPost(i.guild, [{ member: i.member, row: { month: now.getUTCMonth() + 1, day: now.getUTCDate(), year: null } }], { mention: false, look });
  return withNote('A birthday post, with you as the birthday person.', post);
}

/** The Check Point post and its stats page, with made-up numbers. The button on the post is switched off here. */
async function checkpointPost(i, d = {}) {
  const cp = require('./checkpoint'), action = cp.ACTIONS[d.cpact] ? d.cpact : 'softban';
  return [say('The post a Security Check Point channel gets, with a made-up count. The button opens the stats page and is switched off in this preview.'), cp.warningMessage({ ...cp.settings(i.guildId), action, caught: 1234 }, i.guild, { demo: true })];
}
async function checkpointStats(i) {
  const cp = require('./checkpoint');
  return [say('The page the Check Point button opens, with made-up numbers. The servers count is real.'), await cp.statsCard(i.guild, { caught: 1234, lastWeek: 17, last: Date.now() - 3 * 3_600_000, total: 48_213 })];
}

async function giveaway(i) {
  const giveaways = require('./giveaways');
  const g = {
    id: 0, guild_id: i.guildId, channel_id: i.channelId, prize: 'A sample prize', winners: 1, ends_at: Date.now() + 86_400_000, host_id: i.user.id,
    status: 'running', req_role: null, req_voice_min: null, req_age_days: null, winner_ids: '', opts: '{}',
  };
  const e = await giveaways.embed(g, 12);
  const enter = new ButtonBuilder().setCustomId('pnl:demo:noop').setLabel('Enter').setEmoji('🎁').setStyle(ButtonStyle.Primary).setDisabled(true);
  return withNote('A giveaway post with made-up details. The button does nothing here.', { embeds: [e], components: [row(enter)] });
}

async function leaderboard(i) {
  const lb = require('./leaderboard');
  const lines = lb.rankLines([
    { name: 'Alex', ms: 41 * 3_600_000 + 20 * 60_000 }, { name: 'Sam', ms: 33 * 3_600_000 + 5 * 60_000 }, { name: 'Jordan', ms: 27 * 3_600_000 + 40 * 60_000 },
    { name: 'Riley', ms: 19 * 3_600_000 }, { name: 'Casey', ms: 11 * 3_600_000 + 15 * 60_000 },
  ]);
  const e = new EmbedBuilder().setColor(BLUE).setTitle('🏆 Weekly voice leaderboard').setDescription(lines).setFooter({ text: 'Weekly · the AFK channel is not counted' });
  return withNote('A voice leaderboard with made-up names and times.', { embeds: [e], showpiece: true });
}

/** A post with the note and a one-line description put above it. Keeps whatever text the post already has under them. */
function withNote(line, post) {
  const own = post.content ? `\n${post.content}` : '';
  return { ...post, content: `${NOTE}\n${line}${own}`.slice(0, 2000), allowedMentions: { parse: [] } };
}

module.exports = demo;
