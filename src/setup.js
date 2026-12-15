/**
 * /setup — one interactive screen to configure the bot for a server.
 *
 * Pages: home (checklist) · panel · logs · welcome · verify · control · streamers · updates ·
 *        free · announce · check (permission doctor)
 *        (streamers, updates and free live in setupAlerts.js)
 *
 * Everything reads/writes the same guild config keys the rest of the bot already uses
 * (src/guildConfig.js), so existing features keep working. Only members with
 * Manage Server can use it, and so can a role given setup pages in Who can do what (src/featureAccess.js).
 * Every change is recorded with diagnostics.audit() (console, /owner audit, owner alerts).
 *
 * customIds: setup:<page>[:<action>[:<arg>]]
 */

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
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
const welcomeKit = require('./setupWelcome');
const protectKit = require('./setupProtect');
const logsKit = require('./setupLogs');
const displayKit = require('./setupDisplay');
const wrappedKit = require('./setupWrapped');
const levelsKit = require('./setupLevels');
const utilitiesKit = require('./setupUtilities');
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
const groupsKit = require('./setupGroups');
const builderKit = require('./setupBuilder');
const switchesKit = require('./setupSwitches');
const protectionKit = require('./setupProtection');
const botPermissions = require('./botPermissions');
const KITS = [levelsKit, utilitiesKit, alertsKit, leaderboardKit, checkpointKit, welcomeKit, protectKit, logsKit, displayKit, wrappedKit, rolesKit, tempVoiceKit, feedsKit, templatesKit, birthdaysKit, safetyKit, communityKit, wordingKit, onboardingKit, autoRoleKit, verifyLookKit, fixesKit, commandsKit, protectionKit, voiceKit, ticketsKit, applicationsKit, invitesKit, builderKit, switchesKit, groupsKit];                 // pages that live in their own files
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
  { value: 'onboarding', label: 'Discord Onboarding',       emoji: '🚪', desc: 'The questions and default channels new members see', group: 'members' },
  { value: 'control',   label: 'Who can do what',            emoji: '🛡️', desc: 'Roles that can run the bot, with Allowed and Not allowed options', group: 'bot' },
  { value: 'streamers', label: 'Streamer alerts',            emoji: '📺', desc: 'Twitch / Kick / YouTube live alerts', group: 'support' },
  { value: 'updates',   label: 'Game update alerts',         emoji: '🎮', desc: 'Patch notes: Steam, Minecraft, Riot, RSS', group: 'support' },
  { value: 'free',      label: 'Free game alerts',           emoji: '🎁', desc: 'Epic Games Store and Steam free games', group: 'support' },
  { value: 'leaderboard', label: 'Voice leaderboard',      emoji: '🏆', desc: 'Top voice time and optional role rewards', group: 'community' },
  { value: 'checkpoint', label: 'Security Check Point',    emoji: '🚧', desc: 'A trap channel that catches spam bots and hacked accounts', group: 'safety' },
  { value: 'raid',      label: 'Raid protection',           emoji: '🛑', desc: 'Join-burst detection, raid mode, account age gate', group: 'safety' },
  { value: 'automod',   label: 'AutoMod',                    emoji: '🤖', desc: 'Invites, scam links, spam, mentions, words, strikes', group: 'safety' },
  { value: 'roles',     label: 'Role menus',                 emoji: '🏷️', desc: 'Let members pick their own roles from a menu', group: 'members' },
  { value: 'tempvoice', label: 'Join to create',             emoji: '➕', desc: 'Members get their own voice room when they join a hub', group: 'community' },
  { value: 'birthdays', label: 'Birthdays',                  emoji: '🎂', desc: 'Birthday posts, who can add one, the role and the look', group: 'members' },
  { value: 'antinuke',  label: 'Anti-nuke',                  emoji: '🛡️', desc: 'Limits, snapshots, panic lockdown', group: 'safety' },
  { value: 'digest',    label: 'Staff digest',               emoji: '📋', desc: 'A weekly summary for staff', group: 'safety' },
  { value: 'feeds',     label: 'Feeds',                      emoji: '📰', desc: 'Reddit, RSS and YouTube posts in a channel', group: 'support' },
  { value: 'community', label: 'Community tools',           emoji: '🧩', desc: 'Suggestions, replies, scheduled posts, stat channels, events', group: null },
  { value: 'levels',    label: 'Levels',                     emoji: '📈', desc: 'xp, the rank card, level roles and the level leaderboard', group: 'community' },
  { value: 'starboard', label: 'Starboard',                  emoji: '⭐', desc: 'Copy well-liked messages to a showcase channel', group: 'community' },
  { value: 'counting',  label: 'Counting game',              emoji: '🔢', desc: 'A channel where everyone counts up together', group: 'community' },
  { value: 'sticky',    label: 'Sticky messages',            emoji: '📌', desc: 'A message the bot keeps at the bottom of a channel', group: 'community' },
  { value: 'afk',       label: 'AFK notes',                  emoji: '💤', desc: 'The /afk command and replies when someone is mentioned', group: 'community' },
  { value: 'wrapped',   label: 'Wrapped',                    emoji: '🎊', desc: 'Message counting and the December Server Wrapped post', group: 'community' },
  { value: 'display',   label: 'Display',                    emoji: '🎨', desc: 'Images or embeds, accent colour, time zone and clock', group: 'bot' },
  { value: 'announce',  label: 'Announcements',              emoji: '📣', desc: 'Where bot news and changelogs are posted', group: 'bot' },
  { value: 'suggest',   label: 'Suggestions',                emoji: '💡', desc: 'A channel where members post ideas and vote', group: 'community' },
  { value: 'replies',   label: 'Custom replies',             emoji: '💬', desc: 'Your own commands and keyword replies', group: 'community' },
  { value: 'autopost',  label: 'Scheduled posts',            emoji: '📣', desc: 'Announcements once, daily, weekly or monthly', group: 'community' },
  { value: 'statchan',  label: 'Stat channels',              emoji: '📊', desc: 'Channels that show member counts and more', group: 'community' },
  { value: 'events',    label: 'Events',                     emoji: '📅', desc: 'Where event reminders are posted', group: 'community' },
  { value: 'builder',   label: 'Message builder',            emoji: '✏️', desc: 'Design your own messages with buttons and post them', group: 'community' },
  { value: 'invites',   label: 'Invite tracking',                    emoji: '💌', desc: 'Who invited whom, invite counts, rewards and personal links', group: 'members' },
  { value: 'tickets',   label: 'Tickets',                    emoji: '🎫', desc: 'Ticket panels, private channels, transcripts, ratings', group: 'support' },
  { value: 'applications', label: 'Applications',            emoji: '📝', desc: 'Staff and role applications, reviewed by your team', group: 'support' },
  { value: 'switches',  label: 'Switchboard',                emoji: '🎚️', desc: 'Every feature on one page: switch it on or off', group: 'bot' },
  { value: 'check',     label: 'Permission check',           emoji: '🔍', desc: 'What the bot is missing, and how to fix it', group: 'bot' },
  { value: 'protection', label: 'Protection levels',         emoji: '🧱', desc: 'Pick how strict the safety settings are in one go', group: 'safety' },
  { value: 'fixes',     label: 'Fix guides',                 emoji: '🧰', desc: 'Step by step help for common problems', group: 'bot' },
  { value: 'templates', label: 'Templates',                  emoji: '📋', desc: 'Save, share, search and add layouts of roles and channels', group: 'bot' },
  { value: 'discord',   label: 'Discord settings check',     emoji: '🔗', desc: 'What Discord already does that overlaps with the bot', group: 'bot' },
  { value: 'commands',  label: 'Command rules',              emoji: '⌨️', desc: 'Which commands people can use, and cooldowns', group: 'bot' },
];

