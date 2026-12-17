const {
  EmbedBuilder, AttachmentBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MessageFlags,
} = require('discord.js');
const { getVoiceConnection, VoiceConnectionStatus } = require('@discordjs/voice');
const { log }                              = require('./logger');
const store                                = require('./connectionStore');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { getUserStats, formatMs }  = require('./database');
const { duration } = require('./duration');

const PRESENCE_INTERVAL  = 60 * 1000;
const PAUSE_MS = 60;                                    // between two servers' panels
// A panel update is written to the console once per server every 30 minutes when the bot's own work (the numbers and drawing the card)
// takes 1.5 s or more. Getting the message and sending it are waits on Discord that do not hold the bot up, so they only count when extreme.
const SLOW_WORK_MS = 1500, SLOW_WAIT_MS = 10_000;
const slowLogged = new Map();

/** Is this panel update slow enough to mention? t = { fetchMs, buildMs, drawMs, sendMs } */
function isSlow(t) {
  return Math.max(t.buildMs, t.drawMs) >= SLOW_WORK_MS || Math.max(t.fetchMs, t.sendMs) >= SLOW_WAIT_MS;
}
function noteSlow(guild, t, now = Date.now()) {
  if (!isSlow(t) || now - (slowLogged.get(guild.id) || 0) < 30 * 60_000) return false;
  slowLogged.set(guild.id, now);
  if (slowLogged.size > 200) slowLogged.delete(slowLogged.keys().next().value);
  log('WARN', 'A voice panel update was slow', { tag: 'PANEL', guild: guild.name, getting: `${t.fetchMs} ms`, numbers: `${t.buildMs} ms`, drawing: `${t.drawMs} ms`, sending: `${t.sendMs} ms` });
  return true;
}

const HEALTHY = [
  VoiceConnectionStatus.Ready,
  VoiceConnectionStatus.Signalling,
  VoiceConnectionStatus.Connecting,
];

function isConnected(guildId) {
  const conn = getVoiceConnection(guildId);
  return conn && HEALTHY.includes(conn.state.status);
}


/** Format ms with seconds — for live session durations. */
const formatLive = (ms) => duration(ms, { seconds: true });

// The rotating status is owned by presence.js (managed by the bot owner in /owner).

function startStatusUpdater(client) {
  require('./presence').start(client);
  runPanelPass(client).catch(() => {});
  require('./jobs').every('livePanel', PRESENCE_INTERVAL, () => runPanelPass(client));
  log('INFO', 'Panel updater started (60s)');
}

// Every panel update goes through here: one server at a time, with a short pause after each panel that was drawn, so the bot
// can answer a click in between. Doing them all at once was the job running when the bot froze for 1 to 2 seconds every minute.
// While a pass is running, the minute timer just waits for it; a change somebody made (force) gets one more pass straight after.
let running = null, again = false;
function runPanelPass(client, force = false) {
  if (running) { if (force) again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        for (const guild of [...client.guilds.cache.values()]) {
          const done = await updateGuildPanel(client, guild);
          const extras = await require('./voiceExtras').sync(client, guild);   // the panels for other calls, under this one (never throws)
          if (done || extras) await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
        }
      } while (again);
    } finally { running = null; }
  })();
  return running;
}

/**
 * The live panel. The title is the channel the bot is in, under a small "Bot is in" label.
 * @param {string} guildId
 * @param {import('discord.js').Guild|null} guild — pass to show the live member count
 */
