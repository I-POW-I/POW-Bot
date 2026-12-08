/**
 * Security Check Point.
 *
 * A channel that exists only to catch spam bots and hacked accounts. They post the same message in every channel
 * they can see, so one of those posts lands here. Real members have no reason to type in it, so whoever does is
 * dealt with automatically and the action is logged.
 *
 * Staff pick the channel (or let the bot create it), what happens to anyone who posts there, and where it is logged.
 * Members with a staff permission, and any roles the server chooses, are never actioned.
 *
 * Settings live in the server's config under `checkpoint` (see settings()).
 */

const discord = require('discord.js');
const { EmbedBuilder, ChannelType, PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = discord;
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');
const { duration } = require('./duration');
const { selectOne } = require('./database');

const HOUR = 3_600_000;

const ACTIONS = {
  softban: { label: 'Softban', short: 'softbanned', desc: 'Remove them and delete their recent messages. They can rejoin.', needs: 'BanMembers' },
  kick:    { label: 'Kick',    short: 'kicked',     desc: 'Remove them. Their other messages stay.',                          needs: 'KickMembers' },
  ban:     { label: 'Ban',     short: 'banned',     desc: 'Remove them for good and delete their recent messages.',            needs: 'BanMembers' },
  timeout: { label: 'Timeout', short: 'timed out',  desc: 'Mute them for a while. Staff decide what happens next.',            needs: 'ModerateMembers' },
};

const TIMEOUTS = { '1h': HOUR, '1d': 24 * HOUR, '1w': 7 * 24 * HOUR };
const DELETE_WINDOWS = { '1h': HOUR, '1d': 24 * HOUR, '7d': 7 * 24 * HOUR };
const NEEDS_LABEL = { BanMembers: 'Ban Members', KickMembers: 'Kick Members', ModerateMembers: 'Timeout Members' };

const DEFAULTS = {
  enabled: false, channelId: null, messageId: null, logChannelId: null,
  action: 'softban', timeout: '1d', deleteWindow: '1d', dm: true, exemptRoleIds: [], caught: 0,
};

function settings(guildId) {
  const s = { ...DEFAULTS, ...(getGuildConfig(guildId).checkpoint || {}) };
  if (!ACTIONS[s.action]) s.action = DEFAULTS.action;
  if (!TIMEOUTS[s.timeout]) s.timeout = DEFAULTS.timeout;
  if (!DELETE_WINDOWS[s.deleteWindow]) s.deleteWindow = DEFAULTS.deleteWindow;
  s.exemptRoleIds = Array.isArray(s.exemptRoleIds) ? s.exemptRoleIds : [];
  return s;
}

function save(guildId, s) { setGuildConfig(guildId, { checkpoint: { ...DEFAULTS, ...s } }); }

/** What the server has chosen, in words: "softbanned", "timed out for 1 day". */
function actionText(s) {
  return s.action === 'timeout' ? `timed out for ${duration(TIMEOUTS[s.timeout])}` : ACTIONS[s.action].short;
}

// ── Who is never actioned ─────────────────────────────────────────────────────

function isExempt(member, s) {
  if (!member) return false;
  if (member.id === member.guild.ownerId) return true;
  if (require('./staff').isStaff(member)) return true;
  return s.exemptRoleIds.some(id => member.roles.cache.has(id));
}

// ── The warning message in the channel ────────────────────────────────────────

const STATS_ID = 'checkpoint:stats';
const canContainer = () => typeof discord.ContainerBuilder === 'function' && typeof discord.SectionBuilder === 'function' && typeof discord.ThumbnailBuilder === 'function';

// The button on the post says what the trap does, with the running count: "Softbans: 129".
const NOUN = { softban: 'Softbans', kick: 'Kicks', ban: 'Bans', timeout: 'Timeouts' };
const num = (v) => Number(v || 0).toLocaleString('en-GB');
const logoOf = (guild) => guild?.client?.user?.displayAvatarURL?.({ extension: 'png', size: 256 });

/**
 * The warning, as a container: the title and text with the bot's picture beside them, and under them a button with the count.
 * The picture and the button are fixed (and the stats are always on); the title and text are the server's own
 * (/setup > Security Check Point > Edit the warning message). The colour bar only shows when the server picked a colour.
 * A server whose Discord cannot show containers gets the classic embed.
 */
function warningMessage(s, guild) {
  const messages = require('./messages'), t = messages.render('checkpoint.warning', guild?.id, { server: guild?.name || '', action: actionText(s) });
  if (!canContainer()) return { embeds: [new EmbedBuilder().setColor(t.colour).setTitle(t.title).setDescription(t.description)] };
  const logo = logoOf(guild);
  const text = new discord.TextDisplayBuilder().setContent(`## ${t.title}\n${t.description}`.slice(0, 3500));
  const box = new discord.ContainerBuilder();
  if (t.colour !== messages.get('checkpoint.warning').colour) box.setAccentColor(t.colour);
  if (logo) box.addSectionComponents(new discord.SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new discord.ThumbnailBuilder().setURL(logo)));
  else box.addTextDisplayComponents(text);
  box.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(STATS_ID).setEmoji('🪤').setLabel(`${NOUN[s.action] || 'Caught'}: ${num(s.caught)}`).setStyle(ButtonStyle.Secondary)));
  return { components: [box], flags: MessageFlags.IsComponentsV2 };
}

