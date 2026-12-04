/**
 * What the server logs, and what each log is made of.
 *
 * A log is on when a channel is chosen for it (src/guildConfig.js: logChannels). Every log is made of kinds of event,
 * and staff can switch each kind off or send it to a channel of its own.
 *
 * Every entry passes through dest(): it says where an entry goes, or null when it should not be written. It checks, in order:
 * the kind is on, it has a channel, who caused it is allowed (members, staff, other bots, this bot), and the person,
 * their roles or the channel are not on the ignore lists.
 *
 * Stored in the server's config:  logOff: ['roles', ...]  ·  logRoutes: { kind: channelId }  ·  logWhoOff: ['bots', ...]
 *                                 logIgnoreChannelIds / logIgnoreRoleIds / logIgnoreUserIds  ·  logOffBefore (for Undo)
 * Stored for the whole bot (the owner): globalConfig logLocks { all, guilds: { id: true } }
 */

const { AuditLogEvent: A } = require('discord.js');
const { getGuildConfig, getEventLogChannel, getLogChannel } = require('./guildConfig');

const LOG_TYPES = [
  { key: 'voice',    label: 'Voice activity',        desc: 'Joins, leaves and moves in voice channels' },
  { key: 'messages', label: 'Message logs',          desc: 'Deleted and edited messages (text is kept 7 days so this works)' },
  { key: 'members',  label: 'Member join/leave',     desc: 'Leaves, kicks and bans, with how long they stayed and why they were removed (staff only)' },
  { key: 'verify',   label: 'Verification',          desc: 'Who passed or failed verification, and why (staff only)' },
  { key: 'server',   label: 'Server changes',        desc: 'Channels, roles, emoji, invites, threads, AutoMod, who did it' },
  { key: 'modlog',   label: 'Moderation actions',    desc: 'Cases: kicks, bans, timeouts, warnings' },
  { key: 'commands', label: 'Command & button logs', desc: 'Every command and button used' },
  { key: 'protect',  label: 'Bot protection',        desc: "What the bot's own protection did: Do not post catches, message filters, raid and anti-nuke alerts" },
];