async function buildPanelEmbed(guildId, guild = null) {
  const entry     = store.getEntry(guildId);
  const connected = isConnected(guildId);
  const isGhost   = entry && !getVoiceConnection(guildId);
  const mem       = require('./system').getMemoryInfo();
  const memText   = mem.limitMb ? `${Math.round(mem.usedMb)} MB of ${Math.round(mem.limitMb)} MB` : `${Math.round(mem.usedMb)} MB`;
  const stats     = require('./panelStats');

  const GREEN = 0x57F287, AMBER = 0xFEE75C, RED = 0xED4245;
  let accent, online, channel = null, status, rows = [], more = 0, listTitle = null, inCall = '—', folded = false;
  const today = guild ? await stats.todayStats(guild) : { ms: 0, peak: 0, calls: 0 };

  if ((connected || isGhost) && entry) {
    channel = `🔊 ${entry.channelName}`;
    inCall = duration(Date.now() - new Date(entry.joinedAt).getTime());
  }
  if (connected && entry) {
    accent = GREEN; online = { text: 'BOT ONLINE', colour: GREEN };
    const people = guild ? await stats.inCall(guild, entry.channelId) : [];
    folded = !!guild && await require('./voiceExtras').foldsMain(guild);   // the other-calls panels list this call, so this panel keeps just the numbers
    status = { colour: GREEN, text: people.length
      ? `${people.length} in this call · running ${inCall}`
      : `Nobody else here yet · running ${inCall}` };
    if (!folded) rows = people.slice(0, 4).map(p => ({ avatar: p.member.displayAvatarURL({ extension: 'png', size: 64 }), name: p.member.displayName, text: duration(p.ms) }));
    more = folded ? 0 : Math.max(0, people.length - rows.length);
  } else if (isGhost) {
    accent = AMBER; online = { text: 'BOT IDLE', colour: AMBER };
    status = { colour: AMBER, text: 'Reconnecting to the call' };
  } else {
    accent = RED; online = { text: 'NOT IN A CALL', colour: RED };
    status = { colour: 0x949BA4, text: 'The bot is not in a voice channel' };
  }
  if (!rows.length && guild && !folded) {   // nobody to show: the week's top people instead
    const top = await topThisWeek(guild);
    if (top.length) { listTitle = 'TOP THIS WEEK'; rows = top.map(t => ({ avatar: t.member.displayAvatarURL({ extension: 'png', size: 64 }), name: t.member.displayName, text: t.text })); more = 0; }
  }

  const brief = (ms) => duration(ms).replace(/ minutes?/, ' min');   // "11 hours 20 min": keeps the figures on one line
  const figures = [
    { name: 'Server voice today', value: brief(today.ms) },
    { name: 'Most at once today', value: `${today.peak} ${today.peak === 1 ? 'person' : 'people'}` },
    { name: 'Calls today', value: String(today.calls) },
    { name: 'Bot in call for', value: inCall === '—' ? inCall : brief(Date.now() - new Date(entry.joinedAt).getTime()) },
    { name: 'Bot memory', value: memText },
    { name: 'Bot uptime', value: brief(process.uptime() * 1000) },
  ];
  const title = guild?.name || 'Voice panel';

  // the classic embed (also the fallback when a card cannot be drawn)
  const embed = new EmbedBuilder()
    .setColor(accent)
    .setAuthor({ name: `${connected ? '🟢' : isGhost ? '🟡' : '🔴'} ${online.text[0] + online.text.slice(1).toLowerCase()}` })
    .setTitle(title)
    .setDescription([channel ? `Bot is in **${channel}**` : status.text, connected && entry && !folded ? status.text : null,
      rows.length ? `\n${listTitle ? '**Top this week**\n' : ''}${rows.map(r => `**${r.name}** · ${r.text}`).join('\n')}${more ? `\n+ ${more} more` : ''}` : null].filter(Boolean).join('\n'))
    .addFields(figures.map(f => ({ name: f.name, value: f.value, inline: true })))
    .setFooter({ text: 'Updates every minute' })
    .setTimestamp();

  // what the card draws: hidden from the embed itself, so the classic look never sends it to Discord
  Object.defineProperty(embed.data, 'panel', { enumerable: false, value: {
    accent, online, title, subtitle: guild?.description || null, channel, channelLabel: connected || isGhost ? 'Bot is in' : null,
    status, listTitle, rows, more, stats: figures, footer: 'Updates every minute', folded,
  } });
  return embed;
}

/** The three people with the most voice time in the last 7 days. */
async function topThisWeek(guild) {
  return (await require('./leaderboard').totals(guild, 'week', 8))
    .map(r => ({ member: guild.members.cache.get(r.user_id), ms: Number(r.ms) })).filter(r => r.member && !r.member.user.bot).slice(0, 3)
    .map(r => ({ member: r.member, text: duration(r.ms) }));
}

