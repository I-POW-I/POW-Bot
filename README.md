# POW-Bot

A Discord bot that stays in a voice channel 24/7, keeps call timers running, logs voice activity and message changes, and gives servers a leaderboard, alerts, verification and a live control panel. One `/setup` command configures everything for server staff, and one `/owner` command gives the bot owner full control.

---

## What it does

- Joins a voice channel and stays connected, with automatic rejoin after a restart or a dropped connection
- Live voice control panel with Join, Move and Leave (with pickers and confirmations), My card, busy times, a weekly recap, the leaderboard and Wrapped (a personal and a server year in review, with optional message counting and a December auto-post)
- Voice leaderboard (all time, 30 days, 7 days) with optional role rewards and an optional weekly or monthly post
- Logs for voice activity, deleted and edited messages, members (joins, leaves, kicks, bans and softbans, with who did it and why) and server changes (channels, roles, emoji, invites, threads, AutoMod and more, with who did it), plus what the bot's own protection did (Do not post catches, message filters, raid and anti-nuke alerts). Every log can be switched on and off by kind of event (51 kinds, each explained, with a warning for what switching it off means) and each kind can go to its own channel. Staff choose who is recorded (members, staff, other bots, the bot itself), what to ignore (people, bots, roles, channels), pick a ready-made set or let the bot create the log channels. The bot owner can lock a server's log settings. The live panel, My card and member cards, Wrapped, busy times, the weekly recap, the leaderboard and streamer and free game posts are dark picture cards; everything else (verification, reaction roles, help, setup, polls, announcements, logs) is a classic Discord embed. Each server can switch the picture cards to embeds with /setup > Display > Card style
- Welcome and leave posts: image card, rich embed or both, five card styles, welcome-back for returning members, welcome message and roles for new members
- Human verification with staff approval, quarantine and auto-removal
- Role menus (members pick their own roles), join-to-create voice rooms and polls
- Moderation: warn, timeout, kick, softban, ban and unban as numbered cases with a history and a mod log, plus lock and slowmode
- Security Check Point: a trap channel that catches spam bots and hacked accounts and softbans, kicks, bans or times them out (staff choose)
- Raid protection: join-flood detection, raid mode with invite pause, account age gate, `/raidmode`
- AutoMod: filters for invites, scam links, links, spam, mentions, capitals, emoji and your own words, with strikes, plus one-click Discord built-in rules
- Streamer alerts (Twitch, Kick, YouTube), free game alerts (Epic, Steam, GOG) and game update alerts (Steam, Minecraft, Riot, any RSS feed)
- Onboarding for new members: accept the rules, pick roles, write an intro, with a role at the end
- Giveaways with several prizes and winner tiers, entry rules (role, voice time, account age, time in the server, messages, blocked and skip roles), bonus entries, a minimum number of entrants, winner roles and messages, claim time with an automatic new winner, repeats and templates. Birthdays, suggestions with votes, server events, custom commands and replies, scheduled posts, and stat channels (members, people online, people in voice and more)
- Anti-nuke, server snapshots you can restore, a lockdown panic button, a server health check-up and a weekly staff digest
- Almost every message the bot sends can be reworded by the bot owner: pick a ready-made version, edit it, or write your own. Servers can change the verification message, the Do not post in this channel post and the giveaway posts, and the owner can unlock more
- Owner tools: announcements, status editor, maintenance mode, alerts, usage stats, server inspector, scheduled tasks, weekly backups with restore

---

## Commands

| Command | What it does | Who |
|---|---|---|
| `/setup` | Set up everything in one place, with a checklist and a permission check | Manage Server |
| `/help` | What every command does, by topic | Everyone |
| `/leaderboard` | Voice time ranking for the server | Everyone |
| `/changelog` | What changed in the bot recently | Everyone |
| `/privacy` | See what the bot has stored about you, and delete it | Everyone |
| `/serverinfo` | Details about the server | Everyone |
| `/members` | Overview, recent joins and leaves, unverified members, lookup | Manage Server |
| `/botinfo` | Status, memory and services | Manage Server, bot owners |
| `/streamers`, `/game-updates`, `/free-games` | What the server follows. Staff get a Manage button | Everyone |
| `/warn` `/timeout` `/untimeout` `/kick` `/softban` `/ban` `/unban` | Moderation actions. Each one is a numbered case, recorded in the mod log, and the member is sent the reason | Matching Discord permission |
| `/case`, `/history` | Look up a case, or a member's whole record | Timeout Members |
| `/lock` `/unlock` `/slowmode` | Control a channel | Manage Channels |
| `/poll` | Opens a panel to post a poll (Discord's own, with live votes) | Manage Messages |
| `/purge` | Delete up to 100 messages | Manage Messages |
| `/raidmode` | Turn raid mode on or off, or see its state | Manage Server |
| `/birthday` | Opens a panel to save, show and manage birthdays | Everyone |
| `/suggest` | Post a suggestion for everyone to vote on | Everyone |
| `/reply` | Run one of the server's custom commands | Everyone |
| `/giveaway` | Opens a panel to start, edit, end, delete and reroll giveaways, see who entered and keep templates | Manage Server, or a role set in Who can do what |
| `/suggestion` | Opens a panel to decide what happens to a suggestion | Manage Server |
| `/event` | Opens a panel to plan server events with reminders | Manage Events |
| `/serverhealth` | A check-up of the server | Manage Server |
| `/snapshot` | Save or restore a copy of the roles and channels | Administrator |
| `/lockdown` | Stop everyone sending messages in every channel | Manage Server |
| `/owner` | The owner control hub | `OWNER_IDS` / `ADMIN_IDS` only |

---

## Bot owner: Discord Developer Portal

- **Bot page, Privileged Gateway Intents:** switch on Presence (for the "people online" stat channel), Server Members and Message Content. A public bot in more than 100 servers needs Discord's approval for each of them.
- **Installation page, default install permissions:** the bot uses Attach Files, Ban Members, Connect, Create Polls, Create Public Threads, Embed Links, Kick Members, Manage Channels, Manage Events, Manage Messages, Manage Roles, Manage Server, Mention Everyone, Moderate Members, Pin Messages, Read Message History, Send Messages, Send Messages in Threads, Speak, Use Slash Commands, View Audit Log and View Channels.

---

## Server setup advice

`/setup` > Permission check shows what is missing. When the bot is refused somewhere it tells the member what permission it needs, notes it under Permission check and messages the server owner once a day (switchable there). The two things that cause most problems: keep the bot's own role near the top of the role list (it cannot manage roles or members above it), and do not block it in channel or category permissions.

---

## Data

What is stored and for how long:

- Stored message text: 7 days
- Join and leave history: 90 days
- Birthdays, giveaway entries and suggestions: until the member removes them with `/privacy`, or the bot leaves the server
- Voice and live stats: kept until the bot leaves the server, unless the server turns on the yearly reset (1 January)
- Everything for a server is deleted when the bot is removed from it
- Members can delete their own data with `/privacy`

---

## Documents

- [Privacy policy](docs/PRIVACY.md)
- [Terms of service](docs/TERMS.md)
- [Changelog](CHANGELOG.md)
- [Licence](LICENSE)