/** Post the warning, or refresh the one that is already there (a message in the old look is posted again, as Discord cannot change a message into a container). */
async function postWarning(guild, channel, s) {
  const msg = warningMessage(s, guild), wantsContainer = !!msg.flags;
  if (s.messageId) {
    const old = await channel.messages.fetch(s.messageId).catch(() => null);
    if (old) {
      if (!!old.flags?.has?.(MessageFlags.IsComponentsV2) === wantsContainer) { await old.edit(msg); return old.id; }
      await old.delete().catch(() => {});
    }
  }
  const sent = await channel.send(msg);
  await sent.pin().catch(() => {});
  return sent.id;
}

// A raid can catch many in a minute, so the count on the button is refreshed at most once every 20 seconds.
const refreshTimers = new Map();
function scheduleRefresh(guild) {
  if (refreshTimers.has(guild.id)) return;
  const timer = setTimeout(async () => {
    refreshTimers.delete(guild.id);
    try {
      const s = settings(guild.id), channel = s.channelId && guild.channels.cache.get(s.channelId);
      if (channel?.isTextBased() && s.messageId) await postWarning(guild, channel, s).then(id => { if (id !== s.messageId) save(guild.id, { ...settings(guild.id), messageId: id }); });
    } catch (err) { log('WARN', 'Security Check Point: could not update the count', { guild: guild.name, err }); }
  }, 20_000);
  timer.unref?.();
  refreshTimers.set(guild.id, timer);
}

// One line under the stats, picked at random each time. Two short lines, the way the stats page of other trap bots ends.
const JOKES = [
  'I keep waiting for the cells to fill up.\nThere is, sadly, always room for one more.',
  'Nobody ever reads the sign.\nThat is the whole business model.',
  'Not one bot has ever read the pinned message.\nWe checked.',
  'If this number ever stops going up, spam has been solved.\nDon\'t hold your breath.',
  'Every single one of them was sure they were the first to find this channel.',
  'The cells have no windows and no Wi-Fi.\nThe bots still never learn.',
];

/** How many the trap has caught across every server, ever. It starts from the cases already on record, then counts up from there. */
async function lifetimeTotal() {
  const gc = require('./globalConfig');
  if (Number.isFinite(gc.get().checkpointCaught)) return gc.get().checkpointCaught;
  const n = Number((await selectOne('SELECT COUNT(*) AS n FROM mod_cases WHERE reason LIKE ?', ['Security Check Point:%']).catch(() => null))?.n || 0);
  gc.update(g => { if (!Number.isFinite(g.checkpointCaught)) g.checkpointCaught = n; });
  return gc.get().checkpointCaught;
}

/** One more caught, in the count for every server. */
function countGlobal() {
  try { require('./globalConfig').update(g => { if (Number.isFinite(g.checkpointCaught)) g.checkpointCaught += 1; }); } catch { /* the count is only for show */ }
}

const INTRO = [
  '## What is a Security Check Point?',
  'A **Security Check Point** is a channel used to catch unwanted activity.',
  'POW-Bot watches a channel that is visible to members but not meant for normal use. Spam bots and hacked accounts often post in every channel they can see, so one of those posts lands there.',
  'When someone posts in it, POW-Bot can automatically remove them by softbanning, kicking, banning or timing them out.',
].join('\n\n');

