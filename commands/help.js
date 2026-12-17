const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder,
  MessageFlags, InteractionContextType,
} = require('discord.js');
const { isBotAdmin } = require('../src/permissions');

const BLUE = 0x5865F2;

const CATEGORIES = [
  {
    id: 'start', label: 'Getting started',
    text: [
      '**`/setup`**: set up the whole bot in one place: voice panel, logs, welcome and leave posts, verification, streamer, game and free game alerts. It shows a checklist and checks my permissions. Wherever it asks for a channel there is a **Make #name for me** button, so you do not have to create it by hand. *(Manage Server)*',
      '**`/help`**: this guide.',
      '**Switchboard**: **`/setup` > Bot settings > Switchboard** lists every feature with its state and lets you switch it on or off. Switching one off keeps its settings.',
      '**`/botinfo`**: version, uptime and ping, with links to the support server and invite.',
      '**Fix guides** and **Permission check** in **`/setup`** explain what to do when the bot is missing a permission, and **Command rules** controls who sees which commands and how often members can use them.',
      '',
      'Members don\'t need any commands. The optional **voice panel** gives them voice stats, the leaderboard and their own card in one place.',
    ],
  },
  {
    id: 'panel', label: 'Voice panel',
    text: [
      'The panel shows which channel I am in and for how long, and updates by itself. Its title is the channel I am in.',
      '**Join**: choose the voice channel I should join (yours, or any other). *(Manage Server, or a role set in /setup > Who can do what)*',
      '**Move**: pick another channel and confirm. *(same as Join)*',
      '**Leave**: confirm and I leave. *(same as Join)*',
      '**My card**: your voice time, sessions, streaks (current and longest), busiest day, streaming time (and how much of it someone else was in the call) and favourite channel, the hours you are usually in voice (with a chart), and your muted and deafened time. **User lookup** shows the same for another member. Hide yours from other people with `/privacy`.',
      '**Busy times**: how many people are in voice now, how many usually are at this time, and when it is busiest.',
      '**Weekly recap**: the last 7 days in voice.',
      '**Leaderboard**: who has spent the most time in voice, for all time, the last 30 days or the last 7 days.',
      '**Server Wrapped**: the server\'s year in numbers.',
      '**More**: **My Server Time Wrapped** (your own year: voice time, messages, reactions, streaks, favourite channels and more) and **User lookup**.',
      '',
      'Messages and reactions only appear in Wrapped if staff switch on counting in **`/setup` > Wrapped**. Only numbers are kept, never what anyone wrote.',
      '',
      'Post or move the panel in **`/setup` > Voice panel**. There you can also pick which buttons it has and how it looks, and let me post a small control card in a call\'s own text chat when I join.',
      '',
      '**`/voice`**: Join, Move and Leave in a private panel, for servers that have no voice panel. *(same people as the Join button)*',
      '**`/stats`**: your card, a member\'s card, busy times, the weekly recap and Wrapped, in a private panel. Staff can limit it to one channel in **`/setup` > Stats command**, so people can choose to post an answer for everyone.',
    ],
  },
  {
    id: 'alerts', label: 'Alerts and games',
    text: [
      '**`/streamers`**: who this server watches and who is live now. Staff manage the list from the button, or in **`/setup` > Streamer alerts** (Twitch, Kick, YouTube).',
      '**`/free-games`**: what is free right now on Epic, Steam and GOG. Staff turn the alerts on in **`/setup` > Free game alerts**.',
      '**`/game-updates`**: the games this server gets patch notes for. Staff add games in **`/setup` > Game update alerts** (Steam, Minecraft Java and Bedrock, Riot or any RSS feed).',
      '**Feeds**: staff follow a subreddit, any RSS or Atom feed, a YouTube channel (videos, or Shorts only) in **`/setup` > Feeds**. New posts go to a channel you pick, as an embed or just the link, with an optional role ping and word filters. Only posts that appear after you add a feed are sent. A feed that keeps failing pauses itself and says why. Adult subreddits only go to age-restricted channels.',
    ],
  },
  {
    id: 'mod', label: 'Moderation',
    text: [
      'For staff. Each command needs the matching Discord permission, and every action becomes a numbered case with a reason, recorded in the mod log.',
      '',
      '**`/warn`**, **`/timeout`**, **`/untimeout`**, **`/kick`**, **`/softban`**, **`/ban`**, **`/unban`**: act on a member. The member is sent a short message with the reason (staff can turn that off in **`/setup` > Moderation**).',
      '**`/softban`** bans and unbans straight away, which deletes their recent messages. They can rejoin.',
      '**`/case`**: look up a case by number, or change its reason.',
      '**`/history`**: every case for one member.',
      '**`/lock`**, **`/unlock`**, **`/slowmode`**: control a channel.',
      '**`/poll`**: opens a panel where you write the question and choices and pick how long it stays open. Members vote with one click (needs Manage Messages).',
      '**`/purge`**: delete up to 100 messages.',
      '',
      'Bans, kicks and timeouts done by hand in Discord are recorded as cases too. **`/setup` > Security Check Point** adds a trap channel that catches spam bots and hacked accounts.',
      '',
      '**Raid protection**: **`/setup` > Raid protection**. Detects a flood of new joins (you choose how many, how fast), then alerts staff or starts **raid mode**: new accounts you choose are kicked, timed out or banned and invites are paused. Also an account age gate. Turn raid mode on or off yourself with **`/raidmode`**. *(Manage Server)*',
      '**AutoMod**: **`/setup` > AutoMod**. Switch on filters for invite links, scam links, all links, message spam, mass mentions, capitals, emoji and your own blocked words. Each has its own response (delete, warn or time out), strikes add up to a timeout, and staff, roles and channels you pick are ignored. One button also adds Discord\'s own built-in AutoMod rules.',
    ],
  },
  {
    id: 'members', label: 'Members and verification',
    text: [
      '**Verification**: set it up in **`/setup` > Verification**: verified role, human check, optional quarantine role, minimum account age and auto-remove. Staff get a detailed log. Approve and Kick buttons on that log are an option (**Staff buttons**), shown once verification is set up, and they close as soon as the member verifies. **Reset verification** puts everything back to off. Discord\'s own rules screening and onboarding can do this job instead.',
      '**Welcome and leave**: **`/setup` > Welcome & leave**. Choose the channel, then pick how each post looks (image, embed, both or message), an image style (with the member\'s profile banner, animated or not, behind it if you like), and your own wording with placeholders like `{ordinal}` and `{accountage}`. **Extras** adds a private welcome message and a welcome-back line. **Preview** shows exactly what will be posted.',
      '**Auto roles**: **`/setup` > Auto roles**. Roles every new member gets (and a role for new bots), straight away, after a wait, or only after they accept Discord\'s rules screening, finish its onboarding or pass verification. You can ask for a minimum account age, skip people who come back, and log it. Roles members pick for themselves go in **Role menus**.',
      '**`/members overview | recent | pending | lookup`**: who is in the server and what\'s happening. *(Manage Server)*',
      '**`/purge`**: delete up to 100 messages. *(Manage Messages)*',
      '**Logs**: set in **`/setup` > Logs**. Pick a log, choose its channel, and switch each kind of event on or off. **Server changes** records channels, roles, nicknames, emoji, invites, threads, webhooks, AutoMod and server settings, with who did it. Everything the bot posts can be sent as images or embeds: **`/setup` > Display** picks it for everything or one area. Message logs can ignore channels, roles, people and bots (**Ignore lists**), voice logs can switch each kind of event off, and Server changes can go to a separate channel for each kind (**Route by kind**). To log deleted and edited messages, new messages are kept for 7 days, then deleted automatically.',
      '',
      'Verification only uses what Discord shows about an account. No emails, IPs or locations.',
    ],
  },
  {
    id: 'community', label: 'Community tools',
    text: [
      'Set these up in **`/setup` > Community & voice** (Suggestions, Custom replies, Scheduled posts, Stat channels, Events), **Members & roles** (Birthdays). Levels, Starboard, Counting, Sticky messages and AFK are in the next topic. Each one can be switched off by the bot owner for a server.',
      '**Birthdays**: members save theirs with **`/birthday`**, friends can add one there too, and the bot posts on the day (with an optional birthday role). The same panel shows the coming birthdays and lets you lock, remove or set the time zone of yours.',
      '**Giveaways**: **`/giveaway`** opens a panel. Start a giveaway with one prize or several (each with its own winners), a length, a later start and an optional repeat. Pages cover who can enter (role, voice time, account age, time in the server, messages, roles that cannot enter or skip the rules, bonus entries), how the post looks (look A or B, colour, button text and colour, banner, your own wording for the post and the winner message, roles to ping), and extras (a minimum number of entrants, roles for winners, a message to winners, a time to claim with an automatic new winner). The same panel edits a running giveaway, ends it, deletes it without winners, rerolls any number of winners, shows who entered, and keeps templates. *(Manage Server, or a role set in /setup > Who can do what)*',
      '**Suggestions**: members post with **`/suggest new`** (a form with a title and details, and anonymous if the server allows it) and everyone votes with buttons. **`/suggest top`** and **`/suggest mine`** show the best and your own. Staff decide with the **Manage** button on each post or **`/suggestion`** (Approved, Considered, Denied, Implemented or Duplicate, with a reason), and the author is told. A server can have staff look at each one before it is posted, set limits and roles, choose the look, and give each one a discussion thread.',
      '**Events**: **`/event`** opens a panel that plans a Discord event (voice, stage or somewhere else) with an RSVP post (Going, Maybe, Can\'t go), an optional people limit and waiting list, and reminders. The bot makes the next one when it repeats. *(Manage Events)*',
      '**Custom replies**: your own commands and keyword replies. Members run commands with **`/reply`**.',
      '**Scheduled posts**: a message sent once, daily, weekly or monthly. **Stat channels**: locked voice channels whose name shows a number, such as members, people online or people in voice.',
      '**Join to create**: members join a hub channel and get their own voice room. The owner of a room runs it from the message with buttons in the room\'s chat: rename, set a limit, lock, turn chat on or off, or claim it if the creator left. Staff choose the name pattern, the starting limit, room chat, blocked words and the wait between rooms in **`/setup` > Join to create**.',
      '',
      'Staff can change the wording of a few messages where they are set up: the verification message (**`/setup` > Verification > Look and wording**), the Do not post in this channel warning, the welcome and leave text, and temporary voice room names. The rest of the bot\'s wording is set by the bot owner.',
    ],
  },
  {
    id: 'levels', label: 'Levels, templates and Onboarding',
    text: [
      '**Levels**: **`/setup` > Levels**. Members earn xp for chatting and for time in voice, and **`/rank`** shows their card. Staff set the xp, where level-ups go, the card look and level roles at any levels. **`/leaderboard`** can rank by level. Also in Community & voice: **Starboard** (well-liked messages copied to a showcase channel), **Counting game**, **Sticky messages** (a note kept at the bottom of a channel) and **AFK notes** (**`/afk`**). **`/remind`** sends you a note later, and needs no setup.',
      '**Templates**: **`/setup` > Templates** saves this server\'s roles, categories, channels and permissions (Manage Server), edits a saved one, and adds one to a server (Administrator). Adding shows a plan first: every role and channel can be created, kept, replaced, renamed into one you already have, or skipped, and nothing changes until you press Apply. Anything the template does not have can be deleted too, after a second confirmation and a saved snapshot, and the whole thing can be undone for a day. There are five ready-made starters, and a template can carry some of the bot\'s own settings. Share one with a code or in the searchable library (the bot owner reviews it first); like and report library templates.',
      '**Discord Onboarding**: **`/setup` > Discord Onboarding** shows and edits Discord\'s own onboarding (Server Settings > Onboarding): the default channels and the questions new members answer, where each answer can give roles and add channels. Changes wait in a working copy until you press **Save to Discord**, and the last save can be put back for an hour. *(Manage Server and Manage Roles)*',
    ],
  },
  {
    id: 'support', label: 'Tickets and applications',
    text: [
      'Set these up in **`/setup` > Tickets & alerts**. Both are off until you switch them on, and both keep your settings if you switch them off again.',
      '',
      '**Tickets**: members press a button on a panel you post and get a private channel with your staff. You choose the categories (each with its own staff, wording and an optional form, which can have dropdowns, answer checks and questions that depend on an answer), help shown before a ticket opens, the panel look, who can close or reopen a ticket, a transcript saved when it closes, a rating, and a log of what happens. Staff claim a ticket with a button, escalate it to another team, and save a transcript as HTML, text, CSV or JSON.',
      '**`/ticket`**: `mine` lists your own tickets, `close` closes the one you are in, and staff can `add` or `remove` someone or see `stats`.',
      '',
      '**Applications**: members press a button on a panel and answer your questions, in a form or in a direct message. Each position has its own questions (dropdowns, answer checks, questions that depend on an answer, and an optional rule that stops an application), rules (waiting time, one at a time, withdraw) and a review post for your team with Accept, Decline and Open ticket with user buttons. The member is told what happened.',
      '**`/apply`**: `new` starts an application and `mine` shows yours and what happened to them.',
    ],
  },
  {
    id: 'invites', label: 'Invites and message builder',
    text: [
      '**Invite tracking**: **`/setup` > Invites**. The bot sees which invite each new member used and keeps counts for who brought them (here, left, fake and bonus), with rules for new accounts, people who leave at once and people who come back. Staff can give roles at set counts and post joins in a log. **`/invites show | leaderboard | link`** are for everyone, and `who`, `adjust` and `reset` are for staff. It needs the **Manage Server** permission.',
      '**Message builder**: **`/setup` > Message builder**. Write your own post with a title, text, an image, a colour and up to five buttons (a link, a role members can take or drop, or a private reply), and post it in any channel. You can change it later and the posted message updates. **Send by DM** sends a message to members by direct message (test it on yourself first, and each DM has a Stop button).',
    ],
  },
  {
    id: 'protect', label: 'Safety and protection',
    text: [
      '**Anti-nuke**: **`/setup` > Anti-nuke**. Watches for someone deleting lots of channels or roles, or banning and kicking in bulk, and alerts staff, takes their powerful roles away, kicks or bans them. The first deleted channel or role saves a snapshot straight away, so the server can be put back.',
      '**Snapshots**: **`/snapshot save`** and **`restore`** keep a copy of the server\'s roles and channels. They can also be taken on a schedule. Restoring takes a safety copy first. *(Administrator)*',
      '**Protection levels**: **`/setup` > Protection levels** sets Raid protection, AutoMod and Anti-nuke together. Pick Light, Standard or Strict, see what it would change first, and undo the last change. It never touches your channels, roles or word lists.',
      '**`/lockdown`**: the panic button. Stops everyone from sending messages in every channel until you lift it. *(Manage Server)*',
      '**`/serverhealth`**: a check-up with inactive members, unused roles, powerful roles, permission problems, logs that are not set up and staff activity.',
      '**Staff digest**: a weekly summary of joins, leaves and moderation for staff, set in **`/setup` > Staff digest**.',
    ],
  },
  {
    id: 'info', label: 'Information',
    text: [
      'Server staff can turn on **role rewards** for voice time in **`/setup` > Voice leaderboard**: pick a ladder (or make your own) and I create the roles. You can also have the leaderboard posted weekly or monthly.',
      '',
      '**`/leaderboard`**: the voice time ranking for this server, or the level ranking when levels are on.',
      '**`/rank`**: your level card, or another member\'s.',
      '**`/remind`**: ask me to remind you later, like `/remind me in:30m about:stretch`. **`/afk`**: leave a note for people who mention you.',
      '**`/changelog`**: what changed in the bot, newest first.',
      '**`/privacy`**: see what the bot has stored about you and delete it.',
      '**`/serverinfo`**: details about this server.',
      '**`/botinfo`**: version, uptime and ping, how many servers the bot is in, and how long it has been in voice in this server. Links to the support server and invite are under it. The bot owner also gets the full system details privately.',
    ],
  },
];

