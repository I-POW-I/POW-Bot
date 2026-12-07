/**
 * The posts the support server starts with. The bot posts them, remembers where, and the owner can reword any of them from
 * /owner > Support server and have the posted message changed in place.
 *
 * Written the way a person running the server would write them, not the way a brochure does.
 * {ch:name} becomes a link to the channel (the name as it is written in supportKit.js, without the 〉) and {role:Name} a mention
 * of that role. Each text stays under Discord's 2000 characters.
 *
 * The Commands post is not typed out here: it is built from the commands folder, so a new command shows up in it by itself.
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
      if (!HIDDEN.has(j.name)) out.push({ name: j.name, description: j.description, everyone: j.default_member_permissions == null });
    } catch { /* a command that does not load is left out of the post */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The text of the Commands post: what anyone can use (with a line on each), then what staff use (names only). */
function commandsText() {
  const all = commandList(), everyone = all.filter(c => c.everyone), staff = all.filter(c => !c.everyone);
  const lines = [
    '# Try the bot',
    'Start with `/demo`. Pick a streamer, a game, a free game or a feed and it shows you the alert the bot would post. Only you can see it and nothing is saved or posted, so poke at anything you like. The commands below work for real, so `/suggest` posts a real suggestion.',
    '',
    '## For everyone',
    ...everyone.map(c => `\`/${c.name}\` ${c.description.replace(/\.$/, '')}`),
  ];
  if (staff.length) lines.push('', '## For staff and server owners', 'These only show up for people with the right permissions, and in your own server `/setup` decides who gets which.', staff.map(c => `\`/${c.name}\``).join(' '));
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
      '{ch:bug-reports} when you think you\'ve found a bug',
      '{ch:suggestions} for ideas',
      '{ch:try-the-bot} to play with the bot without setting anything up',
      '{ch:faq} for the questions we get asked a lot',
      '{ch:roles} to pick the pings you want',
      '',
      'Leave {ch:do-not-post} alone. It\'s there to catch scam accounts, and posting in it gets you removed.',
    ].join('\n'),
  },
  {
    key: 'start.about', channel: 'start', label: 'Start here: what the bot does',
    text: [
      '## What the bot does',
      'POW-Bot looks after a server so the owner doesn\'t have to do it all by hand. The main parts are moderation and logs, AutoMod and raid protection, welcome and leave posts, giveaways, join-to-create voice rooms, suggestions, role menus, a voice leaderboard with rank roles, and alerts for streamers, game updates and free games.',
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
      '**I\'ve got an idea.**',
      'Use `/suggest` in {ch:suggestions} and people can vote on it.',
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
      'Type `/suggest` and write it out. It shows up here with vote buttons so everyone can say yes or no, and staff mark each one as approved, denied or done.',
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
      const target = names[key] || key;
      const c = [...guild.channels.cache.values()].find(x => x.name === target || x.name === `〉${key}`);
      return c ? `<#${c.id}>` : `#${key}`;
    })
    .replace(/\{role:([^}]+)\}/g, (m, name) => {
      const r = guild.roles.cache.find(x => x.name === name);
      return r ? `<@&${r.id}>` : `@${name}`;
    });
}

module.exports = { POSTS, fill, commandList, commandsText, RULES_SCREENING };