/** The private page behind the count button: what a Check Point is, this server's numbers and the numbers for every server POW-Bot is in. */
async function statsCard(guild) {
  const s = settings(guild.id), week = Date.now() - 7 * 86_400_000;
  const like = 'Security Check Point:%';
  const lastWeek = Number((await selectOne('SELECT COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND reason LIKE ? AND created_at >= ?', [guild.id, like, week]).catch(() => null))?.n || 0);
  const last = Number((await selectOne('SELECT MAX(created_at) AS at FROM mod_cases WHERE guild_id = ? AND reason LIKE ?', [guild.id, like]).catch(() => null))?.at || 0);
  const total = Math.max(await lifetimeTotal(), Number(s.caught || 0)), servers = guild.client?.guilds?.cache?.size || 1;
  const joke = JOKES[Math.floor(Math.random() * JOKES.length)].split('\n').map(l => `-# ${l}`).join('\n');

  if (!canContainer()) {
    const embed = new EmbedBuilder().setColor(0x5865F2).setAuthor({ name: guild.name }).setTitle('Security Check Point Statistics')
      .setDescription(`${INTRO.split('\n\n').slice(1, 2).join('')}\n\n**Server Stats:**\nTotal sent to the cells in this server: ${num(s.caught)}\nCaught in the last 7 days: ${num(lastWeek)}\n\n**Global Stats:**\nTotal servers: ${num(servers)}\nTotal sent to the cells: ${num(total)}\n\n${joke}`);
    return { embeds: [embed], components: require('./links').linkRows({ invite: true }) };
  }

  const code = (v) => `\`${num(v)}\``;
  const channel = s.channelId && guild.channels.cache.get(s.channelId);
  const intro = new discord.ContainerBuilder().addTextDisplayComponents(new discord.TextDisplayBuilder().setContent(INTRO));
  for (const r of require('./links').linkRows({ invite: true })) intro.addActionRowComponents(r);

  const stats = new discord.ContainerBuilder();
  const lines = ['## Security Check Point Statistics', '**Server Stats:**', `Total sent to the cells in this server: ${code(s.caught)}`,
    ...(channel ? [`- <#${channel.id}> ${code(s.caught)}`] : []), `Caught in the last 7 days: ${code(lastWeek)}`,
    ...(last ? [`Last caught: <t:${Math.floor(last / 1000)}:R>`] : []), '', '**Global Stats:**', `Total servers: ${code(servers)}`, `Total sent to the cells: ${code(total)}`];
  const body = new discord.TextDisplayBuilder().setContent(lines.join('\n'));
  const logo = logoOf(guild);
  if (logo) stats.addSectionComponents(new discord.SectionBuilder().addTextDisplayComponents(body).setThumbnailAccessory(new discord.ThumbnailBuilder().setURL(logo)));
  else stats.addTextDisplayComponents(body);
  const support = /^https:\/\/\S+$/i.test(String(process.env.SUPPORT_URL || '').trim()) ? process.env.SUPPORT_URL.trim() : null;
  const small = new discord.TextDisplayBuilder().setContent(joke);
  if (support) stats.addSectionComponents(new discord.SectionBuilder().addTextDisplayComponents(small).setButtonAccessory(new ButtonBuilder().setLabel('Support server').setStyle(ButtonStyle.Link).setURL(support)));
  else stats.addTextDisplayComponents(small);
  return { components: [intro, stats], flags: MessageFlags.IsComponentsV2 };
}

/** The count button. Returns true when the interaction was this one. */
async function handleComponent(interaction) {
  if (!interaction.isButton() || interaction.customId !== STATS_ID || !interaction.guild) return false;
  const card = await statsCard(interaction.guild);
  await interaction.reply({ ...card, flags: card.flags ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.Ephemeral });
  return true;
}

/** Who can do what in the trap channel: everyone can read and post (that is the trap), nobody can add reactions, files or threads. */
function trapOverwrites(guild) {
  const me = guild.members.me;
  return [
    { id: guild.roles.everyone.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory], deny: [P.AddReactions, P.CreatePublicThreads, P.CreatePrivateThreads, P.AttachFiles] },
    { id: me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ManageMessages, P.ReadMessageHistory, P.ManageChannels] },
  ];
}
const TRAP_TOPIC = 'Do not post here. Anything sent in this channel gets you removed from the server.';

/** Create the trap channel, visible to everyone and placed at the top, then post the warning in it. */
async function createChannel(guild, by) {
  return guild.channels.create({
    name: 'do-not-post', type: ChannelType.GuildText, position: 0, topic: TRAP_TOPIC,
    reason: `Security Check Point created by ${by?.tag || by?.username || 'staff'}`,
    permissionOverwrites: trapOverwrites(guild),
  });
}

