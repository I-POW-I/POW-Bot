/**
 * The posts the support server starts with. The bot posts them, remembers where, and the owner can reword any of them from
 * /owner > Support server and have the posted message changed in place.
 *
 * Written the way a person running the server would write them: short, plain, a bit of personality, no sales talk.
 * {ch:key} becomes a link to the channel (the keys are in NAMES in supportKit.js) and {role:Name} a mention of that role.
 * Each text stays under Discord's 2000 characters.
 */

const POSTS = [
  {
    key: 'start.welcome', channel: 'start', label: 'Start here: welcome',
    text: [
      '# Welcome to the POW-Bot server',
      'This is where POW-Bot lives. If you came for help, to report something odd or just to see what we are up to, you are in the right place.',
      '',
      '## Where things are',
      '{ch:rules} the short list of rules',
      '{ch:faq} quick answers to the usual questions',
      '{ch:get-help} something not working? Start a post there',
      '{ch:bug-reports} think you found a bug? Tell us there',
      '{ch:suggestions} got an idea? Drop it in',
      '{ch:commands} try the bot\'s commands without cluttering chat',
      '{ch:roles} pick the pings you actually want',
    ].join('\n'),
  },
  {
    key: 'start.about', channel: 'start', label: 'Start here: what the bot does',
    text: [
      '## What POW-Bot does',
      'It looks after a server so you do not have to do it all by hand. Moderation and logs, AutoMod and raid protection, welcome posts, giveaways, join-to-create voice rooms, suggestions, a voice leaderboard with rank roles, role menus, server templates, plus game and streamer alerts.',
      '',
      'Type `/help` in any server it is in to see everything it can do, and `/setup` (if you manage the server) to switch things on.',
      '',
      'Staff are the people with the coloured names on the right. If you need one, post in {ch:get-help} first. It is usually quicker than a ping.',
    ].join('\n'),
  },
  {
    key: 'rules', channel: 'rules', label: 'Rules',
    text: [
      '# Rules',
      'Not many. Be decent and use some common sense and you will be fine.',
      '',
      '**1. Be kind.** No harassment, hate or personal attacks. Disagree all you like, just do not make it personal.',
      '**2. Keep it clean.** No NSFW, gore or anything else that could get a server removed.',
      '**3. No spam or ads.** That covers invite links and self-promo, in channels and in DMs.',
      '**4. Use the right channel.** Help goes in {ch:get-help}, bugs in {ch:bug-reports}. It keeps everything easy to find.',
      '**5. Do not ping staff for no reason.** We see new posts. Waiting is quicker than pinging.',
      '**6. Keep private things private.** Yours and other people\'s, tokens and passwords most of all. We will never ask for yours.',
      '**7. Follow Discord\'s Terms and Community Guidelines.** They apply here too.',
      '',
      'Staff have the final say. If you think we got something wrong, message a moderator politely and we will have another look.',
    ].join('\n'),
  },
  {
    key: 'faq', channel: 'faq', label: 'FAQ',
    text: [
      '# FAQ',
      '**How do I set the bot up?**',
      'Run `/setup` in your server. It walks you through each part, and nothing is switched on until you say so.',
      '',
      '**The bot is not responding.**',
      'Check {ch:status-updates} first. If nothing is posted there, make sure the bot can see and write in that channel, then start a post in {ch:get-help}.',
      '',
      '**A command says I am not allowed to use it.**',
      'Who can use what is set per server under `/setup`, in the Who can do what part. Ask whoever runs your server.',
      '',
      '**How do I report a bug?**',
      'Start a post in {ch:bug-reports}. Say what you did, what you expected and what happened instead. Screenshots help.',
      '',
      '**Can I ask for a feature?**',
      'Yes, that is what {ch:suggestions} is for. Use `/suggest` and people can vote.',
      '',
      'Not covered here? Ask in {ch:get-help} and we will add it.',
    ].join('\n'),
  },
  {
    key: 'announce.first', channel: 'announcements', label: 'Announcements: first post',
    text: [
      '# 5.16.0 is out',
      '{role:Announcements}',
      'Two changes this time.',
      '',
      '**Giveaways can have their own wording.** Every giveaway can now carry its own post text and its own message for the winners, set from the `/giveaway` panel under Own wording.',
      '',
      '**Servers can reword a few things.** The verification message, the Do not post warning, welcome and leave text and the names of temporary voice rooms can each be changed right where you set them up.',
      '',
      'Spotted something off? {ch:bug-reports} is the place.',
    ].join('\n'),
  },
  {
    key: 'status.first', channel: 'status', label: 'Status: first post',
    text: [
      '# Status',
      'This is where we post if the bot goes down, is slow or is being fixed. If it is quiet in here, things are fine.',
      'Want a ping when something happens? Pick {role:Status Updates} in {ch:roles}.',
    ].join('\n'),
  },
  {
    key: 'suggestions.guide', channel: 'suggestions', label: 'Suggestions: guide', pin: true,
    text: [
      '# Got an idea?',
      'Use `/suggest` and type it out. It shows up here with vote buttons, and everyone can say yes or no. Staff mark each one as approved, denied or implemented.',
      '',
      'A few things that help:',
      '• One idea per suggestion.',
      '• Say what problem it fixes, not just what to add.',
      '• Have a quick look through what is already here first.',
    ].join('\n'),
  },
  {
    key: 'commands.guide', channel: 'commands', label: 'Commands: guide', pin: true,
    text: [
      '# Commands',
      'Use the bot here so the other channels stay tidy. `/help` lists everything the bot can do.',
    ].join('\n'),
  },
  {
    key: 'giveaways.guide', channel: 'giveaways', label: 'Giveaways: guide',
    text: [
      '# Giveaways',
      'Giveaways run in this channel. Press the button on one to enter. When it ends the bot picks the winners and posts them right here.',
      'Do not want to miss one? Pick {role:Giveaway Notifications} in {ch:roles}.',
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

module.exports = { POSTS, fill };