/** The kinds of event inside a log that staff can switch off. */
const EVENTS = {
  voice: [
    { key: 'vcJoin',        label: 'Joins',                     desc: 'Someone joins a voice channel' },
    { key: 'vcLeave',       label: 'Leaves',                    desc: 'Someone leaves a voice channel, with how long they were in' },
    { key: 'vcKick',        label: 'Disconnected by a moderator', desc: 'A moderator disconnects someone from voice' },
    { key: 'vcMove',        label: 'Moves',                     desc: 'Someone changes voice channel themselves' },
    { key: 'vcModMove',     label: 'Moved by a moderator',      desc: 'A moderator drags someone to another channel' },
    { key: 'vcMute',        label: 'Server mutes',              desc: 'A moderator server-mutes or unmutes someone' },
    { key: 'vcDeafen',      label: 'Server deafens',            desc: 'A moderator server-deafens or undeafens someone' },
    { key: 'vcStreamStart', label: 'Stream started',            desc: 'Someone starts streaming or sharing their screen' },
    { key: 'vcStreamStop',  label: 'Stream stopped',            desc: 'Someone stops streaming, with how long they streamed' },
    { key: 'vcBot',         label: 'Bot dragged out',           desc: 'When someone drags this bot out of its channel' },
  ],
  messages: [
    { key: 'msgDelete', label: 'Deleted messages',      desc: 'A message is deleted, with its text and who deleted it' },
    { key: 'msgEdit',   label: 'Edited messages',       desc: 'A message is edited, before and after' },
    { key: 'msgBulk',   label: 'Bulk deletes (purge)',  desc: 'Many messages deleted at once, with a transcript file' },
  ],
  members: [
    { key: 'memberLeave', label: 'Leaves',  desc: 'Someone leaves, with how long they stayed and their roles' },
    { key: 'memberKick',    label: 'Kicked',     desc: 'Someone is kicked by staff or the bot, with who did it and why' },
    { key: 'memberBan',     label: 'Banned',     desc: 'Someone is banned by staff or the bot, with who did it and why' },
    { key: 'memberSoftban', label: 'Softbanned', desc: 'Someone is banned and unbanned at once to clear their messages, with who did it and why' },
  ],
  verify: [
    { key: 'verifyJoin', label: 'New members',             desc: 'Someone joins and is checked, with their risk flags' },
    { key: 'verifyPass', label: 'Passed',                  desc: 'Someone is verified, and how' },
    { key: 'verifyFail', label: 'Failed, held or removed', desc: 'Too many wrong codes, account too new, removed for not verifying' },
    { key: 'verifyRaid', label: 'Raid warnings',           desc: 'Many members joined in one minute' },
  ],
  modlog: [
    { key: 'caseBan',       label: 'Bans',            desc: 'A member is banned' },
    { key: 'caseSoftban',   label: 'Softbans',        desc: 'Banned and unbanned at once to clear their messages' },
    { key: 'caseUnban',     label: 'Unbans',          desc: 'A ban is removed' },
    { key: 'caseKick',      label: 'Kicks',           desc: 'A member is kicked' },
    { key: 'caseTimeout',   label: 'Timeouts',        desc: 'A member is timed out' },
    { key: 'caseUntimeout', label: 'Timeouts removed', desc: 'A timeout is lifted early' },
    { key: 'caseWarn',      label: 'Warnings',        desc: 'A member is warned' },
    { key: 'caseOther',     label: 'Channel locks and slowmode', desc: 'A channel is locked, unlocked or put on slowmode' },
  ],
  protect: [
    { key: 'botTrap',    label: 'Do not post catches',   desc: 'Someone posts in the Do not post channel and is dealt with' },
    { key: 'botAutomod', label: 'Message filter actions', desc: "The bot's own filters (spam, links, caps, invites) deleted or punished something" },
    { key: 'botRaid',    label: 'Raid protection',       desc: 'Raid mode switched on or off, and members removed by it' },
    { key: 'botNuke',    label: 'Anti-nuke alerts',      desc: 'Someone deleted or changed too much too fast, and what the bot did about it' },
  ],
  commands: [
    { key: 'cmdSlash',  label: 'Commands used',   desc: 'Every slash command, with its options and who used it' },
    { key: 'cmdButton', label: 'Buttons pressed', desc: "Every press of one of this bot's buttons" },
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
    { key: 'botOwn',    label: "This bot's own changes", desc: 'Stat channel names, temporary voice rooms made and deleted (off until you switch it on)', actions: [] },
    { key: 'events',    label: 'Scheduled events',      desc: 'Created, changed, cancelled',                     actions: [A.GuildScheduledEventCreate, A.GuildScheduledEventUpdate, A.GuildScheduledEventDelete] },
  ],
};

// Everything else Discord records in the audit log that has no kind of its own above. One switch, off until a server wants it.
// (Bans, kicks and pruning are cases in the Moderation log, deleted messages are in the Message logs, voice moves are in the Voice log.)
const ELSEWHERE = new Set([A.MemberBanAdd, A.MemberBanRemove, A.MemberKick, A.MemberPrune, A.MessageDelete, A.MessageBulkDelete, A.MemberMove, A.MemberDisconnect]);
const coveredActions = new Set(EVENTS.server.flatMap(g => g.actions));
const OTHER_ACTIONS = Object.values(A).filter(v => typeof v === 'number' && !coveredActions.has(v) && !ELSEWHERE.has(v));
EVENTS.server.push({ key: 'other', label: 'Other changes', desc: 'Rare Discord actions: soundboard, onboarding, app permissions and more (off until switched on)', actions: OTHER_ACTIONS });

/**
 * What happens if a kind is switched off. Shown on the setup page, before and after a change, so nobody switches something off without knowing.
 */
