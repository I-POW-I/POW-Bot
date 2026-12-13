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
    category: 'Gaming',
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
    category: 'Creator',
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
    category: 'Support',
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
    category: 'Study',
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
    category: 'Friends',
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
  roleplay: {
    category: 'Roleplay',
    name: 'Roleplay server',
    description: 'For storytelling together: lore and rules, character sheets, in-character places to play and an out-of-character corner.',
    data: build({
      roles: [
        { name: 'Newcomer', colour: 0x95A5A6 },
        { name: 'Player', colour: 0x2ECC71, hoist: true },
        { name: 'Veteran', colour: 0xE67E22, hoist: true },
        { name: 'Storyteller', colour: 0x9B59B6, hoist: true, mentionable: true, perms: 'host' },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'lore-and-world', topic: 'The world, its history and its rules of play.', readOnly: true }, { name: 'character-sheets', topic: 'Post your character here for approval.' }] },
        { name: 'OUT OF CHARACTER', channels: [
          { name: 'ooc-chat', topic: 'Talk as yourself, not your character.' }, { name: 'plot-ideas', topic: 'Ideas for stories and events.' }, { name: 'looking-for-scenes', topic: 'Find someone to play with.' }, { name: 'off-topic' },
        ] },
        { name: 'IN CHARACTER', channels: [
          { name: 'town-square', topic: 'The heart of the story. Stay in character.' }, { name: 'tavern' }, { name: 'marketplace' }, { name: 'the-wilds', topic: 'Beyond the town walls.' },
        ] },
        { name: 'VOICE', channels: [{ name: 'Campfire', kind: 'voice' }, { name: 'Table 1', kind: 'voice', limit: 8 }, { name: 'Table 2', kind: 'voice', limit: 8 }] },
        { name: 'STORYTELLERS', only: ['Storyteller', 'Moderator', 'Admin'], channels: [{ name: 'story-planning' }, { name: 'character-approvals' }, { name: 'mod-log' }] },
      ],
    }),
  },

  clan: {
    category: 'Clan or team',
    name: 'Clan or team',
    description: 'For a competitive team or clan: recruitment, scrims and results, strategy, and a private area for officers.',
    data: build({
      roles: [
        { name: 'Recruit', colour: 0x95A5A6 },
        { name: 'Member', colour: 0x3498DB, hoist: true },
        { name: 'Veteran', colour: 0xE67E22, hoist: true },
        { name: 'Officer', colour: 0x2ECC71, hoist: true, mentionable: true, perms: 'mod' },
        { name: 'Leader', colour: 0xF1C40F, hoist: true, perms: 'admin' },
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'clan-rules-and-ranks', topic: 'How ranks work and what is expected.', readOnly: true }] },
        { name: 'RECRUITMENT', channels: [{ name: 'apply-here', topic: 'Tell us who you are and what you play.' }, { name: 'trial-feedback' }] },
        { name: 'CLAN', channels: [
          { name: 'general' }, { name: 'strategy', topic: 'Plans, callouts and tactics.' }, { name: 'scrims-and-matches', topic: 'Schedules and who is playing.' }, { name: 'results', topic: 'Scores and highlights.' }, { name: 'clips' },
        ] },
        { name: 'VOICE', channels: [{ name: 'Lobby', kind: 'voice' }, { name: 'Squad A', kind: 'voice', limit: 5 }, { name: 'Squad B', kind: 'voice', limit: 5 }, { name: 'Scrim Room', kind: 'voice' }] },
        { name: 'OFFICERS', only: ['Officer', 'Leader'], channels: [{ name: 'officer-chat' }, { name: 'recruitment-notes' }, { name: 'mod-log' }, { name: 'Officer Room', kind: 'voice' }] },
      ],
    }),
  },

  development: {
    category: 'Development',
    name: 'Development project',
    description: 'For an open source project or a small dev team: releases, help and bug reports, code talk and a maintainers area.',
    data: build({
      roles: [
        { name: 'Member', colour: 0x95A5A6 },
        { name: 'Contributor', colour: 0x2ECC71, hoist: true },
        { name: 'Beta Tester', colour: 0x1ABC9C },
        { name: 'Maintainer', colour: 0x3498DB, hoist: true, mentionable: true, perms: 'mod' },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'releases', topic: 'New versions and what changed.', readOnly: true }, { name: 'roadmap', topic: 'What is planned next.', readOnly: true }] },
        { name: 'HELP', channels: [
          { name: 'help', topic: 'Ask how to use it. Say what you tried.', slow: 15 }, { name: 'bug-reports', topic: 'What happened, what you expected, and how to repeat it.', slow: 30 }, { name: 'feature-requests', topic: 'One idea per message.', slow: 30 },
        ] },
        { name: 'DEVELOPMENT', channels: [
          { name: 'dev-talk', topic: 'Architecture, code and reviews.' }, { name: 'pull-requests' }, { name: 'ideas-and-rfcs' }, { name: 'ci-and-builds' },
        ] },
        { name: 'COMMUNITY', channels: [{ name: 'general' }, { name: 'showcase', topic: 'Show what you built with it.' }, { name: 'off-topic' }] },
        { name: 'VOICE', channels: [{ name: 'Hangout', kind: 'voice' }, { name: 'Pair Programming', kind: 'voice', limit: 4 }] },
        { name: 'MAINTAINERS', only: ['Maintainer', 'Moderator', 'Admin'], channels: [{ name: 'maintainers' }, { name: 'security', topic: 'Private reports and fixes.' }, { name: 'mod-log' }] },
      ],
    }),
  },

  business: {
    category: 'Community',
    name: 'Business or brand',
    description: 'For a shop, studio or brand and its customers: announcements and offers, order support, feedback and a team area.',
    data: build({
      roles: [
        { name: 'Customer', colour: 0x95A5A6 },
        { name: 'VIP', colour: 0xF1C40F, hoist: true },
        { name: 'Partner', colour: 0x1ABC9C, hoist: true },
        { name: 'Support Team', colour: 0x3498DB, hoist: true, mentionable: true, perms: 'mod' },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'offers-and-news', topic: 'New products, sales and events.', readOnly: true }, { name: 'faq', topic: 'Quick answers about orders, shipping and returns.', readOnly: true }] },
        { name: 'SUPPORT', channels: [{ name: 'order-support', topic: 'Questions about an order. Never post payment details here.', slow: 30 }, { name: 'product-help', slow: 15 }, { name: 'feedback', topic: 'What do you like, and what should we change?' }] },
        { name: 'COMMUNITY', channels: [{ name: 'general' }, { name: 'show-and-tell', topic: 'Photos of what you made or got.' }, { name: 'giveaways', readOnly: true }, { name: 'off-topic' }] },
        { name: 'VOICE', channels: [{ name: 'Customer Chat', kind: 'voice' }, { name: 'Community Hangout', kind: 'voice' }] },
        { name: 'TEAM', only: ['Support Team', 'Moderator', 'Admin'], channels: [{ name: 'team-chat' }, { name: 'orders-and-issues' }, { name: 'mod-log' }] },
      ],
    }),
  },

  fans: {
    category: 'Community',
    name: 'Fan community',
    description: 'For fans of a show, game, band or creator: discussion, theories, fan art and events, with spoiler channels kept apart.',
    data: build({
      roles: [
        { name: 'Fan', colour: 0x95A5A6 },
        { name: 'Super Fan', colour: 0xE91E63, hoist: true },
        { name: 'Artist', colour: 0x9B59B6, hoist: true },
        { name: 'Event Host', colour: 0xF1C40F, hoist: true, mentionable: true, perms: 'host' },
        ...STAFF_ROLES,
      ],
      categories: [
        { name: 'INFO', channels: [...COMMON_INFO, { name: 'news-and-updates', topic: 'Official news and releases.', readOnly: true }] },
        { name: 'THE FANDOM', channels: [
          { name: 'general-discussion' }, { name: 'theories', topic: 'Predictions and what-ifs.' }, { name: 'spoilers', topic: 'Spoilers allowed here, and only here.' }, { name: 'memes' }, { name: 'recommendations' },
        ] },
        { name: 'CREATIONS', channels: [{ name: 'fan-art' }, { name: 'fan-fiction' }, { name: 'cosplay' }, { name: 'music-and-edits' }] },
        { name: 'EVENTS', channels: [{ name: 'watch-parties', topic: 'Plans for watching together.' }, { name: 'trivia' }, { name: 'Watch Party', kind: 'voice' }, { name: 'Fan Lounge', kind: 'voice' }] },
        { name: 'STAFF', only: ['Moderator', 'Admin'], channels: [{ name: 'staff-chat' }, { name: 'mod-log' }] },
      ],
    }),
  },
};

const ORDER = ['gaming', 'creator', 'support', 'study', 'friends', 'roleplay', 'clan', 'development', 'business', 'fans'];

module.exports = { STARTERS, ORDER, build };
