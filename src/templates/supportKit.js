/**
 * The POW-Bot support server, as a layout. Owner only (see ../ownerKit.js): it is not one of the starter templates and
 * no other server is ever offered it.
 */

const { PermissionFlagsBits: P, ChannelType: T } = require('discord.js');

const bits = (...names) => String(names.reduce((sum, n) => sum | P[n], 0n));

const PERMS = {
  none: '0',
  admin: bits('KickMembers', 'BanMembers', 'ManageMessages', 'ModerateMembers', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'ManageNicknames', 'ViewAuditLog', 'MentionEveryone',
    'ManageChannels', 'ManageRoles', 'ManageGuild', 'ManageThreads', 'ManageEvents', 'ViewGuildInsights', 'ManageGuildExpressions', 'CreateInstantInvite'),
  mod: bits('KickMembers', 'BanMembers', 'ManageMessages', 'ModerateMembers', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'ManageNicknames', 'ViewAuditLog', 'MentionEveryone', 'ManageThreads'),
  trialMod: bits('ManageMessages', 'ModerateMembers', 'MuteMembers', 'MoveMembers', 'ManageThreads'),
  support: bits('ManageMessages', 'ManageThreads', 'MuteMembers', 'MoveMembers'),
  trialSupport: bits('ManageThreads', 'MuteMembers'),
  // What every member needs to take part. Added to the Member role, never taken away from it (see ADDITIVE).
  member: bits('ViewChannel', 'SendMessages', 'SendMessagesInThreads', 'ReadMessageHistory', 'AddReactions', 'EmbedLinks', 'AttachFiles', 'UseExternalEmojis', 'UseExternalStickers',
    'CreatePublicThreads', 'Connect', 'Speak', 'UseVAD', 'Stream', 'ChangeNickname', 'UseApplicationCommands'),
};

const line = (text) => `────── ${text} ──────`;

/** Top to bottom, the way they should read in the server's role list. A line role is just a divider: no colour, no permissions. */
const ROLES = [
  { name: line('Staff'), divider: true },
  { name: 'Owner', colour: 0xE24B4A, hoist: true, perms: 'admin' },
  { name: 'Management', colour: 0xBA7517, hoist: true, perms: 'admin' },
  { name: 'Admin', colour: 0xD85A30, hoist: true, perms: 'admin' },
  { name: 'Moderator', colour: 0x1D9E75, hoist: true, perms: 'mod' },
  { name: 'Trial Moderator', colour: 0x5DCAA5, hoist: true, perms: 'trialMod' },
  { name: 'Support Team', colour: 0x7F77DD, hoist: true, perms: 'support' },
  { name: 'Trial Support Team', colour: 0xAFA9EC, hoist: true, perms: 'trialSupport' },
  { name: 'Member', perms: 'member', noHeader: true },
  { name: line('Special roles'), divider: true },
  { name: 'Bot Perms', colour: 0x888780 },
  { name: 'Beta Tester', colour: 0x639922, hoist: true },
  { name: 'Bug Hunter', colour: 0x378ADD },
  { name: 'OG', colour: 0xD4537E, hoist: true },
  { name: line('Voice ranks'), divider: true },
  { name: 'Veteran', colour: 0x5DCAA5 },
  { name: 'Regular', colour: 0x85B7EB },
  { name: 'Newcomer', colour: 0xB4B2A9 },
  { name: line('Notification roles'), divider: true },
  { name: 'Announcements', pings: true },
  { name: 'Status Updates', pings: true },
  { name: 'Beta News', pings: true },
  { name: 'Giveaway Notifications', pings: true },
];

/** Which roles are shown under which divider. The bot gives the divider to anyone who holds one of them. */
const HEADERS = (() => {
  const out = []; let cur = null;
  for (const r of ROLES) { if (r.divider) { cur = { header: r.name, roles: [] }; out.push(cur); } else if (cur && !r.noHeader) cur.roles.push(r.name); }
  return out;
})();

/** The voice ladder: hours spent in voice → rank. Linked to the rank roles above when the kit is added. */
const VOICE_RANKS = [{ hours: 5, name: 'Newcomer' }, { hours: 25, name: 'Regular' }, { hours: 100, name: 'Veteran' }];