const OFF = {
  vcJoin: 'You will not see who joined a voice channel or when.', vcLeave: 'You will not see who left or how long they were in. Voice time on the leaderboard is still counted.',
  vcKick: 'A moderator disconnecting someone leaves no trace here, so you cannot tell who did it.', vcMove: 'Members changing channel are not shown.', vcModMove: 'A moderator dragging someone is not shown, so you cannot tell who did it.',
  vcMute: 'Server mutes by moderators are not shown, so you cannot tell who muted someone.', vcDeafen: 'Server deafens by moderators are not shown.',
  vcStreamStart: 'You will not see when someone starts streaming. Leave the stopped kind on if you only want the length.', vcStreamStop: 'You will not see how long a stream lasted. Streams are still counted for the leaderboard.',
  vcBot: 'You will not be told when someone drags this bot out of its voice channel (it still goes back by itself).',
  msgDelete: 'Deleted messages cannot be recovered or attributed. This is the log most servers want for rule-breaking and scams.', msgEdit: 'Edits are not shown, so someone can post something, then change it to something harmless.',
  msgBulk: 'Purges are not recorded and there is no transcript of what was removed.',
  memberLeave: 'You will not see who left or how long they stayed.', memberKick: 'Kicks are not shown here, so you cannot tell who kicked someone or why. (Cases from /kick still appear in Moderation actions.)',
  memberBan: 'Bans are not shown here, so you cannot tell who banned someone or why. (Cases from /ban still appear in Moderation actions.)', memberSoftban: 'Softbans are not shown here, so you cannot tell who did it or why. (Cases from /softban still appear in Moderation actions.)',
  botTrap: 'You will not see who posted in the Do not post channel or what the bot did about it. They are still dealt with.', botAutomod: 'You will not see what the bot\'s message filters removed. They still work.',
  botRaid: 'You will not be told when raid mode starts or stops, or who it removed. It still works.', botNuke: 'You will not see anti-nuke alerts here. The server owner is still messaged directly, and the bot still acts.',
  verifyJoin: 'New members are not announced to staff with their risk flags.', verifyPass: 'You will not see who passed verification or how.',
  verifyFail: 'Members held for staff, or that failed, are not posted, and the Approve and Deny buttons that come with those posts are not shown. Leave this on if staff approve people from the log.',
  verifyRaid: 'You will not get the warning when many people join in a minute.',
  caseBan: 'Bans made with /ban or in Discord are not shown in the mod log (they are still saved as cases).', caseSoftban: 'Softbans are not shown in the mod log (still saved as cases).', caseUnban: 'Unbans are not shown in the mod log (still saved as cases).',
  caseKick: 'Kicks are not shown in the mod log (still saved as cases).', caseTimeout: 'Timeouts are not shown in the mod log (still saved as cases).', caseUntimeout: 'Lifted timeouts are not shown in the mod log (still saved as cases).',
  caseWarn: 'Warnings are not shown in the mod log (still saved as cases).', caseOther: 'Channel locks and slowmode are not shown.',
  cmdSlash: 'You will not see who used which command.', cmdButton: 'You will not see button presses. This log is very busy, so most servers keep it off.',
  channels: 'Channel creation, deletion and permission changes are not shown, so you cannot tell who changed what.', roles: 'Role changes are not shown. Someone giving a role more power would go unnoticed.',
  memberroles: 'You will not see roles given to or taken from members.', nicknames: 'Nickname changes are not shown.', emoji: 'Emoji and sticker changes are not shown.', invites: 'You will not see who made or deleted invites.',
  threads: 'Thread changes are not shown.', webhooks: 'New webhooks, bots and apps are not shown. A webhook is a common way for raiders to post, so most servers keep this on.', server: 'Changes to the server name, icon and safety settings are not shown.',
  automod: 'AutoMod changes and blocked messages are not shown.', stages: 'Stage channel changes are not shown.', boosts: 'Boosts are not shown.', profile: 'Name and avatar changes are not shown.', events: 'Scheduled event changes are not shown.',
  botOwn: 'Nothing the bot changes itself is shown (stat channel names, temporary voice rooms being made and deleted). That is how most servers want it, because they change all the time.',
  other: 'The rarely used Discord actions (soundboard, onboarding, app permissions and more) are not shown.',
};
for (const list of Object.values(EVENTS)) for (const k of list) k.off = OFF[k.key] || '';

const prettyAction = (action) => String(Object.keys(A).find(k => A[k] === action) || 'Audit event').replace(/([a-z])([A-Z])/g, '$1 $2');

/** What Discord events are not logged on purpose, and why. */
const BY_DESIGN = [
  ['Who reacted to what', 'it would record what members like and read'],
  ['Typing', 'it says nothing useful and would be very noisy'],
  ['Status and activity changes', 'it follows what members do all day'],
  ['Messages in direct messages', 'the bot cannot see them, and should not'],
];

/** Does the server log include changes made by this bot itself? Off by default: stat channels and temporary voice channels change all the time. */
const includesOwn = (guildId) => getGuildConfig(guildId).logIncludeOwn === true;

const off = (guildId) => {
  const c = getGuildConfig(guildId), s = new Set(c.logOff || []);
  if (c.logIncludeOwn !== true) s.add('botOwn');   // the bot's own changes are a kind like any other, but start switched off
  return s;
};