/** The menus on the setup home: one per group, so every section is one pick away. A page with no group (the old Community tools hub) is only used for the checklist. */
const GROUPS = [
  { id: 'members',   label: 'Members & roles',        emoji: '👋' },
  { id: 'safety',    label: 'Safety & moderation',    emoji: '🛡️' },
  { id: 'community', label: 'Community & voice',      emoji: '💬' },
  { id: 'support',   label: 'Tickets, applications & alerts', emoji: '🎫' },
  { id: 'bot',       label: 'Bot settings'            , emoji: '⚙️' },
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
  const apSet = require('./applications').settings(guild.id), apPosted = apSet.panels.filter(p => p.messageId).length, apDone = apSet.on && require('./applications').isReady(guild, apSet);
  const logsSet   = LOG_TYPES.filter(t => getLogChannel(guild.id, t.key)).length;

  return [
    { key: 'panel',   core: false, done: exists(c.panelChannelId),                 text: c.panelChannelId ? chan(c.panelChannelId) : 'Off. A live panel for voice stats and the bot\'s join, move and leave buttons' },
    { key: 'logs',    core: true,  done: logsSet > 0,                              text: logsSet ? `${logsSet} of ${LOG_TYPES.length} log channels set` : 'Nothing is logged yet' },
    { key: 'welcome', core: true,  done: exists(c.welcomeChannelId),               text: c.welcomeChannelId ? (c.welcomeEnabled !== false ? `Posting to ${chan(c.welcomeChannelId)}` : `${chan(c.welcomeChannelId)} · welcome posts are off`) : 'Choose a welcome channel' },
    { key: 'autorole', core: false, done: ((c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id))).length > 0, text: (c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id)).length ? `${(c.welcomeRoleIds || []).filter(id => guild.roles.cache.has(id)).map(role).join(' ')} · ${require('./welcome').WHEN[require('./welcome').whenOf(c)].label.toLowerCase()}${vs.roleId ? ' · not given while verification is on' : ''}` : 'None. Give every new member a role, like Member' },
    { key: 'verify',  core: false, done: !!(vs.roleId && vs.messageId),            text: !vs.roleId ? 'Off. Optional: Discord\'s own rules screening and onboarding can do this job' : !vs.messageId ? 'Role set — post the verification message' : `${role(vs.roleId)} · ${vs.mode === 'captcha' ? 'human check' : 'button'}` },
    { key: 'onboarding', core: false, done: !!require('./discordOnboarding').lastSeen(guild)?.enabled, text: (() => { const o = require('./discordOnboarding').lastSeen(guild); return o ? `Discord's onboarding ${o.enabled ? 'on' : 'off'} · ${o.questions} question${o.questions === 1 ? '' : 's'}` : 'Open it to see Discord\'s onboarding and edit its questions'; })() },
    { key: 'control', core: false, done: require('./featureAccess').groupsOf(guild.id).length > 0, text: require('./featureAccess').groupsOf(guild.id).length ? `${require('./featureAccess').groupsOf(guild.id).length} role group${require('./featureAccess').groupsOf(guild.id).length === 1 ? '' : 's'}` : 'None. People with Manage Server can use everything. Add roles with their own Allowed and Not allowed options' },
    { key: 'streamers', core: false, done: streamers > 0,                          text: streamers ? `${streamers} streamer(s) watched` : 'None yet' },
    { key: 'updates', core: false, done: games > 0,                                text: games ? `${games} game(s) watched` : 'None yet' },
    { key: 'free',    core: false, done: free > 0,                                 text: free ? `${free} on` : 'Off' },
    { key: 'leaderboard', core: false, done: lbs.rewards,                        text: lbs.rewards ? `Rewards on · ${lbs.tiers.length} tiers` : 'Leaderboard on · rewards off' },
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
    else if (id === vs.roleId && require('./roleGuard').powerful(r).length && !verification.confirmedRisky(guild.id, r)) problems.push(`**${label}** (${r}) — it has permissions I never hand out (${require('./roleGuard').powerful(r).join(', ')}), so verification cannot give it. Switch them off on the role, or pick it again in Verification.`);
    else good.push(`${label} (${r})`);
  };
  roleCheck(vs.roleId, 'Verified role');
  roleCheck(vs.unverifiedRoleId, 'Unverified role');
  for (const g of require('./featureAccess').groupsOf(guild.id)) {
    const gone = g.roles.filter(r => !guild.roles.cache.has(r));
    if (gone.length) problems.push(`**${g.name}** (Who can do what) — ${gone.length === 1 ? 'a role was' : `${gone.length} roles were`} deleted. Open the page and pick again.`);
  }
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

