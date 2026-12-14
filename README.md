# POW-Bot

A Discord bot that stays in a voice channel 24/7, keeps call timers running, logs voice activity and message changes, and gives servers a leaderboard, alerts, verification and a live control panel. One `/setup` command configures everything for server staff, and one `/owner` command gives the bot owner full control.

---

## What it does

- Joins a voice channel and stays connected, with automatic rejoin after a restart or a dropped connection
- Live voice control panel with Join, Move and Leave (with pickers and confirmations), plus Leaderboard and My card buttons and a More menu (busy times, weekly recap, Wrapped, lookup). Staff choose which extra buttons it has, which go in the menu, and whether it is a container, an embed or the classic look. The bot can also post a control card in the text chat of the call it joins, with its own look, wording and who can press it
- Voice leaderboard (all time, 30 days, 7 days) with optional role rewards and an optional weekly or monthly post
- Levels: xp from chatting and from time in voice, a rank card picture (`/rank`), level roles at any levels you choose, a level leaderboard, and a Members screen to set or reset a level
- Small community tools: `/remind` (a note to yourself, back in a private message or the channel), `/afk` notes, a starboard, a counting game and sticky messages
- Logs for voice activity, deleted and edited messages, members (joins, leaves, kicks, bans and softbans, with who did it and why) and server changes (channels, roles, emoji, invites, threads, AutoMod and more, with who did it), plus what the bot's own protection did (Do not post catches, message filters, raid and anti-nuke alerts). Every log can be switched on and off by kind of event (51 kinds, each explained, with a warning for what switching it off means) and each kind can go to its own channel. Staff choose who is recorded (members, staff, other bots, the bot itself), what to ignore (people, bots, roles, channels), pick a ready-made set or let the bot create the log channels. The bot owner can lock a server's log settings. The live panel, My card and member cards, Wrapped, busy times, the weekly recap, the leaderboard and streamer and free game posts are drawn images; everything else (verification, reaction roles, help, setup, polls, announcements, logs) is an embed. Each server can switch the picture cards to embeds with /setup > Display > Card style
- Welcome and leave posts: image, embed or both, five image styles, the member's own profile banner (animated ones too) as the image background if you like, welcome-back for returning members and a welcome message
- Human verification: the code is typed in a form, a direct message or the verification channel, whichever the server picks. Optional Approve and Kick buttons for staff, quarantine and auto-removal, and a Reset verification button
- Auto roles: roles every new member gets (and a role for new bots), straight away, after a wait, or after they accept Discord's rules screening, finish its onboarding or pass verification, with an optional minimum account age, a choice for members who come back, and a log channel
- Role menus (members pick their own roles) as a drop-down, buttons or reactions, in normal, unique, add-only or remove-only mode, with their own label, emoji, description and a most-people limit for each role, a required role and a role limit, roles that run out after a set time, more than 25 roles (a drop-down for each 25), a Clear my roles button, sorting, and a Check and fix button, and polls. A menu can be changed after it is posted
- Join-to-create voice rooms: the owner of a room runs it from the message with buttons in the room's chat (rename, limit, lock, chat on or off, claim). Staff set the name pattern, starting limit, room chat, blocked words and the wait between rooms
- Moderation: warn, timeout, kick, softban, ban and unban as numbered cases with a history and a mod log, plus lock and slowmode
- Security Check Point: a trap channel that catches spam bots and hacked accounts and softbans, kicks, bans or times them out (staff choose). The warning is a short container with the bot's picture and a button showing how many it has caught; the button opens a private stats page with this server's totals, the totals across every server and a small joke
- Raid protection: join-flood detection, raid mode with invite pause, account age gate, `/raidmode`
- AutoMod: filters for invites, scam links, links, spam, mentions, capitals, emoji and your own words, with strikes, plus one-click Discord built-in rules
- Streamer alerts (Twitch, Kick, YouTube), free game alerts (Epic, Steam, GOG) and game update alerts (Steam, Minecraft, Riot, any RSS feed)
- Feeds: follow a subreddit, any RSS or Atom feed, a YouTube channel (videos, or Shorts only) and post what is new as an embed or a link, with a role ping and word filters. Only posts that appear after the feed was added are sent, and a feed that keeps failing pauses itself
- Server templates: save a server's roles, categories, channels and permissions, edit them, and add them to a server through a plan that gives every role and channel a choice (create, keep, replace, rename, skip, and delete if an Administrator allows it, after a second confirmation and a saved snapshot). Five ready-made starters, optional bot settings that can be undone, a share code, and a searchable library (categories, sorting, likes, reports) the bot owner reviews first
- Protection levels (Light, Standard, Strict) that set Raid protection, AutoMod and Anti-nuke together, command rules with cooldowns, fix guides and a permission check
- Discord Onboarding from the bot: read and edit the server's real Onboarding (default channels, questions, the roles and channels each answer gives) in `/setup`, save it to Discord in one go, and put it back for an hour if you change your mind
- Tickets: a panel with buttons or a menu opens a private channel for your staff. Each kind of ticket (make your own, or start from a preset) has its own staff, wording, ticket names, open and closed category and an optional form, with dropdown questions, answer checks and questions that only show for some answers. It can also show a help message or answer a question before the ticket opens. Staff claim, escalate to another team, add people, set a priority, keep private notes, close and reopen. The bot can answer common questions inside a ticket from words you choose, saved replies are one command away, a transcript (HTML, text, CSV or JSON) is saved when it closes, response times show in the stats, closed tickets can be deleted later, members can rate the help, and logs record what happened, each kind in its own channel if you like
- Applications: members apply for the positions you open, in a form or in a direct message. Each position has its own questions (dropdowns, answer checks, questions that depend on an answer, and an optional rule that declines on its own) and rules, each answer sits in its own block, new ones wait in a channel (one per position if you like) and move to Accepted or Denied when the team decides, with roles given or taken away, saved reasons, reminders for the waiting ones, and the member told what happened
- Invite tracking: who invited each new member, with counts for here, left, fake and bonus invites, rules for new accounts, people who leave at once and people who come back, an optional alert when one inviter brings in many members quickly, roles at set counts, personal invite links, a log of joins and `/invites`
- Message builder: write your own posts with a title, text, colour, images and up to five buttons (a link, a role members can take or drop, or a private reply), post them in any channel and change them later
- A Switchboard in `/setup` that lists every feature with its state (and the Discord settings check shows what Discord already does) without losing its settings
- Giveaways with several prizes and winner tiers, entry rules (role, voice time, account age, time in the server, messages, blocked and skip roles), bonus entries, a minimum number of entrants, winner roles and messages, claim time with an automatic new winner, repeats and templates. Birthdays, suggestions with votes, server events, custom commands and replies, scheduled posts, and stat channels (members, people online, people in voice and more)
- Anti-nuke, server snapshots you can restore, a lockdown panic button, a server health check-up and a weekly staff digest
- Almost every message the bot sends can be reworded by the bot owner: pick a ready-made version, edit it, or write your own. Servers can change the verification message, the Do not post in this channel post, each giveaway's own post and winner wording, the welcome and leave text, and the names of temporary voice rooms, and the owner can unlock more
- Owner tools: announcements (now or scheduled), status editor, maintenance mode, alerts, usage stats, server inspector and per-server report, posted-messages list with update buttons, Health with freeze, restart and slow-answer history, a Discloud section (RAM, snapshots, database, terminal; bot owner only), a settings editor for any server (read, change, reset with a 7-day undo), feed monitor with a switch for each source, template review queue, beta features, per-server limits, temporary blocks, scheduled tasks, erasing one member, an export of recent changes, weekly backups with restore of everything or one server