const dayText = (ms) => `<t:${Math.floor(ms / 1000)}:D>`;

/** A member's card: voice numbers, how long they have been around, and where they are now. `kicker` is the small label above the name. */
async function buildMemberEmbed(member, guild, kicker = 'Member') {
  const user  = member.user;
  const stats = await getUserStats(user.id, guild.id);

  const embed = new EmbedBuilder()
    .setColor(member.displayColor || 0x5865F2)
    .setAuthor({ name: kicker })
    .setTitle(member.displayName)
    .setThumbnail(user.displayAvatarURL({ extension: 'png', size: 256 }));

  const fields = [];
  if (stats.session_count > 0) {
    const live = member.voice?.channel;
    const dayShort = (n) => new Date(n * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const dayNice = (iso) => dayShort(Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000));
    fields.push(
      { name: 'Time in voice', value: formatMs(stats.total_ms), inline: true },
      { name: 'Sessions', value: String(stats.session_count), inline: true },
      { name: 'Streak', value: `${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}`, inline: true },
      { name: 'Longest streak', value: stats.longest_streak ? `${stats.longest_streak} ${stats.longest_streak === 1 ? 'day' : 'days'}${stats.longest_streak > 1 ? `\n${dayShort(stats.longest_streak_from)} to ${dayShort(stats.longest_streak_to)}` : ''}` : '—', inline: true },
      { name: 'Longest session', value: formatMs(stats.longest_session_ms), inline: true },
    );
    // someone in voice right now sees that in the "In voice now" line below, so this field only shows for those who are not
    if (!live) fields.push({ name: 'Last in voice', value: stats.last_seen ? `<t:${Math.floor(stats.last_seen / 1000)}:R>` : '—', inline: true });
    if (stats.top_channel) fields.push({ name: 'Top channel', value: stats.top_channel, inline: true });
    if (stats.busiest_day) fields.push({ name: 'Busiest day', value: `${dayNice(stats.busiest_day)}\n${formatMs(stats.busiest_day_ms)}`, inline: true });
    if (stats.stream_ms > 0) fields.push({ name: 'Time streaming', value: `${formatMs(stats.stream_ms)}${stats.total_ms > 0 ? ` · ${Math.min(100, Math.round(stats.stream_ms / stats.total_ms * 100))}%` : ''}\n${stats.stream_count} ${stats.stream_count === 1 ? 'stream' : 'streams'}`, inline: true });
    if (stats.stream_shared_ms > 0) fields.push({ name: 'Screen share time', value: formatMs(stats.stream_shared_ms), inline: true });
  } else {
    embed.setDescription('No voice time recorded yet.');
  }
  fields.push(
    { name: 'Joined server', value: member.joinedAt ? dayText(member.joinedTimestamp) : '—', inline: true },
    { name: 'Account made', value: dayText(user.createdTimestamp), inline: true },
  );
  const vc = member.voice?.channel;
  if (vc) {
    const since = (await require('./database').getOpenSession(user.id, guild.id).catch(() => null))?.joined_at;   // the open voice session: always the current visit
    const flags = [member.voice.selfMute && 'muted', member.voice.selfDeaf && 'deafened', member.voice.streaming && 'live'].filter(Boolean);
    fields.push({ name: 'In voice now', value: `<#${vc.id}>${since ? ` · ${formatLive(Date.now() - since)}` : ''}${flags.length ? ` · ${flags.join(', ')}` : ''}`, inline: false });
  }
  const roles = member.roles.cache.filter(r => r.id !== guild.id).sort((a, b) => b.position - a.position);
  if (roles.size) fields.push({ name: `Roles (${roles.size})`, value: `${roles.first(4).map(r => `<@&${r.id}>`).join(' ')}${roles.size > 4 ? ` +${roles.size - 4} more` : ''}`, inline: false });
  return embed.addFields(fields);
}