async function viewHome(guild, note, allowed = null) {
  const hidden = (key) => key === 'feeds' && !require('./globalConfig').featureEnabled('feeds', guild.id);   // a page the bot owner has not switched on for this server is not offered
  const items = (await summary(guild)).filter(i => !hidden(i.key));
  const core = items.filter(i => i.core), optional = items.filter(i => !i.core);
  const label = (i) => PAGES.find(p => p.value === i.key).label;
  const coreLine = (i, n) => `${n}. ${i.done ? '✅' : '⚠️'} **${label(i)}** — ${i.text}`;
  const coreDone = core.filter(i => i.done).length;
  const optDone = optional.filter(i => i.done), optTodo = optional.length - optDone.length;
  const features = require('./features'), switchedOff = features.offFor(guild.id).map(features.label);

  const embed = new EmbedBuilder()
    .setColor(coreDone === core.length ? GREEN : AMBER)
    .setTitle(`Setup — ${guild.name}`)
    .setDescription([note,
      switchedOff.length ? `🔒 **Switched off by the bot owner for this server:** ${switchedOff.join(', ')}. Settings stay saved, but these do nothing until they are switched back on.` : null,
      `**Start here** — ${coreDone} of ${core.length} steps done${coreDone === core.length ? '. Then look at the Permission check.' : ''}`,
      [...core.map((i, n) => coreLine(i, n + 1)), `${core.length + 1}. 🔍 **Permission check** — see what I am missing and how to fix it (Bot settings menu)`].join('\n'),
      coreDone === 0 ? '_Everything saves the moment you pick it. Keep my role near the top of the role list so I can manage roles and members._' : null,
    ].filter(Boolean).join('\n\n'))
    .addFields(
      ...(optDone.length ? chunk(optDone.map(i => `✅ **${label(i)}** — ${i.text}`)).map((value, n) => ({ name: n === 0 ? `Set up so far (${optDone.length})` : 'Set up so far (continued)', value })) : []),
      { name: 'Optional tools', value: optTodo ? `${optTodo} more optional tool${optTodo === 1 ? '' : 's'} you have not set up. Open a menu below to browse them. Nothing there is required.` : 'Every optional tool is set up.' },
    )
    .setFooter({ text: 'Pick a section below · changes save instantly' });

  const menus = GROUPS.map(g => ({ g, pages: PAGES.filter(p => p.group === g.id && !hidden(p.value) && (!allowed || allowed.includes(p.value))) })).filter(m => m.pages.length)   // a role that is only given some pages sees only those
    .map(({ g, pages }) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`setup:home:go:${g.id}`).setPlaceholder(`${g.emoji} ${g.label}…`)
      .addOptions(pages.map(p => ({ label: p.label, value: p.value, description: p.desc.slice(0, 100), emoji: p.emoji })))));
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
    new ButtonBuilder().setCustomId('setup:check:notify').setLabel(`Owner message: turn ${notify ? 'off' : 'on'}`).setStyle(notify ? ButtonStyle.Secondary : ButtonStyle.Success),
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
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('setup:panel:refresh').setLabel('Change refresh').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('setup:panelstyle').setLabel('Buttons and look').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('setup:extras').setLabel('Other calls…').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('setup:panel:pin').setLabel(`Pin it: ${c.panelPin ? 'On' : 'Off'}`).setStyle(c.panelPin ? ButtonStyle.Success : ButtonStyle.Secondary)),
      bar({ help: 'panel', back: ['home', 'Back'] })],
  };
}

