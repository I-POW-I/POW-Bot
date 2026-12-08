/**
 * /setup — one interactive screen to configure the bot for a server.
 *
 * Pages: home (checklist) · panel · logs · welcome · verify · control · streamers · updates ·
 *        free · announce · check (permission doctor)
 *        (streamers, updates and free live in setupAlerts.js)
 *
 * Everything reads/writes the same guild config keys the rest of the bot already uses
 * (src/guildConfig.js), so existing features keep working. Only members with
 * Manage Server can use it; the bot-control role page needs Administrator.
 * Every change is recorded with diagnostics.audit() (console, /owner audit, owner alerts).
 *
 * customIds: setup:<page>[:<action>[:<arg>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  PermissionFlagsBits,
} = require('discord.js');

const { getGuildConfig, setGuildConfig, getLogChannel } = require('./guildConfig');
const { selectAll, selectOne } = require('./database');
const { audit }  = require('./diagnostics');
const { log }    = require('./logger');
const verification = require('./verification');
const alertsKit = require('./setupAlerts');
const leaderboardKit = require('./setupLeaderboard');
const checkpointKit = require('./setupCheckpoint');
const moderationKit = require('./setupModeration');
const welcomeKit = require('./setupWelcome');
const protectKit = require('./setupProtect');
const logsKit = require('./setupLogs');
const displayKit = require('./setupDisplay');
const wrappedKit = require('./setupWrapped');
const rolesKit = require('./setupRoles');
const tempVoiceKit = require('./setupTempVoice');
const feedsKit = require('./setupFeeds');
const templatesKit = require('./setupTemplates');
const birthdaysKit = require('./setupBirthdays');
const safetyKit = require('./setupSafety');
const communityKit = require('./setupCommunity');
const wordingKit = require('./setupWording');
const onboardingKit = require('./setupOnboarding');
const verifyLookKit = require('./setupVerifyLook');
const autoRoleKit = require('./setupAutoRole');
const fixesKit = require('./setupFixes');
const commandsKit = require('./setupCommands');
const voiceKit = require('./setupVoice');
const ticketsKit = require('./setupTickets');
const applicationsKit = require('./setupApplications');
const invitesKit = require('./setupInvites');
const builderKit = require('./setupBuilder');
const switchesKit = require('./setupSwitches');
const protectionKit = require('./setupProtection');
const botPermissions = require('./botPermissions');
const KITS = [alertsKit, leaderboardKit, checkpointKit, moderationKit, welcomeKit, protectKit, logsKit, displayKit, wrappedKit, rolesKit, tempVoiceKit, feedsKit, templatesKit, birthdaysKit, safetyKit, communityKit, wordingKit, onboardingKit, autoRoleKit, verifyLookKit, fixesKit, commandsKit, protectionKit, voiceKit, ticketsKit, applicationsKit, invitesKit, builderKit, switchesKit];                 // pages that live in their own files
const kitFor = (page) => KITS.find(k => k.owns(page));
const {
  GREEN, AMBER, RED, ephemeral, chan, role, onOff, noteBad, noteGood,
  channelSelect, roleSelect, missingIn, respond, HELP, helpEmbed, helpFor, screen, bar,
} = require('./setupKit');

const { LOG_TYPES } = require('./logs');

const PAGES = [
  { value: 'panel',     label: 'Voice panel',                emoji: '🎛️', desc: 'Where the control panel lives', group: 'community' },
  { value: 'stats',     label: 'Stats command',              emoji: '📈', desc: 'Where /stats works and who sees the answers', group: 'community' },
  { value: 'logs',      label: 'Logs',                       emoji: '📜', desc: 'Voice, messages, members, server changes, moderation, commands', group: 'safety' },
  { value: 'welcome',   label: 'Welcome & leave',            emoji: '👋', desc: 'Welcome and leave posts, welcome message', group: 'members' },
  { value: 'autorole',  label: 'Auto roles',                 emoji: '🎖️', desc: 'Roles every new member gets, and when', group: 'members' },
  { value: 'verify',    label: 'Verification',               emoji: '🔐', desc: 'Verified role, human check, quarantine, auto-kick', group: 'members' },
  { value: 'onboarding', label: 'Onboarding',               emoji: '🚪', desc: 'A Get started message: rules, roles, intro', group: 'members' },
  { value: 'control',   label: 'Who can do what',            emoji: '🛡️', desc: 'Bot managers and roles for each feature', group: 'safety' },
  { value: 'streamers', label: 'Streamer alerts',            emoji: '📺', desc: 'Twitch / Kick / YouTube live alerts', group: 'alerts' },
  { value: 'updates',   label: 'Game update alerts',         emoji: '🎮', desc: 'Patch notes: Steam, Minecraft, Riot, RSS', group: 'alerts' },
  { value: 'free',      label: 'Free game alerts',           emoji: '🎁', desc: 'Epic Games Store and Steam free games', group: 'alerts' },
  { value: 'leaderboard', label: 'Voice leaderboard',      emoji: '🏆', desc: 'Top voice time and optional role rewards', group: 'community' },
  { value: 'moderation', label: 'Moderation',                emoji: '🔨', desc: 'Mod log and the moderation commands', group: 'safety' },
  { value: 'checkpoint', label: 'Security Check Point',    emoji: '🚧', desc: 'A trap channel that catches spam bots and hacked accounts', group: 'safety' },
  { value: 'raid',      label: 'Raid protection',           emoji: '🛑', desc: 'Join-burst detection, raid mode, account age gate', group: 'safety' },
  { value: 'automod',   label: 'AutoMod',                    emoji: '🤖', desc: 'Invites, scam links, spam, mentions, words, strikes', group: 'safety' },
  { value: 'roles',     label: 'Role menus',                 emoji: '🏷️', desc: 'Let members pick their own roles from a menu', group: 'members' },
  { value: 'tempvoice', label: 'Join to create',             emoji: '➕', desc: 'Members get their own voice room when they join a hub', group: 'community' },
  { value: 'birthdays', label: 'Birthdays',                  emoji: '🎂', desc: 'Birthday posts, who can add one, the role and the look', group: 'members' },
  { value: 'antinuke',  label: 'Anti-nuke',                  emoji: '🛡️', desc: 'Limits, snapshots, panic lockdown', group: 'safety' },
  { value: 'digest',    label: 'Staff digest',               emoji: '📋', desc: 'A weekly summary for staff', group: 'safety' },
  { value: 'feeds',     label: 'Feeds',                      emoji: '📰', desc: 'Reddit, RSS and YouTube posts in a channel', group: 'alerts' },
  { value: 'community', label: 'Community tools',           emoji: '🧩', desc: 'Suggestions, replies, scheduled posts, stat channels, events', group: null },
  { value: 'wrapped',   label: 'Wrapped',                    emoji: '🎊', desc: 'Message counting and the December Server Wrapped post', group: 'community' },
  { value: 'display',   label: 'Display',                    emoji: '🎨', desc: 'Images or embeds, accent colour, time zone and clock', group: 'alerts' },
  { value: 'announce',  label: 'Announcements',              emoji: '📣', desc: 'Where bot news and changelogs are posted', group: 'alerts' },
  { value: 'suggest',   label: 'Suggestions',                emoji: '💡', desc: 'A channel where members post ideas and vote', group: 'community' },
  { value: 'replies',   label: 'Custom replies',             emoji: '💬', desc: 'Your own commands and keyword replies', group: 'community' },
  { value: 'autopost',  label: 'Scheduled posts',            emoji: '📣', desc: 'Announcements once, daily, weekly or monthly', group: 'community' },
  { value: 'statchan',  label: 'Stat channels',              emoji: '📊', desc: 'Channels that show member counts and more', group: 'community' },
  { value: 'events',    label: 'Events',                     emoji: '📅', desc: 'Where event reminders are posted', group: 'community' },
  { value: 'builder',   label: 'Message builder',            emoji: '✏️', desc: 'Design your own messages with buttons and post them', group: 'community' },
  { value: 'invites',   label: 'Invites',                    emoji: '💌', desc: 'Who invited whom, invite counts, rewards and personal links', group: 'community' },
  { value: 'tickets',   label: 'Tickets',                    emoji: '🎫', desc: 'Ticket panels, private channels, transcripts, ratings', group: 'support' },
  { value: 'applications', label: 'Applications',            emoji: '📝', desc: 'Staff and role applications, reviewed by your team', group: 'support' },
  { value: 'switches',  label: 'Switchboard',                emoji: '🎚️', desc: 'Every feature on one page: switch it on or off', group: 'alerts' },
  { value: 'check',     label: 'Permission check',           emoji: '🔍', desc: 'What the bot is missing, and how to fix it', group: 'safety' },
  { value: 'protection', label: 'Protection levels',         emoji: '🧱', desc: 'Pick how strict the safety settings are in one go', group: 'safety' },
  { value: 'fixes',     label: 'Fix guides',                 emoji: '🧰', desc: 'Step by step help for common problems', group: 'safety' },
  { value: 'templates', label: 'Templates',                  emoji: '📋', desc: 'Save this server\'s layout, or add a ready-made one', group: 'alerts' },
  { value: 'commands',  label: 'Command rules',              emoji: '⌨️', desc: 'Which commands people can use, and cooldowns', group: 'safety' },
];

/** The menus on the setup home: one per group, so every section is one pick away. A page with no group (the old Community tools hub) is only used for the checklist. */
const GROUPS = [
  { id: 'members',   label: 'Members & roles',        emoji: '👋' },
  { id: 'safety',    label: 'Safety & moderation',    emoji: '🛡️' },
  { id: 'community', label: 'Community & voice',      emoji: '💬' },
  { id: 'support',   label: 'Tickets & applications', emoji: '🎫' },
  { id: 'alerts',    label: 'Alerts, feeds, looks & switches', emoji: '📣' },
];