/**
 * A member's card with what the voice history says about their habits: the hours they are usually in voice, a chart of them, when they
 * chat most (only in servers that count messages) and time spent muted or deafened (recorded for everyone, from the first time the bot saw the server). `viewerId` is who is looking: members always see their own, and a member who hid their activity shows nothing to anyone else.
 * The result is the card and, when there is any voice time, a second card holding the chart.
 */
async function buildMemberView(member, guild, kicker = 'Member', viewerId = null) {
  const embed = await buildMemberEmbed(member, guild, kicker), view = { embeds: [embed], files: [] };
  try {
    const vs = require('./voiceStates'), tz = require('./timezone');
    const put = (fields) => { const at = embed.data.fields?.findIndex(f => f.name === 'Joined server') ?? -1; embed.spliceFields(at < 0 ? (embed.data.fields?.length || 0) : at, 0, ...fields); };
    if (viewerId !== member.id && await vs.isHidden(member.id)) { put([{ name: 'Activity', value: 'Hidden by this member', inline: true }]); return view; }

    const zone = tz.zoneOf(guild.id), clock = tz.clockOf(guild.id), fields = [];
    const span = (start, len) => `${tz.hourLabel(start, clock)} to ${tz.hourLabel((start + len) % 24, clock)}`;
    const profile = await vs.hourlyProfile(guild, member.id, Date.now(), zone);
    if (vs.enough(profile)) {
      fields.push({ name: 'Usually in voice', value: span(vs.window(profile.hours, 3), 3), inline: true },
        { name: 'Quietest hours', value: span(vs.window(profile.hours, 6, false), 6), inline: true });
      const chart = await require('./ui/charts').hoursChart(profile.hours, tz.labelOf(zone));
      view.embeds.push(new EmbedBuilder().setColor(embed.data.color || 0x5865F2).setImage('attachment://active-hours.png'));
      view.files.push(new AttachmentBuilder(chart, { name: 'active-hours.png' }));
    }
    const chat = await vs.chatHours(guild, member.id, Date.now(), zone);
    if (chat) fields.push({ name: 'Most active chatting', value: span(vs.window(chat.hours, 3), 3), inline: true });
    const t = await vs.totals(guild.id, member.id), show = (ms) => (ms > 0 ? `${formatMs(ms)}${t.voiceMs > 0 ? ` · ${Math.min(100, Math.round(ms / t.voiceMs * 100))}%` : ''}` : 'None');
    if (profile.total > 0 || t.stretches > 0) {
      fields.push({ name: 'Time muted', value: show(t.muted), inline: true }, { name: 'Time deafened', value: show(t.deafened), inline: true });
      const from = vs.since(guild.id);
      embed.setFooter({ text: `Muted and deafened time counted since ${new Date(from).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}` });
    }
    if (fields.length) put(fields);
  } catch (err) { log('WARN', 'Could not add voice habits to a member card', { err }); }
  return view;
}

/** The extras a server can put on the panel. Join, Move and Leave are always buttons. Each extra is a button, an entry in the More menu, or left off. */
const OPTIONAL_BUTTONS = [
  { key: 'leaderboard', label: 'Leaderboard',        id: 'bot_leaderboard', desc: 'Who spends the most time in voice' },
  { key: 'card',        label: 'My card',            id: 'bot_myinfo',      desc: 'Your own voice card' },
  { key: 'lookup',      label: 'User lookup',        id: 'bot_lookup',      desc: 'See another member\'s card' },
  { key: 'busy',        label: 'Busy times',         id: 'bot_busy',        desc: 'How busy voice is now and usually' },
  { key: 'recap',       label: 'Weekly recap',       id: 'bot_recap',       desc: 'The last 7 days in voice' },
  { key: 'mywrapped',   label: 'My Wrapped',         id: 'bot_mywrapped',   desc: 'Your year in this server', menuLabel: 'My Server Time Wrapped' },
  { key: 'swrapped',    label: 'Server Wrapped',     id: 'bot_swrapped',    desc: 'The server\'s year in voice and chat' },
];

/** The layout a server gets until it chooses: two extras as buttons, the rest in the More menu (the order this menu always had). */
const STANDARD_LAYOUT = { buttons: ['leaderboard', 'card'], menu: ['busy', 'recap', 'swrapped', 'mywrapped', 'lookup'] };