/** Save the list of kinds that are off. The bot's own changes live in their own setting, so they are split out here. */
function saveOff(guildId, list) {
  const { setGuildConfig } = require('./guildConfig');
  const s = new Set(list), own = !s.has('botOwn'); s.delete('botOwn');
  setGuildConfig(guildId, { logOff: [...s], logIncludeOwn: own });
}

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


// ── The gate every entry passes ───────────────────────────────────────────────

/** Which log a kind of event belongs to. */
const KIND_TYPE = {};
for (const [type, list] of Object.entries(EVENTS)) for (const k of list) KIND_TYPE[k.key] = type;
const ALL_KINDS = Object.keys(KIND_TYPE);

/** The logs the who-caused filter and the ignore lists apply to. Moderation actions and Verification always record everything. */
const FILTERED = new Set(['voice', 'messages', 'members', 'server', 'commands']);

/** Who can cause an entry. 'self' is this bot, and only matters in the Server changes log (it has its own switch). */
const WHO = [
  { key: 'members', label: 'Members',        desc: 'People without staff permissions' },
  { key: 'staff',   label: 'Staff',          desc: 'Anyone who can manage messages, kick, ban, time out or manage the server' },
  { key: 'bots',    label: 'Other bots',     desc: 'Bots other than this one' },
];
const STAFF_PERMS = ['Administrator', 'ManageGuild', 'ManageMessages', 'ManageChannels', 'KickMembers', 'BanMembers', 'ModerateMembers'];

/** members | staff | bots | self */
function actorClass(guild, userId, member = null, user = null) {
  if (userId && userId === guild.client?.user?.id) return 'self';
  const u = user || member?.user || guild.client?.users?.cache?.get(userId);
  if (u?.bot) return 'bots';
  const m = member || guild.members?.cache?.get(userId);
  if (m?.permissions?.has && STAFF_PERMS.some(p => m.permissions.has(p))) return 'staff';
  return 'members';
}
const whoOff = (guildId) => new Set(getGuildConfig(guildId).logWhoOff || []);
const whoAllows = (guildId, cls) => cls === 'self' ? includesOwn(guildId) : !whoOff(guildId).has(cls);

/** Channel an entry goes to: the kind's own channel if it has one, else its log's channel. Null when there is none. */
function channelOf(guildId, kind) {
  const type = KIND_TYPE[kind];
  if (!type) return null;
  const own = routes(guildId)[kind];
  if (own) return own;
  if (type === 'server') return serverLogChannel(guildId);
  if (type === 'protect') return getLogChannel(guildId, 'protect') || getLogChannel(guildId, 'modlog');   // until a Bot protection log is chosen, these go where they always went
  return FILTERED.has(type) ? getEventLogChannel(guildId, type) : getLogChannel(guildId, type);   // the owner's "server logs" switch does not silence moderation and verification
}

/**
 * Where does this entry go? Returns a channel id, or null when it should not be written.
 *   kind     a key from EVENTS ('vcJoin', 'roles', 'caseBan'...)
 *   ctx      { userId, member, user }   who caused it, when known
 *            { channelId }             the channel it happened in, when known
 *            { override }              a channel the feature itself was set up with (used unless the kind has its own)
 */
function dest(guild, kind, ctx = {}) {
  const type = KIND_TYPE[kind];
  if (!type || !enabled(guild.id, kind)) return null;
  // ctx.override: a channel the feature was given in its own setup (the Do not post log, raid alerts...). A channel chosen for this kind still wins.
  const channelId = ctx.override && !routes(guild.id)[kind] ? ctx.override : channelOf(guild.id, kind);
  if (!channelId) return null;
  if (!FILTERED.has(type)) return channelId;
  if (ctx.userId) {
    const cls = actorClass(guild, ctx.userId, ctx.member, ctx.user);
    if (cls === 'self' && type !== 'server') return channelId;   // this bot's own voice and command entries are not filtered
    if (!whoAllows(guild.id, cls)) return null;
    if (cls !== 'self' && authorIgnored(guild, ctx.userId, ctx.member)) return null;
  }
  if (ctx.channelId && isIgnored(guild.id, ctx.channelId)) return null;
  return channelId;
}

/** Has the bot owner locked this server's log settings? (Everything keeps being logged: only the settings are frozen.) */
function locked(guildId) {
  const l = require('./globalConfig').get().logLocks || {};
  return !!l.all || !!l.guilds?.[String(guildId)];
}

/**
 * Ready-made sets: which kinds are on. A set only changes what is on or off. It never touches channels, ignore lists or the who filter.
 */