/** Asked before the Verified role is saved when it has mild but powerful permissions. */
function viewRiskConfirm(guild, picked, names) {
  const embed = screen({ section: 'Verification', title: 'This role has extra permissions', state: null,
    intro: `${picked} has: **${names.join(', ')}**.\n\nEveryone who gets verified would have ${names.length === 1 ? 'it' : 'them'}, including a raider who passes the check. For example, "Mention @everyone, @here and All Roles" lets them ping the whole server.\n\nThe safer way is to switch ${names.length === 1 ? 'it' : 'them'} off on the role in Server Settings > Roles > Permissions, then pick it again.\n\nOnly an Administrator can accept this. If you change the role's permissions later, I ask again.`,
    fields: [['Role', `${picked}`], ['Permissions', names.join(', ')]] });
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`setup:verify:riskok:${picked.id}`).setLabel('Use it anyway').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('setup:verify').setLabel('Pick another role').setStyle(ButtonStyle.Secondary))] };
}

const ENTRY_LABELS = { form: 'The code is typed in a form window', dm: 'The code is typed in a direct message to the bot', channel: 'The code is typed as a message in the verification channel' };

function viewVerify(guild, note) {
  const s = verification.settings(guild.id);
  const membersLog = getLogChannel(guild.id, 'verify');
  const embedV = screen({ section: 'Verification', title: 'Verification', state: !s.roleId ? 'off' : s.messageId ? 'on' : 'setup', note,
    intro: 'Only what Discord shows about an account is used (age, badges, avatar). No emails, IPs or locations are collected.',
    fields: [
      ['Verified role', role(s.roleId)], ['Unverified role', `${role(s.unverifiedRoleId)} (given on join, removed when verified)`],
      ['Method', s.mode === 'captcha' ? `Human check (type the code in a picture)\n${ENTRY_LABELS[s.entry]}` : 'One-click button'],
      ...(verification.entryProblems(guild).length ? [['⚠️ Code typed in the channel', verification.entryProblems(guild).join('\n')]] : []),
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
        new ButtonBuilder().setCustomId('setup:verify:rules').setLabel('Method and rules').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('setup:verify:dm').setLabel(`DM prompt: turn ${s.dmOnJoin ? 'off' : 'on'}`).setStyle(s.dmOnJoin ? ButtonStyle.Secondary : ButtonStyle.Success),
        new ButtonBuilder().setCustomId('setup:verify:staffbtn').setLabel(`Staff buttons: turn ${s.staffButtons ? 'off' : 'on'}`).setStyle(s.staffButtons ? ButtonStyle.Secondary : ButtonStyle.Success),
        new ButtonBuilder().setCustomId('setup:verifylook').setLabel('Look and wording…').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('setup:verify:mkroles').setLabel('Make the roles for me').setStyle(ButtonStyle.Success).setDisabled(!!(s.roleId && s.unverifiedRoleId)),
      ),
      bar({ extra: [new ButtonBuilder().setCustomId('setup:verify:refresh').setLabel('Refresh the posted message').setStyle(ButtonStyle.Success).setDisabled(!s.channelId),
                    new ButtonBuilder().setCustomId('setup:verify:reset').setLabel('Reset verification').setStyle(ButtonStyle.Danger).setDisabled(!s.roleId && !s.unverifiedRoleId && !s.messageId)], help: 'verify', back: ['home', 'Back'] }),
    ],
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

helpFor('panel', 'The live voice panel members use to make the bot join or leave and to look up voice stats. Pick a channel to post it there; an old panel is replaced.\n\nChange refresh decides whether it edits itself in place every minute or is deleted and posted again every few minutes. Buttons and look opens the button and style options. Other calls adds extra panels under it that list the calls going on in the rest of the server.');
helpFor('verify', 'Pick the role members get when verified and, if you like, an unverified role they get on join. Choose the method (one-click button or a human check), then post the verification message.\n\nMethod and rules also chooses where the human check code is typed: in a form window, in a direct message to the bot, or as a message in the verification channel (members need to be allowed to write there, and I delete what they type). If their DMs are closed, the form is used. It sets a minimum account age and auto-removal of members who never verify too. Refresh the posted message updates it in place, or posts it again if it was deleted. Staff buttons add Approve and Kick to the staff log. Reset verification puts everything back to nothing set, off.');
helpFor('announce', 'Where bot news is posted: changelogs, maintenance notices and important updates. These are rare. If no channel is set, the bot falls back to the panel or system channel.\n\nReset to default clears the channel.');
helpFor('check', 'Checks that I have what I need to do everything you have set up, and lists what to fix. Check again runs it again after you change something.\n\nOwner message decides whether the server owner is messaged (once a day per problem) when I am refused somewhere.');
/** One screen listing what Discord's own settings already do on the pages where the bot overlaps with them. Read-only. */
async function viewDiscord(guild, note) {
  const ds = require('./discordStatus'), lines = await ds.all(guild);
  const onb = await require('./discordOnboarding').summaryLine(guild).catch(() => null);
  const fields = [...lines.map(l => [l.title, l.text]), ...(onb?.line ? [['Discord Onboarding', onb.line]] : [])];
  const embed = screen({ section: 'Discord settings check', title: 'Discord settings check', state: null, note,
    intro: 'The bot and Discord have some features in common. This shows what Discord already does, so you do not do the same job twice. It only reads. Nothing here changes Discord.',
    fields });
  return { embeds: [embed], components: [bar({ back: ['home', 'Back'] })] };
}

const VIEWS = { home: viewHome, panel: viewPanel, verify: viewVerify, announce: viewAnnounce, check: viewCheck, discord: viewDiscord };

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


/** The method and the two rules, as dropdowns with plain choices. */
function viewVerifyRules(guild, note) {
  const s = verification.settings(guild.id);
  const ageOpts = [0, 1, 3, 7, 14, 30, 90], kickOpts = [0, 10, 30, 60, 360, 1440, 4320, 10080];
  const ageLabel = (d) => (d ? `${d} day${d === 1 ? '' : 's'}` : 'Off, any age'), kickLabel = (m) => (!m ? 'Off, never remove' : m < 60 ? `${m} minutes` : m < 1440 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m / 1440} day${m === 1440 ? '' : 's'}`);
  const withNow = (list, now) => [...new Set([...list, now])].sort((a, b) => a - b).slice(0, 25);
  const menu = (id, ph, items) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(ph).addOptions(items));
  return {
    embeds: [screen({ section: 'Verification', title: 'Method and rules', state: null, note, intro: 'How members prove they are real, the youngest account that may verify, and how long an unverified member can stay.',
      fields: [['Method', s.mode === 'captcha' ? 'Human check: type the code in a picture' : 'One-click button'], ['Where the code is typed', s.mode === 'captcha' ? ENTRY_LABELS[s.entry] : 'Only used by the human check'], ...(verification.entryProblems(guild).length ? [['⚠️ Check this', verification.entryProblems(guild).join('\n')]] : []), ['Youngest account that may verify', ageLabel(s.minAgeDays)], ['Remove members who never verify after', kickLabel(s.kickMinutes)]] })],
    components: [
      menu('setup:verify:vmode', 'How do members verify?', [{ label: 'One-click button', value: 'button', description: 'Press a button to get the role', default: s.mode !== 'captcha' }, { label: 'Human check', value: 'captcha', description: 'Type the code shown in a picture', default: s.mode === 'captcha' }]),
      menu('setup:verify:ventry', 'Where is the code typed? (human check)', [
        { label: 'In a form window', value: 'form', description: 'They press Enter code and a window opens', default: s.entry === 'form' },
        { label: 'In a direct message', value: 'dm', description: 'I send the picture to their DMs; the form is used if DMs are closed', default: s.entry === 'dm' },
        { label: 'In the verification channel', value: 'channel', description: 'They type it as a message there; I delete it', default: s.entry === 'channel' }]),
      menu('setup:verify:vage', 'Youngest account that may verify', withNow(ageOpts, s.minAgeDays).map(d => ({ label: ageLabel(d), value: String(d), default: d === s.minAgeDays }))),
      menu('setup:verify:vkick', 'Remove members who never verify after…', withNow(kickOpts, s.kickMinutes).map(m => ({ label: kickLabel(m), value: String(m), default: m === s.kickMinutes }))),
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('setup:verify').setLabel('Back').setStyle(ButtonStyle.Secondary)),
    ],
  };
}

/** Returns true if the interaction belonged to /setup. */
async function handleInteraction(interaction, client) {
  const id = interaction.customId;
  if (!id || !id.startsWith('setup:')) return false;

  const { guild } = interaction;
  if (!guild) { await interaction.reply({ content: 'Use `/setup` inside a server.', flags: ephemeral }); return true; }
  const [, page, action, arg] = id.split(':');
  if (page === 'mk') return await require('./channelMakers').handle(interaction);   // the "Make #name for me" buttons (src/channelMakers.js)
  const access = require('./featureAccess');
  if (!access.setupAllowed(interaction, page === 'home' && action === 'go' ? interaction.values?.[0] : page)) {
    await interaction.reply({ content: 'You need the **Manage Server** permission, or a bot manager role that allows this part of setup.', flags: ephemeral });
    return true;
  }

  if (await require('./pickGuard').refuse(interaction)) return true;   // a channel the person cannot see is never accepted by any setup page

  const by = interaction.user;
  if (action === 'help' && HELP.has(page)) return await interaction.reply({ embeds: [helpEmbed(page, (PAGES.find(p => p.value === page) || {}).label)], flags: ephemeral }), true;   // the Help button on any page
  const done = (a, details) => audit({ action: `Setup: ${a}`, actor: by, guild, details });
  const show = async (name, ...args) => respond(interaction, await (kitFor(name) ? kitFor(name).VIEWS[name](guild, by, ...args) : name === 'home' ? viewHome(guild, args[0], access.setupPagesFor(interaction)) : VIEWS[name](guild, ...args)));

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
  if (page === 'discord') return await show('discord'), true;
  if (action === 'sw') return await show(page, await require('./setupSwitches').togglePage(guild, by, page)), true;   // the On/Off button on a page that has a single switch
  if (kitFor(page)) return await kitFor(page).handle(interaction, { guild, by, client, page, action, arg }), true;
  if (['panel', 'verify', 'announce'].includes(page) && !action) return await show(page), true;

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
      const mild = action === 'role' && picked.id !== guild.id && !picked.managed ? require('./roleGuard').confirmable(picked) : null;   // only mild permissions: the administrator may accept them after a confirm
      if (mild && refused && !/above my own role/.test(refused)) return await respond(interaction, viewRiskConfirm(guild, picked, mild)), true;
      if (picked.id === guild.id || picked.managed || (refused && !/above my own role/.test(refused))) return await show('verify', noteBad(refused || 'Pick a normal role (not @everyone or a bot role).')), true;
      const editable = picked.editable && guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles);
      if (action === 'role') setGuildConfig(guild.id, { verifyRoleId: picked.id, ...(s.enabledAt ? {} : { verifyEnabledAt: Date.now() }) });
      else setGuildConfig(guild.id, { unverifiedRoleId: picked.id });
      done(action === 'role' ? 'verified role set' : 'unverified role set', `→ @${picked.name}`);
      return await show('verify', editable ? noteGood(`${picked} saved.`) : noteBad(`${picked} saved, but I can't manage it yet — move my role above it (see Permission check).`)), true;
    }
    if (action === 'riskok') {
      const guard = require('./roleGuard'), picked = guild.roles.cache.get(arg);
      const mayAccept = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) || guild.ownerId === by.id;
      if (!mayAccept) return await show('verify', noteBad('Only a server Administrator can accept this.')), true;
      if (!picked || !guard.confirmable(picked)) return await show('verify', noteBad('That role changed or no longer exists. Pick it again.')), true;
      setGuildConfig(guild.id, { verifyRoleId: picked.id, verifyRiskOk: `${picked.id}:${guard.fingerprint(picked)}`, ...(s.enabledAt ? {} : { verifyEnabledAt: Date.now() }) });
      done('verified role set with a risky permission accepted', `→ @${picked.name} (${guard.confirmable(picked).join(', ')})`);
      return await show('verify', noteGood(`${picked} saved. Everyone who verifies gets ${guard.confirmable(picked).join(', ')}. If you change the role's permissions later, I ask again.`)), true;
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
      setGuildConfig(guild.id, { verifyRoleId: null, unverifiedRoleId: null, verifyEnabledAt: null, verifyMode: null, verifyEntry: null, verifyMinAccountDays: null, verifyKickMinutes: null, verifyDmOnJoin: null, raidThreshold: null, verifyStaffButtons: null, verifyChannelId: null, verifyMessageId: null, verifyButtonLabel: null, verifyButtonStyle: null, verifyColour: null });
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
    if (action === 'rules') return await respond(interaction, viewVerifyRules(guild)), true;
    if (action === 'ventry') {
      await interaction.deferUpdate(); const v = interaction.values[0];
      if (verification.ENTRIES.includes(v)) { setGuildConfig(guild.id, { verifyEntry: v }); done('verification code entry changed', v); }
      const problems = verification.entryProblems(guild);
      return await respond(interaction, viewVerifyRules(guild, problems.length ? noteBad(`Saved, but check this:\n${problems.join('\n')}`) : noteGood(s.mode === 'captcha' ? 'Saved.' : 'Saved. It is used once the method is **Human check**.'))), true;
    }
    if (action === 'refresh') {
      await interaction.deferUpdate();
      if (!s.channelId) return await show('verify', noteBad('The message is not posted yet. Pick a channel under **Post the verification message in…**.')), true;
      if (await verification.updatePrompt(guild)) { done('verification message refreshed'); return await show('verify', noteGood('The posted message is updated.')), true; }
      const channel = await guild.channels.fetch(s.channelId).catch(() => null);   // the message was deleted: post it again in the same channel
      if (!channel) return await show('verify', noteBad('The channel is gone. Pick it again under **Post the verification message in…**.')), true;
      try { await verification.postPrompt(channel); } catch (err) { return await show('verify', noteBad(`Discord refused the message: ${String(err.message || err).slice(0, 150)}`)), true; }
      done('verification message posted again'); return await show('verify', noteGood(`The old message was gone, so I posted it again in ${channel}.`)), true;
    }
    if (action === 'vmode' || action === 'vage' || action === 'vkick') {
      await interaction.deferUpdate(); const v = interaction.values[0];
      if (action === 'vmode' && ['button', 'captcha'].includes(v)) { setGuildConfig(guild.id, { verifyMode: v }); done('verification method changed', v === 'captcha' ? 'human check' : 'button'); }
      if (action === 'vage' && /^\d+$/.test(v) && +v <= 365) { setGuildConfig(guild.id, { verifyMinAccountDays: +v }); done('verification rules changed', `min age ${v}d`); }
      if (action === 'vkick' && /^\d+$/.test(v) && (+v === 0 || (+v >= 10 && +v <= 10080))) { setGuildConfig(guild.id, { verifyKickMinutes: +v, ...(+v > 0 && !s.kickMinutes ? { verifyEnabledAt: Date.now() } : {}) }); done('verification rules changed', `auto-remove ${v ? v + ' min' : 'off'}`); }
      return await respond(interaction, viewVerifyRules(guild, noteGood(action === 'vkick' && +v > 0 ? 'Saved. Auto-remove only applies to members who join from now on.' : 'Saved.'))), true;
    }
    if (action === 'mkroles') {
      await interaction.deferUpdate();
      if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return await show('verify', noteBad('I need the **Manage Roles** permission to make roles.')), true;
      const made = [], patchCfg = {};
      try {
        if (!s.roleId) { const r = await guild.roles.create({ name: 'Verified', permissions: [], mentionable: false, hoist: false, reason: 'Verification: made from /setup' }); patchCfg.verifyRoleId = r.id; if (!s.enabledAt) patchCfg.verifyEnabledAt = Date.now(); made.push(r); }
        if (!s.unverifiedRoleId) { const r = await guild.roles.create({ name: 'Unverified', permissions: [], mentionable: false, hoist: false, reason: 'Verification: made from /setup' }); patchCfg.unverifiedRoleId = r.id; made.push(r); }
      } catch (err) { return await show('verify', noteBad(`I could not make the role: ${String(err.message || err).slice(0, 150)}`)), true; }
      setGuildConfig(guild.id, patchCfg); done('verification roles made', made.map(r => `@${r.name}`).join(', '));
      return await show('verify', noteGood(`Made ${made.join(' and ')} with no permissions. Next, let **Verified** see the channels you want members to reach, and keep them hidden from **Unverified**.`)), true;
    }
  }

  if (page === 'announce') {
    if (action === 'set') { const ch = interaction.channels.first(); const missing = missingIn(ch, guild); if (missing.length) return await show('announce', noteBad(`I can't post in ${ch}: missing **${missing.join(', ')}**.`)), true; setGuildConfig(guild.id, { announceChannelId: ch.id }); done('announcement channel set', `→ #${ch.name}`); return await show('announce', noteGood(`Announcements go to ${ch}.`)), true; }
    if (action === 'clear') { setGuildConfig(guild.id, { announceChannelId: null }); done('announcement channel cleared'); return await show('announce', noteGood('Cleared.')), true; }
  }

  return false;
}

module.exports = { PAGES, GROUPS, VIEWS, handleInteraction, viewHome, summary, checkPermissions, LOG_TYPES };