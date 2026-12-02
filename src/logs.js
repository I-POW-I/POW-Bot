/**
 * What the server logs, and what each log is made of.
 *
 * A log is on when a channel is chosen for it (src/guildConfig.js: logChannels). Some logs are made of several
 * kinds of event, and staff can switch each kind off. Message logs can also ignore chosen channels.
 *
 * Stored in the server's config:  logOff: ['roles', ...]  ·  logIgnoreChannelIds: [...]
 */

const { AuditLogEvent: A } = require('discord.js');
const { getGuildConfig, getEventLogChannel, getLogChannel } = require('./guildConfig');

const LOG_TYPES = [
  { key: 'voice',    label: 'Voice activity',        desc: 'Joins, leaves and moves in voice channels' },
  { key: 'messages', label: 'Message logs',          desc: 'Deleted and edited messages (text is kept 7 days so this works)' },
  { key: 'members',  label: 'Member join/leave',     desc: 'Detailed join and leave log (staff only)' },
  { key: 'verify',   label: 'Verification',          desc: 'Who passed or failed verification, and why (staff only)' },
  { key: 'server',   label: 'Server changes',        desc: 'Channels, roles, emoji, invites, threads, AutoMod, who did it' },
  { key: 'modlog',   label: 'Moderation actions',    desc: 'Cases: kicks, bans, timeouts, warnings' },
  { key: 'commands', label: 'Command & button logs', desc: 'Every command and button used' },
];

/** The kinds of event inside a log that staff can switch off. */
const EVENTS = {
  voice: [
    { key: 'vcJoin',   label: 'Joins',                   desc: 'Someone joins a voice channel' },
    { key: 'vcLeave',  label: 'Leaves',                  desc: 'Someone leaves, or is disconnected by a moderator' },
    { key: 'vcMove',   label: 'Moves',                   desc: 'Someone changes channel, or is moved by a moderator' },
    { key: 'vcMute',   label: 'Server mutes and deafens', desc: 'A moderator mutes or deafens someone' },
    { key: 'vcStream', label: 'Streams',                 desc: 'Someone starts or stops streaming' },
    { key: 'vcBot',    label: 'Bot dragged out',         desc: 'When someone drags this bot out of its channel' },
  ],
  messages: [
    { key: 'msgDelete', label: 'Deleted messages' },
    { key: 'msgEdit',   label: 'Edited messages' },
    { key: 'msgBulk',   label: 'Bulk deletes (purge)' },
  ],
  server: [
    { key: 'channels',  label: 'Channels',              desc: 'Created, deleted, renamed, permissions changed', actions: [A.ChannelCreate, A.ChannelDelete, A.ChannelUpdate, A.ChannelOverwriteCreate, A.ChannelOverwriteUpdate, A.ChannelOverwriteDelete] },
    { key: 'roles',     label: 'Roles',                 desc: 'Created, deleted, edited',                        actions: [A.RoleCreate, A.RoleDelete, A.RoleUpdate] },
    { key: 'memberroles', label: 'Member roles',        desc: 'Roles given to or taken from someone',            actions: [A.MemberRoleUpdate] },
    { key: 'nicknames', label: 'Nicknames',             desc: 'Nickname changes',                                actions: [A.MemberUpdate] },
    { key: 'emoji',     label: 'Emoji and stickers',    desc: 'Added, edited, removed',                          actions: [A.EmojiCreate, A.EmojiDelete, A.EmojiUpdate, A.StickerCreate, A.StickerDelete, A.StickerUpdate] },
    { key: 'invites',   label: 'Invites',               desc: 'Created and deleted',                             actions: [A.InviteCreate, A.InviteDelete] },
    { key: 'threads',   label: 'Threads',               desc: 'Created, deleted, changed',                       actions: [A.ThreadCreate, A.ThreadDelete, A.ThreadUpdate] },
    { key: 'webhooks',  label: 'Webhooks, bots and apps', desc: 'Added or removed',                              actions: [A.WebhookCreate, A.WebhookDelete, A.WebhookUpdate, A.BotAdd, A.IntegrationCreate, A.IntegrationDelete] },
    { key: 'server',    label: 'Server settings',       desc: 'Name, icon, verification level and so on',        actions: [A.GuildUpdate] },
    { key: 'automod',   label: 'AutoMod',               desc: "Discord's AutoMod rules changed or a message blocked", actions: [A.AutoModerationRuleCreate, A.AutoModerationRuleUpdate, A.AutoModerationRuleDelete, A.AutoModerationBlockMessage, A.AutoModerationFlagToChannel, A.AutoModerationUserCommunicationDisabled] },
    { key: 'stages',    label: 'Stages',                desc: 'Stage channels started, changed, ended',            actions: [A.StageInstanceCreate, A.StageInstanceUpdate, A.StageInstanceDelete] },
    { key: 'boosts',    label: 'Boosts',                desc: 'Someone boosts the server or stops',              actions: [] },
    { key: 'profile',   label: 'Names and avatars',     desc: 'A member changes their username or avatar (off until you switch it on)', actions: [] },
    { key: 'events',    label: 'Scheduled events',      desc: 'Created, changed, cancelled',                     actions: [A.GuildScheduledEventCreate, A.GuildScheduledEventUpdate, A.GuildScheduledEventDelete] },
  ],
};