const FREE_IDS = require('./freeGames').SQL_IDS;

async function summary(guild) {
  const c  = getGuildConfig(guild.id);
  const vs = verification.settings(guild.id);
  const exists = (id) => !!(id && guild.channels.cache.has(id));
  const streamers = (await selectOne('SELECT COUNT(*) AS n FROM streamer_subscriptions WHERE guild_id = ?', [guild.id]))?.n || 0;
  const games     = (await selectOne(`SELECT COUNT(*) AS n FROM game_subscriptions WHERE guild_id = ? AND app_id NOT IN ${FREE_IDS}`, [guild.id]))?.n || 0;
  const free      = (await selectOne(`SELECT COUNT(*) AS n FROM game_subscriptions WHERE guild_id = ? AND app_id IN ${FREE_IDS}`, [guild.id]))?.n || 0;
  const feedCount = await require('./feeds').countFor(guild.id);
  const lbs       = require('./leaderboard').settings(guild.id);
  const cps       = require('./checkpoint').settings(guild.id);
  const rds       = require('./raid').settings(guild.id);
  const ams       = require('./automod').settings(guild.id);
  const amFilters = Object.values(ams.filters).filter(f => f.on).length;
  const sg = require('./suggestions'), cr = require('./customReplies'), sc = require('./statChannels');
  const tkSet = require('./tickets').settings(guild.id), tkDone = tkSet.on && tkSet.staffRoleIds.length > 0 && tkSet.categories.length > 0 && tkSet.panels.some(p => p.messageId);
  const mbCount = require('./messageBuilder').items(guild.id).length;
  const ivSet = require('./inviteTracker').settings(guild.id);
  const apSet = require('./applications').settings(guild.id), apPosted = apSet.panels.filter(p => p.messageId).length, apDone = apSet.on && apSet.staffRoleIds.length > 0 && apSet.positions.length > 0 && exists(apSet.reviewChannelId) && apPosted > 0;
  const logsSet   = LOG_TYPES.filter(t => getLogChannel(guild.id, t.key)).length;

  return [
    { key: 'panel',   core: false, done: exists(c.panelChannelId),                 text: c.panelChannelId ? chan(c.panelChannelId) : 'Off. A live panel for voice stats and the bot\'s join, move and leave buttons' },
    { key: 'logs',    core: true,  done: logsSet > 0,                              text: logsSet ? `${logsSet} of ${LOG_TYPES.length} log channels set` : 'Nothing is logged yet. Start here' },
    { key: 'welcome', core: true,  done: exists(c.welcomeChannelId),               text: c.welcomeChannelId ? `${chan(c.welcomeChannelId)} · welcome ${onOff(c.welcomeEnabled !== false)}` : 'Choose a welcome channel' },
    { key: 'autorole', core: false, done: ((c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id))).length > 0, text: (c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id)).length ? `${(c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id)).map(role).join(' ')} · ${require('./welcome').WHEN[require('./welcome').whenOf(c)].label.toLowerCase()}${vs.roleId ? ' · not given while verification is on' : ''}` : 'None. Give every new member a role, like Member' },
    { key: 'verify',  core: false, done: !!(vs.roleId && vs.messageId),            text: !vs.roleId ? 'Off. Optional: Discord\'s own rules screening and onboarding can do this job' : !vs.messageId ? 'Role set — post the verification message' : `${role(vs.roleId)} · ${vs.mode === 'captcha' ? 'human check' : 'button'}` },
    { key: 'onboarding', core: false, done: require('./onboarding').settings(guild.id).on, text: require('./onboarding').settings(guild.id).on ? `On · ${require('./onboarding').steps(guild).length} step${require('./onboarding').steps(guild).length === 1 ? '' : 's'}` : 'Off. Rules, roles and an intro for new members' },
    { key: 'control', core: false, done: !!c.botControlRoleId,                     text: c.botControlRoleId ? `Bot managers: ${role(c.botControlRoleId)}` : 'Manage Server can use everything. Add roles if you like' },
    { key: 'streamers', core: false, done: streamers > 0,                          text: streamers ? `${streamers} streamer(s) watched` : 'None yet' },
    { key: 'updates', core: false, done: games > 0,                                text: games ? `${games} game(s) watched` : 'None yet' },
    { key: 'free',    core: false, done: free > 0,                                 text: free ? `${free} on` : 'Off' },
    { key: 'leaderboard', core: false, done: lbs.rewards,                        text: lbs.rewards ? `Rewards on · ${lbs.tiers.length} tiers` : 'Leaderboard on · rewards off' },
    { key: 'moderation', core: false, done: !!getLogChannel(guild.id, 'modlog'), text: getLogChannel(guild.id, 'modlog') ? `Mod log ${chan(getLogChannel(guild.id, 'modlog'))}` : 'Choose a mod log channel' },
    { key: 'checkpoint', core: false, done: cps.enabled && exists(cps.channelId), text: cps.enabled && exists(cps.channelId) ? `On · ${chan(cps.channelId)} · ${cps.caught} caught` : 'Off. Catches spam bots and hacked accounts' },
    { key: 'raid', core: false, done: rds.enabled || rds.gateEnabled, text: rds.active ? '🔴 Raid mode is ON' : rds.enabled ? `On · ${rds.joins} joins in ${rds.seconds}s` : rds.gateEnabled ? 'Age gate on' : 'Off. Protects against join floods' },
    { key: 'automod', core: false, done: ams.enabled && amFilters > 0, text: ams.enabled ? `On · ${amFilters} filter${amFilters === 1 ? '' : 's'}` : 'Off. Invite, scam, spam and word filters' },
    { key: 'roles', core: false, done: require('./roleMenus').menus(guild.id).length > 0, text: require('./roleMenus').menus(guild.id).length ? `${require('./roleMenus').menus(guild.id).length} role menu${require('./roleMenus').menus(guild.id).length === 1 ? '' : 's'}` : 'No role menus yet' },
    { key: 'tickets', core: false, done: tkDone, text: tkSet.on ? `On · ${tkSet.categories.length} categor${tkSet.categories.length === 1 ? 'y' : 'ies'} · ${tkSet.panels.filter(p => p.messageId).length} panel${tkSet.panels.filter(p => p.messageId).length === 1 ? '' : 's'} posted` : 'Off. Private tickets with your team' },
    { key: 'builder', core: false, done: mbCount > 0, text: mbCount ? `${mbCount} saved message${mbCount === 1 ? '' : 's'}` : 'None yet. Design your own messages with buttons' },
    { key: 'invites', core: false, done: ivSet.on, text: ivSet.on ? `On · ${ivSet.minAgeDays || ivSet.quickLeaveMin ? 'new accounts and quick leavers left out' : 'everything counts'}${ivSet.rewards.on ? ` · ${ivSet.rewards.tiers.length} reward${ivSet.rewards.tiers.length === 1 ? '' : 's'}` : ''}` : 'Off. See who invited whom' },
    { key: 'applications', core: false, done: apDone, text: apSet.on ? `On · ${apSet.positions.length} position${apSet.positions.length === 1 ? '' : 's'} · ${apPosted} panel${apPosted === 1 ? '' : 's'} posted` : 'Off. Let members apply for staff and other roles' },
    { key: 'feeds', core: false, done: feedCount > 0, text: feedCount ? `Following ${feedCount} feed${feedCount === 1 ? '' : 's'}` : 'Off. Reddit, RSS and YouTube posts' },
    { key: 'tempvoice', core: false, done: !!require('./tempVoice').settings(guild.id).hubId, text: require('./tempVoice').settings(guild.id).hubId ? 'Join to create is on' : 'Off' },
    { key: 'birthdays', core: false, done: !!c.birthdayChannelId && c.birthdayEnabled !== false, text: c.birthdayChannelId ? `On · ${chan(c.birthdayChannelId)}` : 'Off. Birthday posts and a birthday role' },
    { key: 'antinuke', core: false, done: require('./antinuke').settings(guild.id).enabled, text: require('./antinuke').settings(guild.id).enabled ? `On · ${require('./antinuke').settings(guild.id).level} level` : 'Off. Stops mass deletes and bans' },
    { key: 'digest', core: false, done: require('./health').settings(guild.id).on, text: require('./health').settings(guild.id).on ? `On · ${chan(require('./health').settings(guild.id).channelId)}` : 'Off. A weekly summary for staff' },
    { key: 'community', core: false, done: !!(sg.settings(guild.id).on || cr.settings(guild.id).on || sc.list(guild.id).length), text: [sg.settings(guild.id).on && 'suggestions', cr.settings(guild.id).on && 'custom replies', sc.list(guild.id).length && 'stat channels'].filter(Boolean).join(', ') || 'Off. Giveaways, suggestions, replies and more' },
    { key: 'wrapped', core: false, done: require('./activity').settings(guild.id).counting, text: require('./activity').settings(guild.id).counting ? `Counting on${require('./activity').settings(guild.id).autoPost ? ' · December post on' : ''}` : 'Voice only. Switch counting on for messages' },
    { key: 'announce', core: false, done: !!c.announceChannelId,                   text: c.announceChannelId ? chan(c.announceChannelId) : 'Not set (falls back to another channel)' },
  ];
}