const OWNER_CATEGORY = {
  id: 'owner', label: 'Bot owner',
  text: [
    '**`/owner`** opens your private control panel. Everything is a section in one menu:',
    '**Overview**: system, usage, services and safety settings.',
    '**Servers**: every server, details, leave or block.',
    '**Alerts**: where errors and changes go, mute, console digest, memory restart.',
    '**Bot status**: add, edit, reorder and remove the rotating status line.',
    '**Announcements**, **Features** (maintenance mode and every feature switch), **Blocked users and servers**, **Recent changes**.',
    '**Messages**: reword anything the bot says, or lock a message so servers cannot change it. **Scheduled tasks**, **Server inspector** (one server\'s settings, permission problems and recent warnings) and **Restore from backup** are in the same menu.',
    '**Feeds**: how every server\'s feeds are doing, a switch for Reddit, RSS, YouTube and Shorts, and a check that reads a real example of each from the machine the bot runs on. **Templates**: the review queue for templates servers want to share. **Servers** > **Limits** raises or lowers what one server may create.',
    '**Settings** (on a server\'s page): everything that server has saved, in words. Change the common settings from that server\'s own channels and roles, reset an area or the whole server (settings and watch lists only, never member data), and undo a reset for 7 days. **Features** can also be put in **beta** for chosen servers. **Blocked** users and servers can be blocked for a set time.',
    '**Announcements** can be scheduled (once, daily or weekly). **Recent changes** can be exported as a CSV file. **Owner tools** > **Erase a member** does what `/privacy` does, for one person, in every server or one. After you send a backup file to **Restore from a backup**, you can restore everything or only one server.',
    'On the home screen: **Restart bot**, **Console logs** and **Send digest**. In Alerts, **Digest and memory** sets how often the digest is sent and whether it goes to your webhook, your DMs or both.',
  ],
};