---

## Commands

| Command | What it does | Who |
|---|---|---|
| `/setup` | Set up everything in one place, in five menus (members & roles, safety & moderation, community & voice, tickets, applications & alerts, bot settings), with a "Start here" list and a permission check, and a "Make it for me" button next to every channel picker | Manage Server, or a role set in Who can do what |
| `/help` | What every command does, by topic | Everyone |
| `/leaderboard` | Voice time ranking for the server, or the level ranking when levels are on | Everyone |
| `/rank` | Your level card, or another member's | Everyone |
| `/remind` | `me` sets a reminder (like `30m` or `2 hours`), `list` shows yours, `cancel` removes one | Everyone |
| `/afk` | Leave a note for anyone who mentions you, until you write again (when a server turns it on) | Everyone |
| `/stats` | Opens a panel for My card, lookup, busy times, the weekly recap and Wrapped. Staff choose whether it only works in one channel or anywhere | Everyone |
| `/voice` | Join the bot to a voice channel, move it to another, or make it leave | Manage Server, or a role set in Who can do what |
| `/changelog` | What changed in the bot recently | Everyone |
| `/privacy` | See what the bot has stored about you, and delete it | Everyone |
| `/serverinfo` | Details about the server | Everyone |
| `/members` | Overview, recent joins and leaves, unverified members, lookup | Manage Server, or a role set in Who can do what |
| `/botinfo` | Version, uptime, ping, server count and time in voice here, with support and invite links (the bot owner also gets the system details privately) | Everyone |
| `/streamers`, `/game-updates`, `/free-games` | What the server follows. Staff get a Manage button | Everyone |
| `/warn` `/timeout` `/untimeout` `/kick` `/softban` `/ban` `/unban` | Moderation actions. Each one is a numbered case, recorded in the mod log, and the member is sent the reason | Matching Discord permission |
| `/case`, `/history` | Look up a case, or a member's whole record | Timeout Members |
| `/lock` `/unlock` `/slowmode` | Control a channel | Manage Channels |
| `/poll` | Opens a panel to post a poll (Discord's own, with live votes) | Manage Messages |
| `/purge` | Delete up to 100 messages | Manage Messages |
| `/raidmode` | Turn raid mode on or off, or see its state | Manage Server, or a role set in Who can do what |
| `/birthday` | Opens a panel to save, show and manage birthdays | Everyone |
| `/suggest new` | Post a suggestion for everyone to vote on (a form with a title and details) | Everyone |
| `/suggest top` | The open suggestions with the most votes | Everyone |
| `/suggest mine` | Your own suggestions and what happened to them | Everyone |
| `/reply` | Run one of the server's custom commands | Everyone |
| `/giveaway` | Opens a panel to start, edit, end, delete and reroll giveaways, see who entered and keep templates | Manage Server, or a role set in Who can do what |
| `/suggestion` | Opens a panel to decide what happens to a suggestion (the Manage button on each post does the same) | Manage Server, or a role set in Who can do what |
| `/event` | Opens a panel to plan server events with an RSVP post (Going, Maybe, Can't go), a people limit, reminders and templates | Manage Events |
| `/ticket` | `mine` lists your tickets, `close` closes the one you are in. Staff can also `claim`, `unclaim`, `assign`, `add`, `remove`, `rename`, `move`, `escalate`, `priority`, `note`, `notes`, `transcript` (pick HTML, text, CSV or JSON), `closerequest`, `open`, `delete`, `info`, `reply` (saved replies) and see `stats` | Everyone (staff for the staff ones) |
| `/panel` | Post or refresh one of the server's ticket panels in its channel | Staff, or a role set in Who can do what |
| `/apply` | `new` starts an application for an open position, `mine` shows yours and what happened | Everyone |
| `/application` | For reviewers: `pending`, `review`, `history`, `stats`, `blacklist` (add, remove, list) and `export` | Staff, or a role set in Who can do what |
| `/invites` | `show`, `leaderboard` and `link` for everyone. `who`, `adjust` and `reset` for staff | Everyone (Manage Server, or a role set in Who can do what, for the staff ones) |
| `/serverhealth` | A check-up of the server | Manage Server, or a role set in Who can do what |
| `/snapshot` | Save or restore a copy of the roles and channels | Administrator, or a role set in Who can do what |
| `/lockdown` | Stop everyone sending messages in every channel | Manage Server, or a role set in Who can do what |
| `/owner` | The owner control hub | `OWNER_IDS` / `ADMIN_IDS` only |

---

## Bot owner: Discord Developer Portal

- **Bot page, Privileged Gateway Intents:** switch on Presence (for the "people online" stat channel), Server Members and Message Content. A public bot in more than 100 servers needs Discord's approval for each of them.
- **Installation page, default install permissions:** the bot uses Attach Files, Ban Members, Connect, Create Polls, Create Public Threads, Embed Links, Kick Members, Manage Channels, Manage Events, Manage Messages, Manage Roles, Manage Server, Mention Everyone, Moderate Members, Pin Messages, Read Message History, Send Messages, Send Messages in Threads, Speak, Use Slash Commands, View Audit Log and View Channels.

---

## Feeds: what to check after updating

Reddit and YouTube sometimes refuse requests from cloud hosts, and Discloud's addresses are shared. After updating, open `/owner` > Feeds and press **Check sources**. It reads a real example of each source from the machine the bot runs on and says which ones answered. If one is refused, switch it off there so servers are not left with feeds that cannot work. Nothing is lost, and feeds carry on when it is switched back on.

**Feeds and Templates start in beta.** Until you add a server under `/owner` > Features > Feeds (or Templates) > **Beta servers**, no server can use them, and they answer with a short "in beta" message. Add your own test server first, try them there, then take the feature out of beta to open it to everyone.

---

## Server setup advice

`/setup` > Permission check shows what is missing. When the bot is refused somewhere it tells the member what permission it needs, notes it under Permission check and messages the server owner once a day (switchable there). The two things that cause most problems: keep the bot's own role near the top of the role list (it cannot manage roles or members above it), and do not block it in channel or category permissions.

---

## Data

What is stored and for how long:

- Stored message text: 7 days
- Join and leave history: 90 days
- Long game patch notes (the public text, for the "Read the rest" button): 30 days
- Feeds and saved templates: until the server removes them, or the bot leaves the server. A template holds role and channel names and permissions, never members or messages
- Birthdays, giveaway entries and suggestions: until the member removes them with `/privacy`, or the bot leaves the server
- Tickets and applications: the record stays until the member removes it with `/privacy`, or the bot leaves the server. Ticket transcripts are kept for the number of days the server chose (90 by default). A server can also have closed ticket channels deleted after 1 to 90 days
- Invite records (only where invite tracking is on): a member who left is deleted after a year
- Levels (xp, messages that earned xp, voice time), reminders and AFK notes: levels and AFK notes until the member removes them with `/privacy`, a reminder until it is sent or cancelled. Starboard, counting and sticky messages keep only message IDs, numbers and the text staff wrote
- Voice and live stats: kept until the bot leaves the server, unless the server turns on the yearly reset (1 January)
- Muted and deafened time (recorded in every server, from the first time the bot saw it with this version): kept the same way as voice stats. A member can hide it and their usual voice hours from other people's lookups in `/privacy`
- Everything for a server is deleted when the bot is removed from it
- Members can delete their own data with `/privacy`

---

## Documents

- [Privacy policy](docs/PRIVACY.md)
- [Terms of service](docs/TERMS.md)
- [Changelog](CHANGELOG.md)
- [Licence](LICENSE)