const SETS = [
  { id: 'everything', label: 'Everything', desc: 'Every kind on, including names and avatars and the rarely used audit events.', on: 'all' },
  { id: 'standard',   label: 'Standard',   desc: 'Most things, without the noisy ones: no stream starts, button presses, nicknames, names and avatars, or rare audit events.',
    off: ['vcStreamStart', 'vcStreamStop', 'cmdButton', 'nicknames', 'profile', 'other', 'stages'] },
  { id: 'staff',      label: 'Staff and safety', desc: 'Moderation, verification, leaves, channels, roles, permissions, webhooks and server settings. No voice, message or command logs.',
    on: ['memberLeave', 'memberKick', 'memberBan', 'memberSoftban', 'botTrap', 'botAutomod', 'botRaid', 'botNuke', 'vcKick', 'vcModMove', 'verifyJoin', 'verifyPass', 'verifyFail', 'verifyRaid', 'caseBan', 'caseSoftban', 'caseUnban', 'caseKick', 'caseTimeout', 'caseUntimeout', 'caseWarn', 'caseOther', 'channels', 'roles', 'memberroles', 'invites', 'webhooks', 'server', 'automod', 'msgBulk'] },
  { id: 'quiet',      label: 'Quiet',      desc: 'Only what matters: deleted messages, leaves, failed verification, bans, kicks, timeouts, warnings, channel, role and server changes.',
    on: ['msgDelete', 'msgBulk', 'memberLeave', 'memberKick', 'memberBan', 'memberSoftban', 'botTrap', 'botRaid', 'botNuke', 'verifyFail', 'verifyRaid', 'caseBan', 'caseSoftban', 'caseKick', 'caseTimeout', 'caseWarn', 'channels', 'roles', 'server', 'webhooks'] },
];
/** The kinds a set turns off. */
function setOff(set) {
  if (set.on === 'all') return [];
  if (set.on) return ALL_KINDS.filter(k => k !== 'botOwn' && !set.on.includes(k));   // a set never touches the bot's own changes
  return [...set.off];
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
    // voice kinds were split (streams into started and stopped, and so on): anything switched off before stays switched off
    if (!c.voiceKindsSplit) {
      const SPLIT = { vcStream: ['vcStreamStart', 'vcStreamStop'], vcMute: ['vcMute', 'vcDeafen'], vcLeave: ['vcLeave', 'vcKick'], vcMove: ['vcMove', 'vcModMove'] };
      const widen = (list) => [...new Set((list || []).flatMap(k => SPLIT[k] || [k]))];
      const routesNow = { ...(c.logRoutes || {}) };
      for (const [old, to] of Object.entries(SPLIT)) if (routesNow[old]) for (const k of to) routesNow[k] = routesNow[k] || routesNow[old];
      setGuildConfig(id, { logOff: widen(getGuildConfig(id).logOff), logRoutes: routesNow, voiceKindsSplit: true });
    }
    // "Removed (kicked, banned, softbanned)" was split into three kinds: whatever it was set to still holds for all three
    if (!c.removalKindsSplit) {
      const now = getGuildConfig(id), r = { ...(now.logRoutes || {}) };
      if (r.memberKick) { r.memberBan = r.memberBan || r.memberKick; r.memberSoftban = r.memberSoftban || r.memberKick; }
      const wasOff = (now.logOff || []).includes('memberKick');
      setGuildConfig(id, { ...(wasOff ? { logOff: [...new Set([...(now.logOff || []), 'memberBan', 'memberSoftban'])] } : {}), logRoutes: r, removalKindsSplit: true });
    }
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
    const shown = kinds.filter(k => k.key !== 'botOwn');   // off on purpose, so it is not a gap
    return { type, channelId: getLogChannel(guildId, type.key) || null, kinds: shown, off: shown.filter(k => !enabled(guildId, k.key)) };
  });
  return { rows, gaps: rows.filter(r => !r.channelId).length + rows.reduce((n, r) => n + r.off.length, 0) };
}

module.exports = { includesOwn, BY_DESIGN, prettyAction, audit, LOG_TYPES, EVENTS, enabled, off, groupOf, ignoredChannels, isIgnored, ignoredRoles, ignoredUsers, authorIgnored, serverLogChannel, clarify, routes, serverRoute,
  KIND_TYPE, ALL_KINDS, WHO, FILTERED, actorClass, whoOff, whoAllows, channelOf, dest, locked, SETS, setOff, saveOff };
