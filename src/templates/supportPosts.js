/**
 * The posts the support server starts with. The bot posts them, remembers where, and the owner can reword any of them from
 * /owner > Support server and have the posted message changed in place.
 */

const fs = require('fs');
const path = require('path');

const COMMANDS_DIR = path.join(__dirname, '..', '..', 'commands');
const HIDDEN = new Set(['owner']);

/** Every command the bot has, from the files themselves: { name, description, everyone }. */
function commandList() {
  const out = [];
  for (const file of fs.readdirSync(COMMANDS_DIR).filter(f => f.endsWith('.js'))) {
    try {
      const j = require(path.join(COMMANDS_DIR, file)).data.toJSON();
      if (!HIDDEN.has(j.name)) out.push({ name: j.name, description: j.description, everyone: j.default_member_permissions == null && !require('../featureAccess').COMMAND_ABILITY[j.name] });
    } catch { /* a command that does not load is left out of the post */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** What each command does, in a sentence or two. A command with no line here shows Discord's own short description instead. */
const COMMAND_TEXT = {
  help: 'How to use the bot and what each command does.',
  demo: 'Try the bot without installing it. Pick a streamer, a game, a free game or a feed and see the post a server would get. Only you see it and nothing is saved.',
  botinfo: 'Shows that the bot is up, its ping and uptime, which version it is running, and how long it has been in voice in your server.',
  changelog: 'What has changed in the bot recently, newest first.',
  serverinfo: 'Detailed information about the server you are in.',
  privacy: 'See what the bot has stored about you, and delete it if you want to. It works in any server the bot is in, or in a direct message with it.',
  suggest: 'Post an idea for the server (`/suggest new`). It goes in the suggestions channel and everyone can vote on it. `/suggest top` shows the best ones and `/suggest mine` your own.',
  birthday: 'Save your birthday so the bot can celebrate it.',
  leaderboard: 'Who has spent the most time in voice channels here. Pick all time or a shorter period.',
  stats: 'Your voice card, busy times, the weekly recap and Wrapped, all in one private panel.',
  streamers: 'The streamers this server watches, and who is live right now.',
  'free-games': 'Games that are free right now on Epic, Steam and GOG.',
  'game-updates': 'The games this server gets patch note alerts for.',
  reply: 'Runs one of the server\'s own custom commands, if the staff have set any up.',
  ban: 'Ban a member, or anyone by their ID, and record it as a case. You can also delete their recent messages.',
  softban: 'Ban and straight away unban someone, which wipes their recent messages. They can rejoin.',
  kick: 'Remove a member from the server. They can rejoin.',
  timeout: 'Mute a member for a while, up to 28 days. Lengths look like 10m, 2h or 1d12h.',
  untimeout: 'End a timeout early.',
  warn: 'Warn a member and record it as a case.',
  unban: 'Unban someone and record it as a case. Start typing a name or paste their ID.',
  case: 'Look up a moderation case by its number, or change its reason.',
  history: 'Everything moderation has done to one member in this server.',
  members: 'See who is in the server and what is going on: counts, the latest joins and leaves, who has not verified yet, and a full look at one member.',
  purge: 'Delete up to 100 messages from the channel you are in.',
  lock: 'Stop members from sending messages in a channel.',
  unlock: 'Let members send messages in a channel again.',
  slowmode: 'Limit how often each member can send a message in a channel, for example 10s or 5m. Use off to end it.',
  setup: 'All of the bot\'s settings: the panel, logs, welcome, verification, alerts and the rest, chosen with buttons and menus.',
  voice: 'Make the bot join a voice channel, move to another one or leave.',
  event: 'Plan server events (in a voice or stage channel, or somewhere else). Each event gets an RSVP post with Going, Maybe and Can\'t go buttons, an optional people limit with a waiting list and role pings. The bot reminds people and makes the next one of a repeating event.',
  giveaway: 'Start, end and reroll giveaways, and see what is running.',
  poll: 'Post a poll that people vote on with one click.',
  suggestion: 'Decide what happens to a suggestion: approve, consider, deny, mark it implemented or a duplicate, with a reason if you like. The Manage button under each suggestion does the same.',
  raidmode: 'Turn raid mode on or off, or see what raid protection is doing.',
  lockdown: 'The panic button. Stops everyone from sending messages in every channel until you turn it off.',
  snapshot: 'Save a copy of the server\'s roles and channels, see what is saved, and add back what is missing. Restoring never deletes or changes anything.',
  ticket: 'See your own tickets (`/ticket mine`) or close the one you are in. Staff also get claim, add and remove people, rename, move, priority, notes, a transcript, saved replies and the numbers. Tickets themselves are opened from the panel a server posts.',
  application: 'For the people who review applications: what is waiting, one application with its buttons, a person\'s history, numbers, a block list and a spreadsheet file of the lot.',
  panel: 'Post or refresh one of the server\'s ticket panels in its own channel.',
  apply: 'Apply for a position a server has open (`/apply new`), or see your applications and what happened to them (`/apply mine`).',
  invites: 'How many people someone has invited, the leaderboard, and your own invite link so the people you bring are counted for you. Staff can also see how someone joined and fix the numbers by hand.',
  rank: 'Your level card: level, rank in the server, xp, messages and time in voice. Needs Levels switched on in the server.',
  remind: 'A note to yourself. `/remind me` sends it back in a private message or in the channel after the time you choose, from 10 seconds up to a year.',
  afk: 'Set a short away note. People who mention you see it, and it comes off when you write again. Needs AFK notes switched on in the server.',
  serverhealth: 'A check-up: inactive members, unused roles, powerful roles, permission problems and staff activity.',
};

/** The command list channel is cut into five posts, each under Discord's 2000 characters. Commands in none of these go in the last two by who can use them. */
const COMMAND_GROUPS = {
  using: { title: 'Using the bot', intro: 'Anyone can use these, in any server the bot is in.', keys: ['help', 'demo', 'botinfo', 'changelog', 'serverinfo', 'privacy'] },
  community: { title: 'For members', intro: 'Anyone can use these. Some only have something to show once a server has set the feature up.', keys: ['suggest', 'birthday', 'rank', 'leaderboard', 'stats', 'invites', 'remind', 'afk'] },
  more: { title: 'Tickets, applications and alerts', intro: 'Anyone can use these. They only have something to show once a server has set the feature up.', keys: ['ticket', 'apply', 'streamers', 'free-games', 'game-updates', 'reply'] },
  moderation: { title: 'Moderation', intro: 'Staff only. These only show up for people with the right permissions.', keys: ['ban', 'softban', 'kick', 'timeout', 'untimeout', 'warn', 'unban', 'case', 'history', 'members', 'purge', 'lock', 'unlock', 'slowmode'] },
  tools: { title: 'Server tools', intro: 'Staff only. In your own server, Who can do what in the settings decides who gets which.', keys: ['setup', 'voice', 'event', 'giveaway', 'poll', 'suggestion', 'application', 'panel', 'raidmode', 'lockdown', 'snapshot', 'serverhealth'] },
};

/** The text of one group of commands: the name, then what it does. */
function commandGroupText(group) {
  const g = COMMAND_GROUPS[group], all = commandList(), byName = new Map(all.map(c => [c.name, c]));
  const placed = new Set(Object.values(COMMAND_GROUPS).flatMap(x => x.keys));
  const extra = all.filter(c => !placed.has(c.name) && (group === 'more' ? c.everyone : group === 'tools' && !c.everyone));
  const names = [...g.keys.filter(k => byName.has(k)), ...extra.map(c => c.name)];
  const lines = [`## Commands: ${g.title}`, g.intro, '', ...names.map(n => `\`/${n}\` ${COMMAND_TEXT[n] || byName.get(n).description.replace(/\.$/, '') + '.'}`)];
  let text = lines.join('\n');
  if (text.length > 1990) text = `${text.slice(0, 1985).replace(/\n[^\n]*$/, '')}\n…`;
  return text;
}

/** What to try in the Try the bot channel: the commands that work for real here with nothing set up. */
const TRY_HERE = ['help', 'botinfo', 'changelog', 'serverinfo', 'suggest', 'privacy'];

/** The text of the Try the bot post. */
function commandsText() {
  const known = new Set(commandList().map(c => c.name));
  const lines = [
    '# Try the bot',
    'Start with `/demo`. Pick a streamer, a game, a free game or a feed and it shows you the alert the bot would post. Only you can see it and nothing is saved or posted, so poke at anything you like.',
    '',
    'These commands work for real here, so `/suggest new` posts a real suggestion in {ch:suggestions}:',
    ...TRY_HERE.filter(n => known.has(n)).map(n => `\`/${n}\` ${COMMAND_TEXT[n] || ''}`.trim()),
    '',
    'Birthdays, voice leaderboards, streamer and game alerts and the rest only have something to show once a server has set them up, so they are switched off in this server. `/demo` shows you what they look like.',
    'Every command, and what it does, is in {ch:command-list}.',
  ];
  let text = lines.join('\n');
  if (text.length > 1990) text = `${text.slice(0, 1985).replace(/\n[^\n]*$/, '')}\n…`;
  return text;
}

/** The six short rules Discord shows new members to agree to (Server Settings > Onboarding or Safety Setup, where your version has it). */
const RULES_SCREENING = [
  '**Got a question?** Just ask it. Someone will answer when they can, so there is no need to ping anyone.',
  '**Discord\'s Terms** Breaking Discord\'s Terms of Service gets you banned here as well.',
  '**Don\'t DM staff** Only message staff if they have messaged you first. Ask in the server instead.',
  '**Helping others** Help is welcome, as long as you know what you are talking about. If staff have picked something up, leave it with them.',
  '**Pings** Don\'t ping people or staff for no reason. Replies in a post do not need one.',
  '**More rules** The full list is in the rules channel. Short version: be decent, keep it clean and no ads or spam.',
].join('\n');

const POSTS = [
  {
    key: 'start.welcome', channel: 'start', label: 'Start here: welcome',
    text: [
      '# Welcome to the POW-Bot server',
      'This is where POW-Bot lives. It\'s a Discord bot for running a server: moderation and logs, giveaways, welcome posts, voice stats and a fair bit more. If something isn\'t working, you want to try it first, or you just want to see what we\'re up to, you\'re in the right place.',
      '',
      '## Where to go',
      '{ch:get-help} if something isn\'t working or you can\'t work it out',
      '{ch:tickets} to talk to the team in private: help, a bug report or a partnership',
      '{ch:bug-reports} when you think you\'ve found a bug',
      '{ch:suggestions} for ideas',
      '{ch:try-the-bot} to play with the bot without setting anything up',
      '{ch:command-list} for what every command does',
      '{ch:faq} for the questions we get asked a lot',
      '{ch:change-log} for what changed in each version',
      '{ch:roles} to pick the pings you want',
    ].join('\n'),
  },
  {
    key: 'start.about', channel: 'start', label: 'Start here: what the bot does',
    text: [
      '## What the bot does',
      'POW-Bot looks after a server so the owner doesn\'t have to do everything by hand. It does moderation and logs, AutoMod and raid protection, welcome and leave posts, tickets and staff applications, invite tracking, levels, giveaways, role menus, voice stats and rank roles, and alerts for streamers, game updates and free games. There is a lot more in `/setup`.',
      '',
      'You set it all up with `/setup`, and nothing turns on until you say so. `/help` shows what it can do in your server.',
      '',
      'Staff are the coloured names on the right. If you need one, post in {ch:get-help} first. It\'s normally quicker than a ping.',
    ].join('\n'),
  },
  {
    key: 'rules', channel: 'rules', label: 'Rules',
    text: [
      '# Rules',
      'A short list. Be decent and use some common sense and you\'ll be fine.',
      '',
      RULES_SCREENING.replace('The full list is in the rules channel. Short version: be decent, keep it clean and no ads or spam.', 'Be decent: no harassment, hate or personal attacks. Keep it clean: nothing NSFW or gory. No ads, spam or invite links, in channels or DMs. Never share tokens or passwords, yours or anyone else\'s, and we\'ll never ask for yours.'),
      '',
      'Staff have the final say. If you think we got something wrong, say so in {ch:get-help} and a moderator will take another look.',
    ].join('\n'),
  },
  {
    key: 'faq', channel: 'faq', label: 'FAQ',
    text: [
      '# FAQ',
      '**How do I set the bot up?**',
      'Run `/setup` in your server. It takes you through one part at a time, and nothing is switched on until you choose to.',
      '',
      '**Can I try it before adding it?**',
      'Yes. Head to {ch:try-the-bot} and use `/demo`. It\'s all preview, only you see it and nothing gets saved.',
      '',
      '**The bot isn\'t responding.**',
      'Look in {ch:status-updates} first. If it\'s quiet there, check the bot can see and send messages in the channel you\'re using, then start a post in {ch:get-help}.',
      '',
      '**A command says I\'m not allowed.**',
      'Who can use what is set per server, under Who can do what in `/setup`. Whoever runs your server can change it.',
      '',
      '**How do I report a bug?**',
      'Start a post in {ch:bug-reports}. Say what you did, what you expected and what happened instead. Screenshots help.',
      '',
      '**Can it count who invited who?**',
      'Yes. Turn on Invite tracking in `/setup`. It shows who brought each new member and keeps a leaderboard. Members get their own invite link from `/invites`.',
      '',
      '**Can members open tickets or apply for staff?**',
      'Yes, both. Set them up in `/setup` under Tickets and Applications, then post the panel. Everything is off until you switch it on.',
      '',
      '**How do I talk to staff in private?**',
      'Open a ticket in {ch:tickets}. Pick private help, a private bug report or a partnership. If the question could help other people too, post it in {ch:get-help} so the answer stays public.',
      '',
      '**I\'ve got an idea.**',
      'Use `/suggest new` in {ch:suggestions} and people can vote on it.',
      '',
      'Not here? Ask in {ch:get-help} and we\'ll add it.',
    ].join('\n'),
  },
  {
    key: 'announce.first', channel: 'announcements', label: 'Announcements: first post',
    text: [
      '# We\'re open',
      '{role:Announcements}',
      'POW-Bot has a proper home now. New versions and anything big will be posted here, and it stays quiet in between because we only post when there\'s something worth saying.',
      '',
      'Want a ping when something goes up? Pick Announcements in {ch:roles}. For the bot going down or being fixed, see {ch:status-updates}.',
    ].join('\n'),
  },
  {
    key: 'status.first', channel: 'status', label: 'Status: first post',
    text: [
      '# Status',
      'If the bot goes down, gets slow or is being fixed, we say so here. If it\'s quiet, everything\'s fine.',
      'Want a ping when that happens? Pick Status Updates in {ch:roles}.',
    ].join('\n'),
  },
  {
    key: 'suggestions.guide', channel: 'suggestions', label: 'Suggestions: guide', pin: true,
    text: [
      '# Got an idea?',
      'Type `/suggest new` and fill in the form. It shows up here with vote buttons so everyone can say yes or no, and staff mark each one as approved, denied or done.',
      '',
      'It helps if you:',
      '• keep to one idea per suggestion',
      '• say what problem it solves, not only what to add',
      '• have a quick look through what\'s already here first',
    ].join('\n'),
  },
  {
    key: 'commands.guide', channel: 'tryit', label: 'Try the bot: commands', pin: true,
    get text() { return commandsText(); },
  },
  ...Object.entries(COMMAND_GROUPS).map(([group, g]) => ({
    key: `commands.${group}`, channel: 'commands', label: `Command list: ${g.title}`,
    get text() { return commandGroupText(group); },
  })),
  {
    key: 'giveaways.guide', channel: 'giveaways', label: 'Giveaways: guide',
    text: [
      '# Giveaways',
      'They run in this channel. Press the button on one to enter, and when it ends the bot picks the winners and posts them right here.',
      'Don\'t want to miss one? Pick Giveaway Notifications in {ch:roles}.',
    ].join('\n'),
  },
];

/** The text with channel and role tokens turned into links and mentions for this server. Anything it cannot find is left readable. */
function fill(guild, text, names) {
  return String(text)
    .replace(/\{ch:([a-z-]+)\}/g, (m, key) => {
      const target = names[key] || key, words = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const all = [...guild.channels.cache.values()];
      const c = all.find(x => x.name === target || x.name === `〉${key}`) || all.find(x => words(x.name) === words(target));
      return c ? `<#${c.id}>` : `#${key}`;
    })
    .replace(/\{role:([^}]+)\}/g, (m, name) => {
      const r = guild.roles.cache.find(x => x.name === name);
      return r ? `<@&${r.id}>` : `@${name}`;
    });
}

module.exports = { POSTS, fill, commandList, commandsText, commandGroupText, COMMAND_GROUPS, COMMAND_TEXT, RULES_SCREENING };
