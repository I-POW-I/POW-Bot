/**
 * The ready-made templates. Each one is written the short way below and turned into the same layout a saved
 * server uses (see ../templates.js), so adding a starter and adding a template someone shared work identically.
 *
 * Roles never carry Administrator: a template cannot hand that out. Staff roles get the specific permissions they
 * need, and the server owner decides who wears them.
 */

const { PermissionFlagsBits: P, ChannelType: T } = require('discord.js');

const bits = (...names) => String(names.reduce((sum, n) => sum | P[n], 0n));

const PERMS = {
  none: '0',
  mod:   bits('KickMembers', 'BanMembers', 'ManageMessages', 'ModerateMembers', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'ManageNicknames', 'ViewAuditLog', 'MentionEveryone'),
  admin: bits('KickMembers', 'BanMembers', 'ManageMessages', 'ModerateMembers', 'MuteMembers', 'DeafenMembers', 'MoveMembers', 'ManageNicknames', 'ViewAuditLog', 'MentionEveryone', 'ManageChannels', 'ManageRoles', 'ManageGuild', 'ManageEvents', 'ManageThreads'),
  host:  bits('ManageEvents', 'MuteMembers', 'MoveMembers'),
};

const KIND = { text: T.GuildText, voice: T.GuildVoice, news: T.GuildAnnouncement, stage: T.GuildStageVoice, forum: T.GuildForum };

const VIEW = P.ViewChannel, SEND = P.SendMessages;
const STAFF_SEES = bits('ViewChannel', 'SendMessages', 'Connect', 'Speak', 'ReadMessageHistory');

/**
 * roles:      [{ name, colour, hoist, mentionable, perms }]            lowest first
 * categories: [{ name, only: [role names who can see it], channels: [{ name, kind, topic, readOnly, slow, limit }] }]
 */
function build({ roles, categories }) {
  const out = { v: 1, roles: [], channels: [] };
  roles.forEach((r, i) => out.roles.push({ id: `r${i + 1}`, name: r.name, colour: r.colour || 0, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: PERMS[r.perms || 'none'] ?? PERMS.none, position: i + 1 }));
  const idOf = (name) => { const r = out.roles.find(x => x.name === name); if (!r) throw new Error(`Starter template: no role called ${name}`); return r.id; };
  let n = 0;
  categories.forEach((cat, ci) => {
    const catId = `c${++n}`;
    const catOver = cat.only ? [{ id: '@everyone', type: 0, allow: '0', deny: String(VIEW) }, ...cat.only.map(name => ({ id: idOf(name), type: 0, allow: STAFF_SEES, deny: '0' }))] : [];
    out.channels.push({ id: catId, name: cat.name, type: T.GuildCategory, parent: null, position: ci, topic: null, nsfw: false, slow: 0, bitrate: null, limit: null, overwrites: catOver });
    cat.channels.forEach((ch, i) => {
      // every channel carries its category's permissions itself, so nothing depends on Discord syncing them when it is made
      const over = catOver.map(o => ({ ...o }));
      if (ch.readOnly) {
        const every = over.find(o => o.id === '@everyone');
        if (every) every.deny = String(BigInt(every.deny) | SEND); else over.push({ id: '@everyone', type: 0, allow: '0', deny: String(SEND) });
      }
      out.channels.push({
        id: `c${++n}`, name: ch.name, type: KIND[ch.kind || 'text'], parent: catId, position: i, topic: ch.topic || null, nsfw: false,
        slow: ch.slow || 0, bitrate: null, limit: ch.limit || null, overwrites: over,
      });
    });
  });
  return out;
}

const COMMON_INFO = [
  { name: 'welcome', topic: 'Start here. Say hello and find your way around.', readOnly: true },
  { name: 'rules', topic: 'The rules of the server. Read them before you chat.', readOnly: true },
  { name: 'announcements', kind: 'news', topic: 'News and updates from the team.', readOnly: true },
];
const STAFF_ROLES = [
  { name: 'Moderator', colour: 0x3498DB, hoist: true, mentionable: true, perms: 'mod' },
  { name: 'Admin', colour: 0xE74C3C, hoist: true, perms: 'admin' },
];