const categoriesFor = (userId) => isBotAdmin(userId) ? [...CATEGORIES, OWNER_CATEGORY] : CATEGORIES;

function buildHome(userId) {
  const cats = categoriesFor(userId);
  const embed = new EmbedBuilder()
    .setColor(BLUE)
    .setTitle('POW-Bot help')
    .setDescription('Pick a topic below. Admins: start with **`/setup`**.\n\n' + cats.map(c => `**${c.label}**`).join('\n'));
  const menu = new StringSelectMenuBuilder().setCustomId('help:cat').setPlaceholder('Choose a topic…')
    .addOptions(cats.map(c => ({ label: c.label, value: c.id })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

function buildCategory(userId, id) {
  const cats = categoriesFor(userId);
  const cat = cats.find(c => c.id === id) || cats[0];
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(cat.label).setDescription(cat.text.join('\n'));
  const menu = new StringSelectMenuBuilder().setCustomId('help:cat').setPlaceholder('Choose a topic…')
    .addOptions(cats.map(c => ({ label: c.label, value: c.id, default: c.id === cat.id })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('How to use the bot and what each command does')
    .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM),

  async execute(interaction) {
    return interaction.reply({ ...buildHome(interaction.user.id), flags: [MessageFlags.Ephemeral] });
  },

  /** Category menu. Returns true when handled. */
  async handleComponent(interaction) {
    if (!interaction.isStringSelectMenu() || interaction.customId !== 'help:cat') return false;
    await interaction.update(buildCategory(interaction.user.id, interaction.values[0]));
    return true;
  },

  _buildHome: buildHome, _buildCategory: buildCategory,
};