async function checkPermissions(guild) {
  const me = guild.members.me;
  const c  = getGuildConfig(guild.id);
  const vs = verification.settings(guild.id);
  const problems = [], good = [];
  const F = PermissionFlagsBits;

  const channelCheck = (id, label, needs) => {
    if (!id) return;
    const ch = guild.channels.cache.get(id);
    if (!ch) { problems.push(`**${label}** — the channel was deleted. Pick it again.`); return; }
    const perms = ch.permissionsFor(me);
    const missing = needs.filter(([flag]) => !perms?.has(F[flag])).map(([, name]) => name);
    if (missing.length) problems.push(`**${label}** (<#${id}>) — I'm missing **${missing.join(', ')}**.`);
    else good.push(`${label} (<#${id}>)`);
  };
  const POST = [['ViewChannel', 'View Channel'], ['SendMessages', 'Send Messages'], ['EmbedLinks', 'Embed Links']];
  const POST_FILES = [...POST, ['AttachFiles', 'Attach Files']];
  const PANEL = [...POST, ['ReadMessageHistory', 'Read Message History']];

  channelCheck(c.panelChannelId, 'Voice panel', PANEL);
  for (const t of LOG_TYPES) channelCheck(getLogChannel(guild.id, t.key), `${t.label} log`, t.key === 'messages' ? POST_FILES : POST);
  channelCheck(c.welcomeChannelId, 'Welcome channel', POST_FILES);
  if (c.leaveChannelId) channelCheck(c.leaveChannelId, 'Leave channel', POST_FILES);
  channelCheck(c.announceChannelId, 'Announcements', POST);
  channelCheck(vs.channelId, 'Verification message', POST);
  for (const r of await selectAll('SELECT DISTINCT discord_channel_id AS id FROM streamer_subscriptions WHERE guild_id = ?', [guild.id])) channelCheck(r.id, 'Streamer alerts', POST);
  for (const r of await selectAll('SELECT DISTINCT channel_id AS id FROM game_subscriptions WHERE guild_id = ?', [guild.id])) channelCheck(r.id, 'Game alerts', POST);
  for (const r of await selectAll('SELECT DISTINCT channel_id AS id FROM feed_subscriptions WHERE guild_id = ? AND enabled = 1', [guild.id])) channelCheck(r.id, 'Feeds', POST);

  const roleCheck = (id, label) => {
    if (!id) return;
    const r = guild.roles.cache.get(id);
    if (!r) { problems.push(`**${label}** — the role was deleted. Pick it again.`); return; }
    if (!me.permissions.has(F.ManageRoles)) problems.push(`**${label}** (${r}) — I need the **Manage Roles** permission.`);
    else if (!r.editable) problems.push(`**${label}** (${r}) — my role must be **above** it. Server Settings → Roles → drag my role higher.`);
    else good.push(`${label} (${r})`);
  };
  roleCheck(vs.roleId, 'Verified role');
  roleCheck(vs.unverifiedRoleId, 'Unverified role');
  if (c.botControlRoleId && !guild.roles.cache.has(c.botControlRoleId)) problems.push('**Bot managers role** — the role was deleted. Pick it again in Who can do what.');
  if (vs.kickMinutes && !me.permissions.has(F.KickMembers)) problems.push('**Auto-kick** is on but I\'m missing **Kick Members**.');
  if (LOG_TYPES.some(t => getLogChannel(guild.id, t.key)) && !me.permissions.has(F.ViewAuditLog)) problems.push('**Logs** — I\'m missing **View Audit Log**, so changes will show without who made them.');

  return { problems, good, tips: serverTips(guild) };
}