const STARTERS = {
  gaming: {
    name: 'Gaming community',
    description: 'A server for playing together: looking-for-group, clips, game chat and voice rooms for every squad.',
    data: build({
      roles: [
        { name: 'Member', colour: 0x95A5A6 },
        { name: 'LFG', colour: 0x2ECC71, mentionable: true },
        { name: 'Streamer', colour: 0x9B59B6, hoist: true },
        { name: 'Event Host', colour: 0xF1C40F, hoist: true, mentionable: true, perms: 'host' },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: COMMON_INFO },
        { name: 'COMMUNITY', channels: [
          { name: 'general', topic: 'Talk about anything.' }, { name: 'memes' }, { name: 'media', topic: 'Screenshots and videos.' }, { name: 'bot-commands', topic: 'Use bot commands here to keep the other channels tidy.' },
        ] },
        { name: 'GAMING', channels: [
          { name: 'looking-for-group', topic: 'Find people to play with. Say the game, the mode and how many you need.' },
          { name: 'clips-and-highlights', topic: 'Your best moments.' },
          { name: 'game-news', topic: 'Patch notes, releases and news.', readOnly: true },
          { name: 'tips-and-guides' },
        ] },
        { name: 'VOICE', channels: [
          { name: 'Lounge', kind: 'voice' },
          { name: 'Squad 1', kind: 'voice', limit: 5 }, { name: 'Squad 2', kind: 'voice', limit: 5 }, { name: 'Squad 3', kind: 'voice', limit: 5 },
          { name: 'Watch Party', kind: 'voice' }, { name: 'AFK', kind: 'voice' },
        ] },
        { name: 'STAFF', only: ['Moderator', 'Admin'], channels: [
          { name: 'staff-chat' }, { name: 'mod-log', topic: 'A place for moderation notes and logs.' }, { name: 'Staff Room', kind: 'voice' },
        ] },
      ],
    }),
  },

  creator: {
    name: 'Creator community',
    description: 'For a streamer, YouTuber or artist and their audience: going-live posts, a place to share work, and a team area.',
    data: build({
      roles: [
        { name: 'Fan', colour: 0x95A5A6 },
        { name: 'Supporter', colour: 0xE91E63, hoist: true },
        { name: 'Collab Partner', colour: 0x1ABC9C, hoist: true },
        { name: 'Creator', colour: 0xF1C40F, hoist: true, mentionable: true },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'socials-and-links', topic: 'Where to find the creator everywhere else.', readOnly: true }] },
        { name: 'LIVE', channels: [
          { name: 'going-live', topic: 'Stream and upload alerts land here.', readOnly: true },
          { name: 'clips', topic: 'Clips and moments from the streams.' },
        ] },
        { name: 'COMMUNITY', channels: [
          { name: 'general' }, { name: 'share-your-work', topic: 'Show what you have made.' }, { name: 'feedback', topic: 'Honest, kind feedback on work and ideas.' }, { name: 'off-topic' },
        ] },
        { name: 'CREATOR HUB', channels: [
          { name: 'behind-the-scenes', readOnly: true }, { name: 'polls', topic: 'Help decide what comes next.' }, { name: 'collaborations', topic: 'Looking to work together? Ask here.' },
        ] },
        { name: 'VOICE', channels: [
          { name: 'Hangout', kind: 'voice' }, { name: 'Stream Chat', kind: 'voice' }, { name: 'Co-working', kind: 'voice' },
        ] },
        { name: 'TEAM', only: ['Moderator', 'Admin'], channels: [
          { name: 'team-chat' }, { name: 'mod-log' }, { name: 'content-planning' },
        ] },
      ],
    }),
  },

  support: {
    name: 'Support community',
    description: 'For a product, project or club that helps its people: an FAQ, a help channel, bug reports and feature ideas.',
    data: build({
      roles: [
        { name: 'Member', colour: 0x95A5A6 },
        { name: 'Beta Tester', colour: 0x2ECC71, hoist: true },
        { name: 'Support Team', colour: 0x1ABC9C, hoist: true, mentionable: true, perms: 'mod' },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'status-and-updates', topic: 'Outages, maintenance and what changed.', readOnly: true }] },
        { name: 'SUPPORT', channels: [
          { name: 'faq', topic: 'Quick answers to common questions.', readOnly: true },
          { name: 'get-help', topic: 'Ask for help. Say what you tried and what happened.', slow: 30 },
          { name: 'bug-reports', topic: 'Something broken? Tell us what happened and how to repeat it.', slow: 30 },
          { name: 'feature-requests', topic: 'One idea per message.', slow: 30 },
        ] },
        { name: 'COMMUNITY', channels: [
          { name: 'general' }, { name: 'showcase', topic: 'Show what you have built or done.' }, { name: 'off-topic' },
        ] },
        { name: 'VOICE', channels: [
          { name: 'Help Desk', kind: 'voice' }, { name: 'General', kind: 'voice' },
        ] },
        { name: 'TEAM', only: ['Support Team', 'Moderator', 'Admin'], channels: [
          { name: 'team-chat' }, { name: 'support-notes', topic: 'Notes about people we are helping.' }, { name: 'mod-log' },
        ] },
      ],
    }),
  },

  study: {
    name: 'Study group',
    description: 'A calm server for studying together: subject help, resources, quiet study rooms and a place for breaks.',
    data: build({
      roles: [
        { name: 'Student', colour: 0x95A5A6 },
        { name: 'Study Buddy', colour: 0x2ECC71, mentionable: true },
        { name: 'Tutor', colour: 0x9B59B6, hoist: true, mentionable: true },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'resources', topic: 'Useful links, notes and past papers.', readOnly: true }] },
        { name: 'STUDY', channels: [
          { name: 'study-help', topic: 'Stuck on something? Ask here.' },
          { name: 'homework-help', topic: 'Show your working so people can help you learn it, not just copy it.' },
          { name: 'notes-and-resources', topic: 'Share notes, summaries and good sources.' },
          { name: 'exam-prep' },
          { name: 'goals-and-accountability', topic: 'Say what you will do today and report back.' },
        ] },
        { name: 'COMMUNITY', channels: [
          { name: 'general' }, { name: 'motivation' }, { name: 'music-and-focus', topic: 'Playlists that help you concentrate.' }, { name: 'off-topic' },
        ] },
        { name: 'STUDY ROOMS', channels: [
          { name: 'Silent Study', kind: 'voice' }, { name: 'Study Room 1', kind: 'voice', limit: 6 }, { name: 'Study Room 2', kind: 'voice', limit: 6 },
          { name: 'Group Project', kind: 'voice', limit: 8 }, { name: 'Break Room', kind: 'voice' },
        ] },
        { name: 'TEAM', only: ['Moderator', 'Admin'], channels: [{ name: 'team-chat' }, { name: 'mod-log' }] },
      ],
    }),
  },

  friends: {
    name: 'Small friends server',
    description: 'A simple server for a group of friends: chat, photos, plans and a few voice rooms. Nothing you do not need.',
    data: build({
      roles: [
        { name: 'Friend', colour: 0x3498DB, hoist: true },
        { name: 'Admin', colour: 0xE74C3C, hoist: true, perms: 'admin' },
      ],
      categories: [
        { name: 'CHAT', channels: [
          { name: 'general' }, { name: 'memes' }, { name: 'photos' }, { name: 'plans', topic: 'Who is up for what, and when.' }, { name: 'bot-commands' },
        ] },
        { name: 'VOICE', channels: [
          { name: 'Hangout', kind: 'voice' }, { name: 'Gaming', kind: 'voice' }, { name: 'Movie Night', kind: 'voice' }, { name: 'AFK', kind: 'voice' },
        ] },
        { name: 'ADMIN', only: ['Admin'], channels: [{ name: 'admin-chat' }] },
      ],
    }),
  },
};

const ORDER = ['gaming', 'creator', 'support', 'study', 'friends'];

module.exports = { STARTERS, ORDER, build };