// ── Checks ─────────────────────────────────────────────────────────────────────

/** Plain-language problems that would stop it working. Empty means it is ready. */
function diagnose(guild) {
  const s = settings(guild.id), me = guild.members.me, problems = [];
  if (!s.channelId) return ['No channel chosen yet.'];
  const channel = guild.channels.cache.get(s.channelId);
  if (!channel) return ['The channel was deleted. Choose or create one again.'];
  const here = channel.permissionsFor(me);
  const lacking = [[P.ViewChannel, 'View Channel'], [P.ManageMessages, 'Manage Messages']].filter(([p]) => !here?.has(p)).map(([, n]) => n);
  if (lacking.length) problems.push(`I need **${lacking.join(' and ')}** in ${channel} to delete what they post.`);
  const need = ACTIONS[s.action].needs;
  if (!me.permissions.has(P[need])) problems.push(`**${ACTIONS[s.action].label}** needs the **${NEEDS_LABEL[need]}** permission, which I don't have.`);
  const logId = s.logChannelId || require('./logs').channelOf(guild.id, 'botTrap');
  if (!logId) problems.push('No log channel is set, so catches will not be logged. Choose one below, or set a Bot protection or Moderation log in **Logs**.');
  else if (!require('./logs').enabled(guild.id, 'botTrap')) problems.push('Do not post catches are switched off in **Logs** > Bot protection, so they will not be logged.');
  else {
    const lc = guild.channels.cache.get(logId);
    if (!lc) problems.push('The log channel was deleted. Choose it again.');
    else if (!lc.permissionsFor(me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) problems.push(`I can't post in ${lc}. I need View Channel, Send Messages and Embed Links there.`);
  }
  return problems;
}

// ── The log entry ─────────────────────────────────────────────────────────────

const trim = (text, n) => (text.length > n ? text.slice(0, n - 1) + '…' : text);

function logEntry({ user, member, message, result, s, test }) {
  const embed = new EmbedBuilder()
    .setColor(test ? 0x5865F2 : result.ok ? 0xED4245 : 0xFAA61A)
    .setTitle(test ? 'Security Check Point · test' : `Security Check Point · ${result.ok ? ACTIONS[s.action].label : 'could not act'}`)
    .setThumbnail(user.displayAvatarURL?.() || null)
    .addFields(
      { name: 'Member', value: `${user} · \`${user.tag || user.username}\`\nID \`${user.id}\``, inline: false },
      { name: 'Account created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
      { name: 'Joined the server', value: member?.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : 'Unknown', inline: true },
      { name: 'Result', value: test ? 'This is a test. Nobody was actioned.' : result.text, inline: false },
    );
  const text = (message?.content || '').trim();
  const files = message?.attachments?.size || 0;
  embed.addFields({ name: 'What they posted', value: text ? `\`\`\`${trim(text.replace(/`/g, "'"), 900)}\`\`\`` : files ? `*No text, ${files} attachment${files === 1 ? '' : 's'}*` : '*No text*', inline: false });
  return embed;
}

async function sendLog(guild, s, embed, { test = false } = {}) {
  // the Do not post catches are a kind in Logs > Bot protection: switched off there, nothing is written (the test button always writes)
  const id = test ? (s.logChannelId || require('./logs').channelOf(guild.id, 'botTrap')) : require('./logs').dest(guild, 'botTrap', { override: s.logChannelId });
  const channel = id ? guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null) : null;
  if (channel?.isTextBased()) await channel.send({ embeds: [embed] }).catch(err => log('WARN', 'Security Check Point: could not write the log', { guild: guild.name, err }));
}

// ── The action ─────────────────────────────────────────────────────────────────

const inFlight = new Set();   // one action per member at a time, however many messages they post

function dmFor(guild, s) {
  const t = require('./messages').render(`checkpoint.dm.${s.action}`, guild.id, { server: guild.name, action: actionText(s), duration: duration(TIMEOUTS[s.timeout]) });
  return { embeds: [new EmbedBuilder().setColor(t.colour).setTitle(t.title).setDescription(t.description)] };
}