/** Roles the kit only ever adds to: it gives them the permissions listed and takes nothing away, whatever else the owner has set on them. */
const ADDITIVE = ['Member'];

const STAFF = ['Owner', 'Management', 'Admin', 'Moderator', 'Trial Moderator', 'Support Team', 'Trial Support Team'];
const MOD_UP = ['Owner', 'Management', 'Admin', 'Moderator'];
const ADMIN_UP = ['Owner', 'Management', 'Admin'];
const MANAGEMENT = ['Owner', 'Management'];

const A = '〉';
const cat = (emoji, name) => `◜${emoji}｜${name}◝`;

const SEE = bits('ViewChannel', 'ReadMessageHistory');
const SEE_AND_TALK = bits('ViewChannel', 'ReadMessageHistory', 'SendMessages', 'SendMessagesInThreads', 'AddReactions', 'EmbedLinks', 'AttachFiles', 'Connect', 'Speak');
const QUIET = bits('SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads');

/** The 17 log channels and the kinds of event each one gets. Every kind in src/logs.js has to be in exactly one of them. */
const LOGS = [
  { name: 'voice-activity',     topic: 'Who joins, leaves and moves around in voice.', kinds: ['vcJoin', 'vcLeave', 'vcMove'] },
  { name: 'voice-moderation',   topic: 'Voice channel kicks, moves by staff, server mutes and deafens.', kinds: ['vcKick', 'vcModMove', 'vcMute', 'vcDeafen'] },
  { name: 'voice-streams',      topic: 'Streams and cameras starting and stopping, plus what the bot does in voice.', kinds: ['vcStreamStart', 'vcStreamStop', 'vcBot'] },
  { name: 'message-deletes',    topic: 'Deleted messages, including bulk deletes.', kinds: ['msgDelete', 'msgBulk'] },
  { name: 'message-edits',      topic: 'Edited messages, before and after.', kinds: ['msgEdit'] },
  { name: 'joins-leaves',       topic: 'People arriving and people leaving.', kinds: ['verifyJoin', 'verifyPass', 'verifyFail', 'memberLeave'] },
  { name: 'kicks-bans',         topic: 'Members kicked, banned or softbanned.', kinds: ['memberKick', 'memberBan', 'memberSoftban'] },
  { name: 'role-changes',       topic: 'Roles made, edited or deleted, and who got or lost one.', kinds: ['roles', 'memberroles'] },
  { name: 'nickname-changes', topic: 'Nickname changes and profile changes.', kinds: ['nicknames', 'profile'] },
  { name: 'channel-changes',    topic: 'Channels, threads, stages and events made, changed or removed.', kinds: ['channels', 'threads', 'stages', 'events'] },
  { name: 'server-changes',     topic: 'Server settings, emoji, invites, boosts, webhooks and the rest.', kinds: ['server', 'emoji', 'invites', 'boosts', 'webhooks', 'automod', 'other'] },
  { name: 'automod-protection', topic: 'What AutoMod, raid protection and anti-nuke caught.', kinds: ['botAutomod', 'botRaid', 'botNuke', 'verifyRaid'] },
  { name: 'check-point',        topic: 'Anyone who posted in the Do not post channel.', kinds: ['botTrap'] },
  { name: 'mod-cases',          topic: 'Every warning, timeout, kick and ban, with its case number.', kinds: ['caseBan', 'caseSoftban', 'caseUnban', 'caseKick', 'caseTimeout', 'caseUntimeout', 'caseWarn', 'caseOther'] },
  { name: 'commands-used',      topic: 'Slash commands and buttons people used.', kinds: ['cmdSlash', 'cmdButton', 'cmdSelect', 'cmdForm'] },
  { name: 'bot-settings',       topic: 'Who changed a bot setting, a feature switch or who can do what.', kinds: ['setSetup', 'setAccess', 'setFeature', 'setLogs', 'setProtect', 'setTemplate', 'setFeeds'] },
  { name: 'bot-activity',       topic: 'What people did with the bot, and what the bot did by itself.', kinds: ['useGiveaway', 'useSuggest', 'useTicket', 'useApply', 'useRoles', 'useInvites', 'useVoice', 'useBuilder', 'autoStat', 'autoRoom', 'autoPanel', 'autoLive', 'autoFeed', 'autoPost', 'autoWelcome'] },
];
const logName = (l) => `${A}${l.name}`;