/**
 * Which extras are buttons and which are in the More menu, from a server's settings.
 *   panelButtons  the extras shown as buttons (a list once the server has chosen, nothing before)
 *   panelMenu     the extras in the More menu. A server that chose buttons before the menu could be chosen has no list: it keeps no menu.
 * An extra is never in both: the button wins.
 */
function panelLayout(c = {}) {
  if (!Array.isArray(c.panelButtons)) return { custom: false, buttons: [...STANDARD_LAYOUT.buttons], menu: [...STANDARD_LAYOUT.menu] };
  const known = OPTIONAL_BUTTONS.map(o => o.key);
  const buttons = known.filter(k => c.panelButtons.includes(k));
  const menu = Array.isArray(c.panelMenu) ? known.filter(k => c.panelMenu.includes(k) && !buttons.includes(k)) : [];
  return { custom: true, buttons, menu };
}

/**
 * The panel's buttons: Join, Move and Leave, the extras the server picked as buttons (five to a row), and under them a
 * "More: …" menu for the others. The menu's wording names what is inside it, so people can see there is something there.
 */
function buildPanelButtons(guildId = null) {
  const inCall = guildId ? isConnected(guildId) : true;   // Move and Leave are greyed out when there is nothing to move or leave
  const b = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
  const layout = panelLayout(guildId ? getGuildConfig(guildId) : {});
  const of = (k) => OPTIONAL_BUTTONS.find(o => o.key === k);
  const all = [b('bot_join', 'Join', ButtonStyle.Success), b('bot_move', 'Move', ButtonStyle.Primary, !inCall), b('bot_leave', 'Leave', ButtonStyle.Danger, !inCall),
    ...layout.buttons.map(k => b(of(k).id, of(k).label))];
  const rows = [];
  for (let n = 0; n < all.length; n += 5) rows.push(new ActionRowBuilder().addComponents(all.slice(n, n + 5)));
  if (layout.menu.length) {
    const names = layout.menu.map(k => of(k).menuLabel || of(k).label);
    const hint = `More: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`;
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('bot_more').setPlaceholder(hint.slice(0, 150))
      .addOptions(layout.menu.map(k => ({ label: (of(k).menuLabel || of(k).label).slice(0, 100), value: k, description: of(k).desc.slice(0, 100) })))));
  }
  return rows;
}

/** The same panel as a container (Discord's Components V2): text, dividers and the buttons inside one box. */
function containerMessage(p, rows) {
  const text = (t) => new TextDisplayBuilder().setContent(String(t).slice(0, 3800));
  const line = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small);
  const c = new ContainerBuilder().setAccentColor(p.accent);
  c.addTextDisplayComponents(text(`-# ${p.online.text[0]}${p.online.text.slice(1).toLowerCase()}\n## ${p.title}`));
  c.addTextDisplayComponents(text([p.channel ? `${p.channelLabel || 'Bot is in'} **${p.channel}**` : null, p.folded ? null : p.status.text].filter(Boolean).join('\n')));
  if (p.rows.length) {
    c.addSeparatorComponents(line());
    c.addTextDisplayComponents(text(`${p.listTitle ? '**Top this week**\n' : ''}${p.rows.map(r => `**${r.name}** · ${r.text}`).join('\n')}${p.more ? `\n+ ${p.more} more` : ''}`));
  }
  c.addSeparatorComponents(line());
  c.addTextDisplayComponents(text(p.stats.map(f => `**${f.name}:** ${f.value}`).join('\n')));
  c.addSeparatorComponents(line());
  for (const r of rows) c.addActionRowComponents(r);
  c.addTextDisplayComponents(text(`-# ${p.footer} · updated <t:${Math.floor(Date.now() / 1000)}:R>`));
  return { components: [c], flags: MessageFlags.IsComponentsV2 };
}

/**
 * The whole panel message for a server, in the look it chose (/setup > Voice panel > Buttons and look):
 *   auto       follows the server's Display choice: a drawn card, or a classic embed
 *   embed      always a classic embed
 *   container  a container
 */