// Everything else Discord records in the audit log that has no kind of its own above. One switch, off until a server wants it.
// (Bans, kicks and pruning are cases in the Moderation log, deleted messages are in the Message logs, voice moves are in the Voice log.)
const ELSEWHERE = new Set([A.MemberBanAdd, A.MemberBanRemove, A.MemberKick, A.MemberPrune, A.MessageDelete, A.MessageBulkDelete, A.MemberMove, A.MemberDisconnect]);
const coveredActions = new Set(EVENTS.server.flatMap(g => g.actions));
const OTHER_ACTIONS = Object.values(A).filter(v => typeof v === 'number' && !coveredActions.has(v) && !ELSEWHERE.has(v));
EVENTS.server.push({ key: 'other', label: 'Other changes', desc: 'Everything else Discord records: soundboard, onboarding, app permissions and more (off until you switch it on)', actions: OTHER_ACTIONS });
const prettyAction = (action) => String(Object.keys(A).find(k => A[k] === action) || 'Audit event').replace(/([a-z])([A-Z])/g, '$1 $2');

/** What Discord events are not logged on purpose, and why. */
const BY_DESIGN = [
  ['Who reacted to what', 'it would record what members like and read'],
  ['Typing', 'it says nothing useful and would be very noisy'],
  ['Status and activity changes', 'it follows what members do all day'],
  ['Messages in direct messages', 'the bot cannot see them, and should not'],
];

const off = (guildId) => new Set(getGuildConfig(guildId).logOff || []);

/** Is this kind of event being logged? (Everything is on until staff switch it off.) */
const enabled = (guildId, key) => !off(guildId).has(key);

/** Which group does an audit log action belong to? */
const groupOf = (action) => EVENTS.server.find(g => g.actions.includes(action))?.key || null;

const ignoredChannels = (guildId) => getGuildConfig(guildId).logIgnoreChannelIds || [];
const isIgnored = (guildId, channelId) => !!channelId && ignoredChannels(guildId).includes(channelId);

const ignoredRoles = (guildId) => getGuildConfig(guildId).logIgnoreRoleIds || [];
const ignoredUsers = (guildId) => getGuildConfig(guildId).logIgnoreUserIds || [];

/**
 * Is this author on the message logs' ignore lists? Checks the person (members and bots alike) and their roles.
 * `member` is optional: when it is missing the server's member cache is tried.
 */
function authorIgnored(guild, userId, member = null) {
  if (!guild || !userId) return false;
  if (ignoredUsers(guild.id).includes(userId)) return true;
  const roles = ignoredRoles(guild.id);
  if (!roles.length) return false;
  const m = member || guild.members?.cache?.get(userId);
  return !!m?.roles?.cache && roles.some(r => m.roles.cache.has(r));
}

/** Where server changes go: the Server changes log, and nowhere else. */
const serverLogChannel = (guildId) => getEventLogChannel(guildId, 'server');

/**
 * Once per server: server changes used to go to the Moderation log when no Server log was chosen, which was easy to miss.
 * Where that was happening, the Server log is now set to the same channel, so it shows in /setup > Logs and can be changed there.
 */
function clarify() {
  const { listGuildIds, setGuildConfig, setLogChannel } = require('./guildConfig');
  for (const id of listGuildIds()) {
    const c = getGuildConfig(id);
    if (!c.logsClarified) {
      if (c.logChannels?.modlog && !c.logChannels?.server) setLogChannel(id, 'server', c.logChannels.modlog);
      setGuildConfig(id, { logsClarified: true });
    }
    // verification results used to share the member join/leave log: they now have their own, set to the same channel until staff change it
    // username and avatar changes are personal, so that log starts switched off
    if (!c.profileLogOff) setGuildConfig(id, { logOff: [...new Set([...(c.logOff || []), 'profile'])], profileLogOff: true });
    // "other changes" is a catch-all for rarely used audit events: off until a server switches it on
    if (!c.otherLogOff) setGuildConfig(id, { logOff: [...new Set([...(getGuildConfig(id).logOff || []), 'other'])], otherLogOff: true });
    if (!c.verifyLogSplit) {
      if (c.logChannels?.members && !c.logChannels?.verify) setLogChannel(id, 'verify', c.logChannels.members);
      setGuildConfig(id, { verifyLogSplit: true });
    }
  }
}

/** Server changes can be sent to a channel of their own per kind (channels, roles, invites...). Unrouted kinds use the Server log. */
const routes = (guildId) => getGuildConfig(guildId).logRoutes || {};
const serverRoute = (guildId, group) => routes(guildId)[group] || serverLogChannel(guildId);

/**
 * The log audit: every log with its channel and the kinds that are off, so gaps are easy to see and fill.
 * Returns { rows: [{ type, channelId, kinds, off }], gaps: number } where gaps counts logs with no channel plus kinds that are off.
 */
function audit(guildId) {
  const rows = LOG_TYPES.map(type => {
    const kinds = EVENTS[type.key] || [];
    return { type, channelId: getLogChannel(guildId, type.key) || null, kinds, off: kinds.filter(k => !enabled(guildId, k.key)) };
  });
  return { rows, gaps: rows.filter(r => !r.channelId).length + rows.reduce((n, r) => n + r.off.length, 0) };
}

module.exports = { BY_DESIGN, prettyAction, audit, LOG_TYPES, EVENTS, enabled, off, groupOf, ignoredChannels, isIgnored, ignoredRoles, ignoredUsers, authorIgnored, serverLogChannel, clarify, routes, serverRoute };