/** Where each of the ten log types goes when one of its kinds has no channel of its own. */
const LOG_TYPE_HOME = { voice: 'voice-activity', messages: 'message-deletes', members: 'kicks-bans', verify: 'joins-leaves', server: 'server-changes', modlog: 'mod-cases', commands: 'commands-used', protect: 'automod-protection', botset: 'bot-settings', bot: 'bot-activity' };

const FORUM_HELP = [
  { name: 'Question', emoji: '❓' }, { name: 'Setup', emoji: '🛠' }, { name: 'Permissions', emoji: '🔑' }, { name: 'Other', emoji: '💭' },
  { name: 'Solved', emoji: '✅', moderated: true },
];
const FORUM_BUGS = [
  { name: 'New', emoji: '🆕' }, { name: 'Confirmed', emoji: '🐛', moderated: true }, { name: 'Needs info', emoji: '🔎', moderated: true },
  { name: 'Fixed', emoji: '✅', moderated: true }, { name: "Can't reproduce", emoji: '🤷', moderated: true },
];

/** Text is deliberately plain and a bit casual: this is a server a person runs, not a brochure. */
const CATEGORIES = [
  { name: cat('📖', 'INFO'), channels: [
    { name: `${A}start-here`, topic: 'New here? Start with this one. It is short, promise.', readOnly: true },
    { name: `${A}rules`, topic: 'The few rules we have. Keep it kind and keep it sensible.', readOnly: true },
    { name: `${A}faq`, topic: 'Quick answers to what people ask us most. Not here? Ask in get-help.', readOnly: true },
    { name: `${A}command-list`, topic: 'Every command the bot has and what it does. Staff commands only show up for people with the right permissions.', readOnly: true },
    { name: `${A}change-log`, kind: 'news', topic: 'Releases, changes and anything big. Grab the Announcements role in roles if you want a ping.', readOnly: true },
    { name: `${A}status-updates`, kind: 'news', topic: 'If the bot is down or acting weird, you will hear it here first.', readOnly: true },
    { name: `${A}roles`, topic: 'Pick your own roles. Pings, giveaways, beta news and so on.', readOnly: true },
  ] },
  { name: cat('❓', 'SUPPORT'), channels: [
    { name: `${A}get-help`, kind: 'forum', tags: FORUM_HELP,
      topic: 'Stuck on something? Start a post with a clear title, say what you tried and what happened, and pick a tag. One problem per post, please. We answer when we can, so no need to ping anyone.' },
    { name: `${A}bug-reports`, kind: 'forum', tags: FORUM_BUGS,
      topic: 'Something broken? Tell us what you did, what you expected and what actually happened. Screenshots help a lot. Have a quick look through the open posts first so we do not get the same report twice.' },
    { name: `${A}tickets`, topic: 'Need to talk to us privately? Press a button to open a ticket: private help, a private bug report or a partnership. Only you and the team can see it.', readOnly: true },
    { name: `${A}suggestions`, topic: 'Got an idea for the bot? Use /suggest new and people can vote on it. One idea at a time.' },
    { name: `${A}try-the-bot`, topic: 'Try the bot without installing it. Use /demo and see what its alerts and posts would look like. Only you see the replies and nothing is saved.' },
  ] },
  { name: cat('🎫', 'TICKETS'), only: STAFF, channels: [] },
  { name: cat('💬', 'COMMUNITY'), channels: [
    { name: `${A}general-chat`, topic: 'Hang out and talk about whatever you like.' },
    { name: `${A}new-people`, topic: 'The bot says hello to everyone who joins. Feel free to say hi too.' },
  ] },
  { name: cat('🎁', 'EVENTS'), channels: [
    { name: `${A}giveaways`, topic: 'Giveaways run here. Get the Giveaway Notifications role in roles so you do not miss one.', readOnly: true },
  ] },
  { name: cat('📞', 'VOICE'), channels: [
    { name: `${A}Help Desk`, kind: 'voice' },
    { name: `${A}Create Channel`, kind: 'voice' },
    { name: `${A}AFK`, kind: 'voice' },
  ] },
  { name: cat('🛡️', 'STAFF'), only: STAFF, channels: [
    { name: `${A}staff-news`, topic: 'Staff only. Changes, rota stuff and decisions that affect the team.', readOnly: true, postBy: ADMIN_UP },
    { name: `${A}staff-chat`, topic: 'The staff hangout. Anything members do not need to see goes here.' },
    { name: `${A}support-team`, topic: 'For the support crew. Tricky posts, who is covering what.', only: ['Support Team', 'Trial Support Team', ...MOD_UP, 'Trial Moderator'] },
    { name: `${A}mod-chat`, topic: 'Moderation talk. Warnings, timeouts and bans get discussed here, not in staff-chat.', only: [...MOD_UP, 'Trial Moderator'] },
    { name: `${A}staff-commands`, topic: 'Run staff bot commands here.' },
    { name: `${A}case-notes`, kind: 'forum', topic: 'One post per member we have had to deal with. Put the notes, links and what was done in it, so everyone has the same story.', only: [...MOD_UP, 'Trial Moderator'] },
    { name: `${A}Staff Room`, kind: 'voice' },
  ] },
  { name: cat('👑', 'MANAGEMENT'), only: MANAGEMENT, channels: [
    { name: `${A}management`, topic: 'Management only.' },
    { name: `${A}bot-plans`, topic: 'What we are building next, and why.' },
  ] },
  { name: cat('📜', 'LOGS'), only: MOD_UP, logs: true, channels: [
    ...LOGS.map(l => ({ name: logName(l), topic: l.topic, readOnly: true })),
    { name: `${A}ticket-log`, topic: 'Tickets opened, claimed, closed and rated. Not part of the 16 above: the ticket system posts here itself.', readOnly: true },
    { name: `${A}ticket-transcripts`, topic: 'A saved copy of every ticket when it closes. These can hold private details, so only moderators and up can read them.', readOnly: true },
  ] },
];