async function buildPanelMessage(guild) {
  const embed = await buildPanelEmbed(guild.id, guild), rows = buildPanelButtons(guild.id), look = getGuildConfig(guild.id).panelLook;
  if (look === 'container' && embed.data.panel) return containerMessage(embed.data.panel, rows);
  // `liveStamp`: as a card the panel carries an "Updated … ago" line that Discord keeps counting
  return look === 'embed' ? { embeds: [embed], components: rows, plainEmbeds: true } : { embeds: [embed], components: rows, liveStamp: true };
}

/** Bring one server's panel up to date (edit it, or post it again when it is due or its look changed). */
async function updateGuildPanel(client, guild) {
  const config = getGuildConfig(guild.id);

  // SAFETY FIX: Prevents your bot from crashing if a server hasn't built a status panel yet
  if (!config || !config.panelChannelId || !config.panelMessageId) return;

  try {
    const t0 = Date.now();
    const channel = await client.channels.fetch(config.panelChannelId);
    if (!channel || !channel.isTextBased()) return;

    const message = await channel.messages.fetch(config.panelMessageId);
    if (!message) return;
    const t1 = Date.now();

    const payload = await buildPanelMessage(guild);
    const drawn = require('./ui/panelCard').lastRender().n, t2 = Date.now();
    // what the update cost, split into getting the message, working out the numbers, drawing the card and sending it
    const finish = () => {
      const t3 = Date.now(), card = require('./ui/panelCard').lastRender(), draw = card.n > drawn ? card.ms : 0;
      const t = { fetchMs: t1 - t0, buildMs: t2 - t1, drawMs: draw, sendMs: Math.max(0, t3 - t2 - draw) };
      noteSlow(guild, t);
      return t;
    };
    const repostMs = (Number(config.panelRepostMinutes) || 0) * 60000;
    // a message cannot change between a container and a classic message, so a panel that is in the other look is posted again
    const layoutChanged = !!message.flags?.has?.(MessageFlags.IsComponentsV2) !== !!payload.flags;
    if (layoutChanged || (repostMs && Date.now() - message.createdTimestamp >= repostMs)) {
      // staff chose to delete and post again: the new message's sent time is the freshness stamp
      const fresh = await channel.send(payload);
      setGuildConfig(guild.id, { panelMessageId: fresh.id });
      if (config.panelPin && !repostMs) await fresh.pin().catch(() => {});
      await message.delete().catch(() => {});
      require('./botLog').note(guild, 'autoPanel', { channelId: channel.id, title: 'Voice status panel posted again', fields: [{ name: 'Channel', value: `<#${channel.id}>` }] });
      return finish();
    }
    await message.edit(payload);
    require('./botLog').note(guild, 'autoPanel', { channelId: channel.id, title: 'Voice status panel updated', fields: [{ name: 'Channel', value: `<#${channel.id}>` }] });
    return finish();
  } catch (err) {
    // The channel (10003) or the message (10008) was deleted in Discord. Forget it, so the bot stops trying every minute; /setup > Voice panel shows "Not posted" and can post it again.
    if (err?.code === 10003 || err?.code === 10008) {
      setGuildConfig(guild.id, err.code === 10003 ? { panelChannelId: null, panelMessageId: null } : { panelMessageId: null });
      log('INFO', `The voice panel's ${err.code === 10003 ? 'channel' : 'message'} was deleted, so it is no longer updated`, { guild: guild.name, tag: 'PANEL' });
      return;
    }
    log('WARN', 'Could not update panel', { guild: guild.name, err });
  }
}

async function updatePanel(client) {
  runPanelPass(client, true).catch(() => {});   // runs in the background, like before; the callers do not wait for every server
}


module.exports = {
  startStatusUpdater,
  isSlow,
  noteSlow,
  updatePanel,
  updateGuildPanel,
  buildPanelEmbed,
  isConnected,
  buildPanelButtons,
  buildPanelMessage,
  OPTIONAL_BUTTONS,
  panelLayout,
  STANDARD_LAYOUT,
  buildMemberEmbed,
  buildMemberView,
};