/** Things that are not broken yet but cause trouble later: my role's position, and channels I can't see. */
function serverTips(guild) {
  const me = guild.members.me, F = PermissionFlagsBits, tips = [];
  if (!me) return tips;

  const missing = botPermissions.missingServerWide(guild);
  if (missing.length) tips.push(`I'm missing **${missing.join(', ')}**. Features that need ${missing.length === 1 ? 'it' : 'them'} won't work. Re-invite me with the full permissions, or add ${missing.length === 1 ? 'it' : 'them'} to my role.`);

  const above = guild.roles.cache.filter(r => r.id !== guild.id && !r.managed && r.position > me.roles.highest.position).size;
  if (above > 0) tips.push(`**${above}** role(s) are above mine. I can't change or remove members who hold them. Move my role near the top of the list: Server Settings, Roles, drag it up.`);

  const list = (channels) => `${channels.slice(0, 6).map(c => `<#${c.id}>`).join(' ')}${channels.length > 6 ? ` and ${channels.length - 6} more` : ''}`;
  const blindText = guild.channels.cache.filter(c => c.isTextBased() && !c.isThread() && !c.permissionsFor(me)?.has(F.ViewChannel)).map(c => c);
  if (blindText.length) tips.push(`I can't see ${blindText.length} text channel(s): ${list(blindText)}. If that's not on purpose, a channel or category setting is blocking my role.`);
  const blindVoice = guild.channels.cache.filter(c => c.isVoiceBased() && !c.permissionsFor(me)?.has(F.Connect)).map(c => c);
  if (blindVoice.length) tips.push(`I can't join ${blindVoice.length} voice channel(s): ${list(blindVoice)}.`);
  return tips;
}

/** Splits lines into groups that fit an embed field (1024 characters). */
function chunk(lines, max = 1000) {
  const out = [];
  for (const l of lines) { if (out.length && out[out.length - 1].length + l.length + 1 <= max) out[out.length - 1] += `\n${l}`; else out.push(l.slice(0, max)); }
  return out;
}

async function viewHome(guild, note) {
  const items = await summary(guild);
  const core = items.filter(i => i.core), optional = items.filter(i => !i.core);
  const line = (i) => `${i.done ? '✅ Done' : i.core ? '⚠️ Needs setup' : '▫️ Optional'} · **${PAGES.find(p => p.value === i.key).label}** — ${i.text}`;
  const coreDone = core.filter(i => i.done).length;
  const features = require('./features'), switchedOff = features.offFor(guild.id).map(features.label);

  const embed = new EmbedBuilder()
    .setColor(coreDone === core.length ? GREEN : AMBER)
    .setTitle(`Setup — ${guild.name}`)
    .setDescription([note, `**Core setup: ${coreDone} of ${core.length}**${coreDone === core.length ? ' — all done' : ''}`,
      switchedOff.length ? `🔒 **Switched off by the bot owner for this server:** ${switchedOff.join(', ')}. Settings stay saved, but these do nothing until they are switched back on.` : null,
      coreDone === 0 ? ['**Start here** — two quick steps, pick each from the menu below:',
        '1. **Logs** — choose where logs are posted',
        '2. **Welcome & leave** — choose a welcome channel',
        '_Everything saves the moment you pick it. Open **Permission check** under Safety & moderation at any time to see what is missing. Keep my role near the top of the role list so I can manage roles and members._'].join('\n') : null,
    ].filter(Boolean).join('\n\n'))
    .addFields(
      { name: 'Core', value: core.map(line).join('\n') },
      ...chunk(optional.map(line)).map((value, i) => ({ name: i === 0 ? 'Optional' : 'Optional (continued)', value })),
    )
    .setFooter({ text: 'Pick a section below · changes save instantly' });

  const menus = GROUPS.map(g => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`setup:home:go:${g.id}`).setPlaceholder(`${g.emoji} ${g.label}…`)
    .addOptions(PAGES.filter(p => p.group === g.id).map(p => ({ label: p.label, value: p.value, description: p.desc.slice(0, 100), emoji: p.emoji })))));
  return {
    embeds: [embed],
    components: [
      ...menus,
    ],
  };
}