/** The private tickets members can open. Staff for each are role names from ROLES. */
const TICKET_STAFF = ['Owner', 'Management', 'Admin', 'Moderator', 'Trial Moderator', 'Support Team', 'Trial Support Team'];
const TICKET_KINDS = [
  {
    label: 'Private help', emoji: '🔒', colour: 'blue', desc: 'Help with something you would rather not post in public.', staff: TICKET_STAFF,
    forms: [[{ q: 'What do you need help with?', long: true }, { q: 'What have you already tried?', long: true }]],
    welcome: { title: 'Private help', text: 'Thanks for opening a ticket. Someone from the support team will pick it up when they can. While you wait, add anything that helps: a screenshot, the command you used and what you expected to happen.' },
  },
  {
    label: 'Bug report', emoji: '🐛', colour: 'grey', desc: 'Something is broken and you would rather tell us in private.', staff: TICKET_STAFF,
    forms: [[{ q: 'What happened?', long: true }, { q: 'How can we make it happen again?', long: true }, { q: 'What did you expect to happen?', long: false }]],
    welcome: { title: 'Bug report', text: 'Thanks for the report. The exact steps and a screenshot help us most. We will say here when it is fixed, or if we need more from you.' },
  },
  {
    label: 'Partnership', emoji: '🤝', colour: 'grey', desc: 'Ask to work with us, for a server or a bot.', staff: ['Owner', 'Management', 'Admin'],
    forms: [[{ q: 'What is your server or bot called?', long: false }, { q: 'Where can we see it? (a link)', long: false }, { q: 'What would you like to do together?', long: true }]],
    welcome: { title: 'Partnership', text: 'Thanks for getting in touch. Management will read this and answer here.' },
  },
];
const TICKET_PANEL = {
  title: 'Open a ticket',
  text: 'Press a button for the kind of ticket you need. Only you and the team can see it.\nIf your question could help other people too, ask it in the get-help or bug-reports forums instead, so the answer stays where others can find it.',
};

/**
 * Names the support server may already use for kit items. An item whose name has the same words (symbols, spacing and capitals aside)
 * is found without being listed, so "INFO" is the category ◜📖｜INFO◝. Only what cannot be told from the words is listed here.
 */
const LIKE = { aliases: { OG: ['Old Member', 'Friends'] } };