/** Do what the server chose. Returns { ok, text } and never throws. */
async function act(guild, user, member, s) {
  const reason = 'Security Check Point: posted in the Do not post channel';
  const seconds = Math.floor(DELETE_WINDOWS[s.deleteWindow] / 1000);
  try {
    if (s.dm) await user.send(dmFor(guild, s)).catch(() => {});   // before the action, while a DM can still be sent
    if (s.action === 'softban') {
      await guild.members.ban(user.id, { deleteMessageSeconds: seconds, reason });
      await guild.members.unban(user.id, reason).catch(err => { throw Object.assign(new Error(`banned, but the unban failed: ${err.message}`), { partial: true }); });
      return { ok: true, text: `Softbanned. Their messages from the last ${duration(DELETE_WINDOWS[s.deleteWindow])} were deleted and they can rejoin.` };
    }
    if (s.action === 'ban') {
      await guild.members.ban(user.id, { deleteMessageSeconds: seconds, reason });
      return { ok: true, text: `Banned. Their messages from the last ${duration(DELETE_WINDOWS[s.deleteWindow])} were deleted.` };
    }
    if (!member) return { ok: false, text: 'They had already left the server.' };
    if (s.action === 'kick') { await member.kick(reason); return { ok: true, text: 'Kicked.' }; }
    await member.timeout(TIMEOUTS[s.timeout], reason);
    return { ok: true, text: `Timed out for ${duration(TIMEOUTS[s.timeout])}.` };
  } catch (err) {
    const hierarchy = /Missing Permissions|50013/i.test(String(err.message) + String(err.code));
    return { ok: false, text: err.partial ? `Partly done: ${err.message}.` : hierarchy ? `I could not ${ACTIONS[s.action].label.toLowerCase()} them. Their highest role is above mine, or I lack the permission. Move my role higher in Server Settings > Roles.` : `Failed: ${err.message}` };
  }
}

/** Called for every new message. Does nothing unless it was posted in a server's trap channel. */
async function handleMessage(message) {
  const guild = message.guild;
  if (!guild || message.author.bot || message.webhookId || message.system) return;
  const s = settings(guild.id);
  if (!s.enabled || message.channelId !== s.channelId || !require('./globalConfig').featureEnabled('checkpoint', message.guild?.id)) return;   // global switch (/owner)

  const key = `${guild.id}:${message.author.id}`;
  if (inFlight.has(key)) { await message.delete().catch(() => {}); return; }

  const member = message.member || await guild.members.fetch(message.author.id).catch(() => null);
  if (isExempt(member, s)) return;

  inFlight.add(key);
  try {
    await message.delete().catch(() => {});
    const result = await act(guild, message.author, member, s);
    if (result.ok) {
      save(guild.id, { ...s, caught: s.caught + 1 });
      countGlobal();
      scheduleRefresh(guild);   // the count on the warning's button
      try {   // it is a case like any other, so /history shows it
        const c = await require('./moderation').createCase({ guildId: guild.id, user: message.author, moderator: guild.client.user, action: s.action,
          reason: 'Security Check Point: posted in the Do not post channel', durationMs: s.action === 'timeout' ? TIMEOUTS[s.timeout] : null });
        result.text += ` Case #${c.number}.`;
      } catch (err) { log('WARN', 'Security Check Point: could not record the case', { err }); }
    }
    log('INFO', `Security Check Point: ${message.author.tag} in ${guild.name}: ${result.text}`);
    await sendLog(guild, s, logEntry({ user: message.author, member, message, result, s }));
  } catch (err) {
    log('WARN', 'Security Check Point failed', { guild: guild.name, err });
  } finally {
    setTimeout(() => inFlight.delete(key), 30_000).unref?.();   // a second post right after the first is simply deleted
  }
}

/** Sends a clearly marked sample entry to the log channel. Returns true if it could. */
async function sendTest(guild, by) {
  const s = settings(guild.id);
  const id = s.logChannelId || require('./logs').channelOf(guild.id, 'botTrap');
  if (!id) return false;
  const member = guild.members.cache.get(by.id) || await guild.members.fetch(by.id).catch(() => null);
  await sendLog(guild, s, logEntry({ user: by, member, message: { content: 'Sample message from the test button', attachments: { size: 0 } }, result: { ok: true, text: '' }, s, test: true }), { test: true });
  return true;
}

module.exports = {
  ACTIONS, TIMEOUTS, DELETE_WINDOWS, settings, save, actionText, isExempt, warningMessage, postWarning, createChannel, trapOverwrites, TRAP_TOPIC,
  diagnose, handleMessage, sendTest, logEntry, act, handleComponent, statsCard, STATS_ID,
};