async function viewCheck(guild) {
  const { problems, good, tips } = await checkPermissions(guild);
  const fields = [];
  if (tips.length) fields.push(['Worth fixing', tips.join('\n\n').slice(0, 1000)]);
  if (good.length) fields.push(['Working', good.join('\n').slice(0, 1000)]);
  const seen = require('./serverProblems').recent(guild.id);
  if (seen.length) fields.push(['Seen recently (since the bot last restarted)', seen.slice(0, 5).map(e => `• ${e.what}${e.channelId ? ` in <#${e.channelId}>` : ''}${e.needs ? ` — needs ${e.needs}` : ''}${e.count > 1 ? ` (×${e.count})` : ''}, <t:${Math.floor(e.at / 1000)}:R>`).join('\n').slice(0, 1000)]);
  const notify = require('./serverProblems').notifyOn(guild.id);
  fields.push(['Owner message', notify ? 'The server owner gets a message when I\'m refused somewhere, once a day per problem.' : 'Switched off. The owner is not messaged about permission problems.']);
  fields.push(['Keeping me trouble free', 'Leave my role near the top of the role list and don\'t block it in channel or category settings. I never need Administrator, except for the optional full protection invite (see the Fix guides).']);
  // the guides that match what was found
  const me = guild.members.me;
  const found = require('./fixGuides').forCheck({
    roleAbove: !!me && guild.roles.cache.some(r => r.id !== guild.id && !r.managed && r.position > me.roles.highest.position),
    missing: botPermissions.missingServerWide(guild).length > 0,
    blind: problems.some(p => /I'm missing/.test(p)) || tips.some(t => /can't see|can't join/.test(t)),
    noAudit: problems.some(p => /View Audit Log/.test(p)),
  });
  if (found.length) fields.push(['Guides for this', found.map(g => `**${g.title}**: ${g.see}`).join('\n').slice(0, 1000)]);
  const embed = screen({ section: 'Permission check', title: 'Permission check', state: null, colour: problems.length ? RED : tips.length ? AMBER : GREEN,
    intro: problems.length ? `Found **${problems.length}** problem(s) that would stop features working:\n\n${problems.join('\n')}` : '**Everything you have set up is working.**', fields });
  embed.data.fields.forEach(f => { f.inline = false; });
  const buttons = [
    new ButtonBuilder().setCustomId('setup:check').setLabel('Check again').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(found.length ? `setup:fixes:go:${found[0].id}` : 'setup:fixes').setLabel(found.length ? `Fix: ${found[0].title}`.slice(0, 80) : 'Fix guides').setStyle(found.length ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('setup:check:notify').setLabel(`Owner message ${notify ? 'ON' : 'OFF'}`).setStyle(notify ? ButtonStyle.Success : ButtonStyle.Secondary),
  ];
  const rows = [bar({ extra: buttons, help: 'check', back: ['home', 'Back'] })];
  const link = require('./invites').buttons(guild.id, ['standard']);
  if (link.length || found.length > 1) rows.push(new ActionRowBuilder().addComponents(...link, ...(found.length > 1 ? [new ButtonBuilder().setCustomId('setup:fixes').setLabel('All fix guides').setStyle(ButtonStyle.Secondary)] : [])));
  return { embeds: [embed], components: rows };
}

const REFRESH = [0, 5, 15, 60];
const refreshLabel = (m) => (m ? `delete and post again every ${m === 60 ? 'hour' : `${m} minutes`}` : 'edit in place every minute');

function viewPanel(guild, note) {
  const c = getGuildConfig(guild.id);
  return {
    embeds: [screen({ section: 'Voice panel', title: 'Voice panel', state: null, note,
      intro: 'Pick a channel and I\'ll post the live control panel there (an old panel is replaced). Members use its buttons to make me join or leave and to look up voice stats. The panel updates every minute. It can edit itself in place, or delete and post again every few minutes so its sent time stays fresh.',
      fields: [['Current panel', c.panelChannelId ? chan(c.panelChannelId) : 'Not posted'], ['Refresh', refreshLabel(c.panelRepostMinutes)],
        ['Pinned', c.panelPin ? (c.panelRepostMinutes ? 'On, but only while it edits in place (it is posted again here, which would pin a new message every time)' : 'On') : 'Off']] })],
    components: [channelSelect('setup:panel:set', 'Post the control panel in…', c.panelChannelId),
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('setup:panel:refresh').setLabel('Change refresh').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('setup:panelstyle').setLabel('Buttons and look').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('setup:panel:pin').setLabel(`Pin it: ${c.panelPin ? 'On' : 'Off'}`).setStyle(c.panelPin ? ButtonStyle.Success : ButtonStyle.Secondary)),
      bar({ help: 'panel', back: ['home', 'Back'] })],
  };
}

function viewVerify(guild, note) {
  const s = verification.settings(guild.id);
  const membersLog = getLogChannel(guild.id, 'verify');
  const embedV = screen({ section: 'Verification', title: 'Verification', state: !s.roleId ? 'off' : s.messageId ? 'on' : 'setup', note,
    intro: 'Only what Discord shows about an account is used (age, badges, avatar). No emails, IPs or locations are collected.',
    fields: [
      ['Verified role', role(s.roleId)], ['Unverified role', `${role(s.unverifiedRoleId)} (given on join, removed when verified)`],
      ['Method', s.mode === 'captcha' ? 'Human check (type the code in a picture)' : 'One-click button'],
      ['Rules', `Minimum account age: ${s.minAgeDays ? `${s.minAgeDays} day(s)` : 'off'} · auto-remove unverified: ${s.kickMinutes ? `after ${s.kickMinutes} min` : 'off'}`],
      ['DM prompt on join', onOff(s.dmOnJoin)],
      ['Approve and Kick buttons on the staff log', `${s.staffButtons ? (s.roleId && s.messageId ? 'On' : 'On, but only shown once the role is chosen and the message is posted') : 'Off'}${s.minAgeDays && !s.staffButtons ? '\nA minimum account age is set but the buttons are off, so staff have to give the role by hand to a member who is turned away.' : ''}`],
      ['Verification message', s.channelId ? chan(s.channelId) : 'Not posted'], ['Staff log', `${chan(membersLog)} (set under Logs → Verification)`],
    ] });
  embedV.data.fields.forEach(f => { f.inline = false; });
  return {
    embeds: [embedV],
    components: [
      roleSelect('setup:verify:role', 'Role members get when verified', s.roleId, true),
      roleSelect('setup:verify:unv', 'Unverified role (optional)', s.unverifiedRoleId, true),
      channelSelect('setup:verify:postch', 'Post the verification message in…', s.channelId),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('setup:verify:modebtn').setLabel(`Method: ${s.mode === 'captcha' ? 'Human check' : 'One-click button'}`).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('setup:verify:dm').setLabel(`DM prompt ${s.dmOnJoin ? 'ON' : 'OFF'}`).setStyle(s.dmOnJoin ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('setup:verify:staffbtn').setLabel(`Staff buttons ${s.staffButtons ? 'ON' : 'OFF'}`).setStyle(s.staffButtons ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('setup:verify:rules').setLabel('Rules…').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('setup:verifylook').setLabel('Look and wording…').setStyle(ButtonStyle.Secondary),
      ),
      bar({ extra: [new ButtonBuilder().setCustomId('setup:verify:reset').setLabel('Reset verification').setStyle(ButtonStyle.Danger).setDisabled(!s.roleId && !s.unverifiedRoleId && !s.messageId)], help: 'verify', back: ['home', 'Back'] }),
    ],
  };
}

function viewControl(guild, note, feature) {
  const access = require('./featureAccess'), c = getGuildConfig(guild.id);
  const picked = access.FEATURES[feature] ? feature : null;
  const featureMenu = new StringSelectMenuBuilder().setCustomId('setup:control:feat').setPlaceholder('Give roles access to one feature…')
    .addOptions(Object.entries(access.FEATURES).map(([key, f]) => ({ label: f.label, description: f.detail, value: key, default: key === picked })));
  const components = [roleSelect('setup:control:set', 'Bot managers: a role that can use every feature', c.botControlRoleId, true), new ActionRowBuilder().addComponents(featureMenu)];
  if (picked) {
    const menu = new RoleSelectMenuBuilder().setCustomId(`setup:control:roles:${picked}`).setPlaceholder(`Roles that can use ${access.FEATURES[picked].label} (up to ${access.MAX_ROLES})`).setMinValues(0).setMaxValues(access.MAX_ROLES);
    const now = access.rolesFor(guild.id, picked).filter(r => guild.roles.cache.has(r)); if (now.length) menu.setDefaultRoles(now);
    components.push(new ActionRowBuilder().addComponents(menu));
  }
  components.push(bar({ reset: 'setup:control:reset', extra: [new ButtonBuilder().setCustomId('setup:commands').setLabel('Command rules').setStyle(ButtonStyle.Secondary)], help: 'control', back: ['home', 'Back'] }));
  return {
    embeds: [screen({ section: 'Who can do what', title: 'Who can do what', state: null, note,
      intro: 'Anyone with the permission shown can always use the feature. A role added here lets people without that permission use it too. Roles never take anything away. Changing this needs the Administrator permission.',
      fields: [['Bot managers', role(c.botControlRoleId)], ...Object.entries(access.FEATURES).map(([key, f]) => { const roles = access.rolesFor(guild.id, key); return [`${f.label} (${f.detail})`, `${f.needText}${roles.length ? `, or ${roles.map(r => `<@&${r}>`).join(' ')}` : ''}`]; })] })],
    components,
  };
}

function viewAnnounce(guild, note) {
  const c = getGuildConfig(guild.id);
  return {
    embeds: [screen({ section: 'Announcements', title: 'Announcements', state: c.announceChannelId ? 'on' : 'setup', note,
      intro: 'Where bot news is posted: changelogs, maintenance notices and important updates. These are rare, and you can change this channel at any time.',
      fields: [['Channel', c.announceChannelId ? chan(c.announceChannelId) : 'Not set (the bot falls back to the panel or system channel)']] })],
    components: [channelSelect('setup:announce:set', 'Announcement channel', c.announceChannelId),
      bar({ reset: 'setup:announce:clear', help: 'announce', back: ['home', 'Back'] })],
  };
}

helpFor('panel', 'The live voice panel members use to make the bot join or leave and to look up voice stats. Pick a channel to post it there; an old panel is replaced.\n\nChange refresh decides whether it edits itself in place every minute or is deleted and posted again every few minutes. Buttons and look opens the button and style options.');
helpFor('verify', 'Pick the role members get when verified and, if you like, an unverified role they get on join. Choose the method (one-click button or a human check), then post the verification message.\n\nRules sets a minimum account age and auto-removal of members who never verify. Staff buttons add Approve and Kick to the staff log. Reset verification puts everything back to nothing set, off.');
helpFor('control', 'Anyone with the Discord permission shown for a feature can always use it. Bot managers can use every feature. Roles you add for one feature let people without that permission use just that feature. Roles never take anything away.\n\nChanging this needs the Administrator permission. Reset to default clears the bot managers and every added role.');
helpFor('announce', 'Where bot news is posted: changelogs, maintenance notices and important updates. These are rare. If no channel is set, the bot falls back to the panel or system channel.\n\nReset to default clears the channel.');
helpFor('check', 'Checks that I have what I need to do everything you have set up, and lists what to fix. Check again runs it again after you change something.\n\nOwner message decides whether the server owner is messaged (once a day per problem) when I am refused somewhere.');
const VIEWS = { home: viewHome, panel: viewPanel, verify: viewVerify, control: viewControl, announce: viewAnnounce, check: viewCheck };

async function postPanel(guild, channel, client, by) {
  const { buildPanelMessage } = require('./statusUpdater');
  const existing = getGuildConfig(guild.id);
  if (existing.panelChannelId && existing.panelMessageId) {
    try { const old = await guild.channels.fetch(existing.panelChannelId); await (await old?.messages.fetch(existing.panelMessageId))?.delete(); } catch { /* already gone */ }
  }
  const message = await channel.send(await buildPanelMessage(guild));
  setGuildConfig(guild.id, { panelChannelId: channel.id, panelMessageId: message.id });
  if (existing.panelPin && !existing.panelRepostMinutes) await message.pin().catch(() => {});
  log('INFO', 'Control panel deployed', { guild: guild.name, channel: channel.name, by: by.tag });
}

const parseIntIn = (text, min, max) => { const n = parseInt(String(text).trim(), 10); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

function rulesModal(guild) {
  const s = verification.settings(guild.id);
  const input = (id, label, value, ph) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(false).setValue(String(value)).setPlaceholder(ph).setMaxLength(5));
  return new ModalBuilder().setCustomId('setup:verify:rulesmodal').setTitle('Verification rules').addComponents(
    input('age',  'Minimum account age in days (0 = off)', s.minAgeDays, '0 – 365'),
    input('kick', 'Remove unverified after N minutes (0 = off)', s.kickMinutes, '0, or 10 – 10080'),
  );
}

/** Returns true if the interaction belonged to /setup. */
async function handleInteraction(interaction, client) {
  const id = interaction.customId;
  if (!id || !id.startsWith('setup:')) return false;

  const { guild } = interaction;
  if (!guild) { await interaction.reply({ content: 'Use `/setup` inside a server.', flags: ephemeral }); return true; }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: 'You need the **Manage Server** permission to change setup.', flags: ephemeral });
    return true;
  }

  if (await require('./pickGuard').refuse(interaction)) return true;   // a channel the person cannot see is never accepted by any setup page

  const [, page, action, arg] = id.split(':');
  const by = interaction.user;
  if (action === 'help' && HELP.has(page)) return await interaction.reply({ embeds: [helpEmbed(page, (PAGES.find(p => p.value === page) || {}).label)], flags: ephemeral }), true;   // the Help button on any page
  const done = (a, details) => audit({ action: `Setup: ${a}`, actor: by, guild, details });
  const show = async (name, ...args) => respond(interaction, await (kitFor(name) ? kitFor(name).VIEWS[name](guild, by, ...args) : VIEWS[name](guild, ...args)));

  // Navigation
  if (page === 'home' && !action) return await show('home'), true;
  if (page === 'home' && action === 'go') return await show(interaction.values[0]), true;   // select menu
  if (page === 'check' && action === 'notify') {
    const on = !require('./serverProblems').notifyOn(guild.id);
    setGuildConfig(guild.id, { problemNotify: on });
    done(`owner message about permission problems ${on ? 'enabled' : 'disabled'}`);
    return await show('check'), true;
  }
  if (page === 'check') return await show('check'), true;
  if (action === 'sw') return await show(page, await require('./setupSwitches').togglePage(guild, by, page)), true;   // the On/Off button on a page that has a single switch
  if (kitFor(page)) return await kitFor(page).handle(interaction, { guild, by, client, page, action, arg }), true;
  if (['panel', 'verify', 'control', 'announce'].includes(page) && !action) return await show(page), true;

  if (page === 'panel' && action === 'refresh') {
    const now = getGuildConfig(guild.id).panelRepostMinutes || 0;
    const next = REFRESH[(Math.max(0, REFRESH.indexOf(now)) + 1) % REFRESH.length];
    setGuildConfig(guild.id, { panelRepostMinutes: next });
    done('panel refresh changed', refreshLabel(next));
    return await show('panel', noteGood(`Panel will ${refreshLabel(next)}.`)), true;
  }
  if (page === 'panel' && action === 'pin') {
    const c = getGuildConfig(guild.id), now = !c.panelPin;
    setGuildConfig(guild.id, { panelPin: now });
    done(`panel pin ${now ? 'on' : 'off'}`);
    let note = now ? 'The panel will be pinned.' : 'The panel will not be pinned. If it is pinned now, unpin it yourself or post it again.';
    if (c.panelChannelId && c.panelMessageId) {
      const ch = await guild.channels.fetch(c.panelChannelId).catch(() => null), msg = await ch?.messages?.fetch(c.panelMessageId).catch(() => null);
      if (msg) { const r = await (now ? msg.pin() : msg.unpin()).then(() => true, () => false); note = r ? (now ? 'The panel is pinned.' : 'The panel is unpinned.') : `I could not ${now ? 'pin' : 'unpin'} it. I need **Pin Messages** (or Manage Messages) in ${ch}.`; }
    }
    if (now && c.panelRepostMinutes) note += ' It is set to delete and post again, which would pin a new message every time, so it will only stay pinned if you set it to edit in place.';
    return await show('panel', note.startsWith('I could not') ? noteBad(note) : noteGood(note)), true;
  }
  if (page === 'panel' && action === 'set') {
    const channel = interaction.channels.first();
    const missing = missingIn(channel, guild);
    if (missing.length) return await show('panel', noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)), true;
    try { await postPanel(guild, channel, client, by); } catch (err) { log('ERROR', 'Could not post the control panel', { guild: guild.name, err }); return await show('panel', noteBad('Discord refused the message. Check my permissions in that channel.')), true; }
    done('panel posted', `#${channel.name}`);
    return await show('panel', noteGood(`Panel posted in ${channel}.`)), true;
  }

  if (page === 'verify') {
    const s = verification.settings(guild.id);
    if (action === 'role' || action === 'unv') {
      const picked = interaction.roles.first();
      if (!picked) {   // the role was cleared with the x on the menu
        if (action === 'role') setGuildConfig(guild.id, { verifyRoleId: null, verifyEnabledAt: null }); else setGuildConfig(guild.id, { unverifiedRoleId: null });
        done(action === 'role' ? 'verification turned off' : 'unverified role cleared');
        return await show('verify', noteGood(action === 'role' ? 'Verified role cleared, so verification is **off**. A verification message that is already posted stays in its channel until you delete it.' : 'Unverified role cleared.')), true;
      }
      const refused = require('./roleGuard').refusal(guild, picked) ;
      if (picked.id === guild.id || picked.managed || (refused && !/above my own role/.test(refused))) return await show('verify', noteBad(refused || 'Pick a normal role (not @everyone or a bot role).')), true;
      const editable = picked.editable && guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles);
      if (action === 'role') setGuildConfig(guild.id, { verifyRoleId: picked.id, ...(s.enabledAt ? {} : { verifyEnabledAt: Date.now() }) });
      else setGuildConfig(guild.id, { unverifiedRoleId: picked.id });
      done(action === 'role' ? 'verified role set' : 'unverified role set', `→ @${picked.name}`);
      return await show('verify', editable ? noteGood(`${picked} saved.`) : noteBad(`${picked} saved, but I can't manage it yet — move my role above it (see Permission check).`)), true;
    }
    if (action === 'modebtn') {
      const next = s.mode === 'captcha' ? 'button' : 'captcha';
      setGuildConfig(guild.id, { verifyMode: next });
      done('verification method changed', next === 'captcha' ? 'human check' : 'button');
      return await show('verify', noteGood(`Method: ${next === 'captcha' ? 'human check (type the code in a picture)' : 'one-click button'}.`)), true;
    }
    if (action === 'staffbtn') {
      setGuildConfig(guild.id, { verifyStaffButtons: !s.staffButtons });
      done(`staff approve and kick buttons ${!s.staffButtons ? 'on' : 'off'}`);
      return await show('verify', noteGood(!s.staffButtons ? 'The staff log will show **Approve** and **Kick** buttons once the role is chosen and the verification message is posted.' : 'The staff log no longer shows Approve and Kick buttons.')), true;
    }
    if (action === 'reset') {   // everything verification stores goes back to the defaults: nothing set, off
      let removed = false;
      if (s.channelId && s.messageId) {
        const posted = await guild.channels.cache.get(s.channelId)?.messages?.fetch(s.messageId).catch(() => null);
        if (posted && posted.author?.id === client.user.id) removed = await posted.delete().then(() => true, () => false);
      }
      setGuildConfig(guild.id, { verifyRoleId: null, unverifiedRoleId: null, verifyEnabledAt: null, verifyMode: null, verifyMinAccountDays: null, verifyKickMinutes: null, verifyDmOnJoin: null, raidThreshold: null, verifyStaffButtons: null, verifyChannelId: null, verifyMessageId: null, verifyButtonLabel: null, verifyButtonStyle: null, verifyColour: null });
      done('verification reset to the defaults', removed ? 'verification message deleted' : undefined);
      return await show('verify', noteGood(`Verification is **off** and everything is back to the defaults.${removed ? ' The verification message was deleted.' : s.messageId ? ' The verification message was not found, so delete it by hand if it is still there.' : ''}${s.unverifiedRoleId ? ' Members who already have the old unverified role keep it until you remove it.' : ''}`)), true;
    }
    if (action === 'dm') { setGuildConfig(guild.id, { verifyDmOnJoin: !s.dmOnJoin }); done(`join DM prompt ${!s.dmOnJoin ? 'enabled' : 'disabled'}`); return await show('verify'), true; }
    if (action === 'postch') {
      if (!s.roleId) return await show('verify', noteBad('Pick the **verified role** first.')), true;
      const channel = interaction.channels.first();
      const missing = missingIn(channel, guild);
      if (missing.length) return await show('verify', noteBad(`I can't post in ${channel}: missing **${missing.join(', ')}**.`)), true;
      try { await verification.postPrompt(channel); } catch (err) { log('ERROR', 'Could not post the verification message', { guild: guild.name, err }); return await show('verify', noteBad('Discord refused the message.')), true; }
      done('verification message posted', `#${channel.name}`);
      return await show('verify', noteGood(`Verification message posted in ${channel}.`)), true;
    }
    if (action === 'rules') { await interaction.showModal(rulesModal(guild)); return true; }
    if (action === 'rulesmodal') {
      const age = parseIntIn(interaction.fields.getTextInputValue('age') || '0', 0, 365);
      const kick = parseIntIn(interaction.fields.getTextInputValue('kick') || '0', 0, 10080);
      if (age === null || kick === null || (kick > 0 && kick < 10)) {
        return await show('verify', noteBad('Invalid value. Age 0–365 · auto-remove 0 or 10–10080 minutes.')), true;
      }
      setGuildConfig(guild.id, { verifyMinAccountDays: age, verifyKickMinutes: kick, ...(kick > 0 && !s.kickMinutes ? { verifyEnabledAt: Date.now() } : {}) });
      done('verification rules changed', `min age ${age}d · auto-remove ${kick ? kick + ' min' : 'off'}`);
      return await show('verify', noteGood(`Rules saved.${kick ? ' Auto-remove only applies to members who join from now on.' : ''}`)), true;
    }
  }

  if (page === 'control') {
    if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) return await show('control', noteBad('Only **Administrators** can change this.')), true;
    const access = require('./featureAccess'), c0 = getGuildConfig(guild.id);
    if (action === 'feat') return await show('control', undefined, interaction.values[0]), true;
    if (action === 'set') {
      const r = interaction.roles.first();
      if (!r) { setGuildConfig(guild.id, { botControlRoleId: null }); done('bot managers role cleared'); return await show('control', noteGood('Bot managers role cleared.')), true; }
      if (r.id === guild.id) return await show('control', noteBad('@everyone cannot be the bot managers role.')), true;
      setGuildConfig(guild.id, { botControlRoleId: r.id }); done('bot managers role set', `→ @${r.name}`);
      return await show('control', noteGood(`${r} can now use every feature listed below.`)), true;
    }
    if (action === 'roles' && access.FEATURES[arg]) {
      const ids = [...interaction.roles.keys()].filter(id => id !== guild.id);
      setGuildConfig(guild.id, { access: access.roleList(c0, arg, ids) });
      done(`roles for ${access.FEATURES[arg].label} changed`, ids.length ? `${ids.length} role(s)` : 'none');
      return await show('control', noteGood(ids.length ? `Saved. ${access.FEATURES[arg].label} can now be used by Manage Server and the ${ids.length === 1 ? 'role' : 'roles'} you picked.` : `${access.FEATURES[arg].label} is back to Manage Server only.`), arg), true;
    }
    if (action === 'reset') { setGuildConfig(guild.id, { botControlRoleId: null, access: {} }); done('who can do what reset'); return await show('control', noteGood('Reset. Only people with the Discord permission shown can use each feature.')), true; }
  }

  if (page === 'announce') {
    if (action === 'set') { const ch = interaction.channels.first(); const missing = missingIn(ch, guild); if (missing.length) return await show('announce', noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)), true; setGuildConfig(guild.id, { announceChannelId: ch.id }); done('announcement channel set', `→ #${ch.name}`); return await show('announce', noteGood(`Announcements go to ${ch}.`)), true; }
    if (action === 'clear') { setGuildConfig(guild.id, { announceChannelId: null }); done('announcement channel cleared'); return await show('announce', noteGood('Cleared.')), true; }
  }

  return false;
}

module.exports = { PAGES, GROUPS, VIEWS, handleInteraction, viewHome, viewControl, summary, checkPermissions, LOG_TYPES };