const KIND = { text: T.GuildText, voice: T.GuildVoice, news: T.GuildAnnouncement, forum: T.GuildForum };

function layout({ memberAccess = false } = {}) {
  const out = { v: 1, roles: [], channels: [] };
  ROLES.forEach((r, i) => out.roles.push({
    id: `r${i + 1}`, name: r.name, colour: r.colour || 0, hoist: !!r.hoist, mentionable: false,
    permissions: PERMS[r.perms || 'none'], position: ROLES.length - i,
  }));
  const idOf = (name) => { const r = out.roles.find(x => x.name === name); if (!r) throw new Error(`Support kit: no role called ${name}`); return r.id; };
  const see = (roles, logs) => [{ id: '@everyone', type: 0, allow: '0', deny: String(P.ViewChannel) }, ...roles.map(n => ({ id: idOf(n), type: 0, allow: logs ? SEE : SEE_AND_TALK, deny: '0' }))];

  let n = 0;
  CATEGORIES.forEach((c, ci) => {
    const catId = `c${++n}`;
    const base = c.only ? see(c.only, c.logs) : [];
    if (memberAccess && !c.only) base.push({ id: idOf('Member'), type: 0, allow: SEE, deny: '0' });
    out.channels.push({ id: catId, name: c.name, type: T.GuildCategory, parent: null, position: ci, topic: null, nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: base.map(o => ({ ...o })) });
    c.channels.forEach((ch, i) => {
      const over = (ch.only ? see(ch.only, c.logs) : base).map(o => ({ ...o }));
      if (ch.readOnly) {
        let every = over.find(o => o.id === '@everyone');
        if (!every) { every = { id: '@everyone', type: 0, allow: '0', deny: '0' }; over.push(every); }
        every.deny = String(BigInt(every.deny) | BigInt(QUIET));
        for (const name of ch.postBy || (c.logs ? [] : ADMIN_UP)) {
          const id = idOf(name), have = over.find(o => o.id === id);
          if (have) have.allow = String(BigInt(have.allow) | P.SendMessages | P.SendMessagesInThreads);
          else over.push({ id, type: 0, allow: bits('SendMessages', 'SendMessagesInThreads', 'EmbedLinks', 'AttachFiles'), deny: '0' });
        }
      }
      if (memberAccess && !ch.only && !c.only) {
        const talk = !ch.readOnly && !c.logs, id = idOf('Member');
        if (!over.some(o => o.id === id)) over.push({ id, type: 0, allow: ch.kind === 'voice' ? SEE_AND_TALK : talk ? SEE_AND_TALK : SEE, deny: '0' });
      }
      out.channels.push({
        id: `c${++n}`, name: ch.name, type: KIND[ch.kind || 'text'], parent: catId, position: i, topic: ch.topic || null, nsfw: false,
        slow: ch.slow || 0, bitrate: null, limit: ch.limit || null, overwrites: over, ...(ch.tags ? { tags: ch.tags.map(t => ({ name: t.name, emoji: t.emoji || null, moderated: !!t.moderated })) } : {}),
      });
    });
  });
  return out;
}

/** Names the rest of the kit refers to. */
const NAMES = {
  start: `${A}start-here`, rules: `${A}rules`, faq: `${A}faq`, announcements: `${A}change-log`, status: `${A}status-updates`, roles: `${A}roles`,
  help: `${A}get-help`, bugs: `${A}bug-reports`, suggestions: `${A}suggestions`, tryit: `${A}try-the-bot`, commands: `${A}command-list`,
  tickets: `${A}tickets`, ticketLogs: `${A}ticket-log`, ticketTranscripts: `${A}ticket-transcripts`, ticketCategory: cat('🎫', 'TICKETS'),
  chat: `${A}general-chat`, welcome: `${A}new-people`, giveaways: `${A}giveaways`, hub: `${A}Create Channel`, afk: `${A}AFK`,
};

module.exports = { LIKE, TICKET_STAFF, TICKET_KINDS, TICKET_PANEL, ADDITIVE, ROLES, HEADERS, VOICE_RANKS, LOGS, LOG_TYPE_HOME, NAMES, STAFF, MOD_UP, ADMIN_UP, MANAGEMENT, layout, logName };
