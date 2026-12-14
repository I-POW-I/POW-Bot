
# POW-Bot privacy policy

Last updated: 13 December 2026

This explains what POW-Bot stores, why, for how long, and how to have it removed. It is written to be read, so it is short.

## What the bot stores

| What | Why | How long |
|---|---|---|
| **Server settings**: channel IDs, role IDs, and the options chosen in `/setup` | So the features work | Until the bot is removed from the server |
| **Voice sessions**: your Discord user ID, the server, the voice channel and when you joined and left | Voice stats, streaks, the leaderboard and role rewards | Kept until the bot is removed from the server. A server can choose a yearly reset, which deletes everything from before 1 January |
| **Live sessions**: when you went live in a voice channel, how long, and how much of it someone else was in the call with you (the bot counts this itself, it cannot see who is watching) | Voice stats: Time streaming and Screen share with others on your member card | Same as voice sessions |
| **Muted and deafened time**: your user ID, the server, and the start and end of each stretch you were muted or deafened in a voice channel (not the AFK channel) | Shown on your member card and in User lookup. Recorded in every server, from the first time the bot saw that server with this version, so there is no history before it | Same as voice sessions |
| **Your choice to hide your hours and muted time**: your user ID and when you chose it | Member cards and User lookup show the hours you are usually in voice (worked out from your voice sessions) and your muted and deafened time. If you hide them, other people do not see them. You always see your own | Until you show them again. Deleting your data does not remove this choice, so it never makes them visible again by accident |
| **Join and leave history**: user ID, server and time | Member overview and verification risk checks | 90 days |
| **Recent messages**: text, attachment names, author ID and tag | Only in servers that switched on the deleted and edited message logs. Lets the log show what was removed | 7 days |
| **Message and reaction counts**: your user ID, the server, the channel, the day and hour, and how many messages and reactions you sent. Never the text, the content or what you reacted to. Bots are not counted | Only in servers whose staff switched on counting in `/setup` > Wrapped. Used for My Server Time Wrapped and Server Wrapped | Until the bot is removed from the server, or staff erase them. A server's yearly reset removes the previous year |
| **Moderation cases**: the member's user ID and tag, the moderator, the action, the reason and the time | The server's moderation record (`/case`, `/history`) | Until the bot is removed from the server. They are the server's records, so `/privacy` does not remove them. Ask the server's staff |
| **Watched streamers and games** | Alerts | Until the server removes them or the bot leaves |
| **Feeds a server follows**: the subreddit, feed address or YouTube channel, the channel it posts to, an optional role, the words to include or leave out, and the ids of the last posts seen so none is posted twice. The user ID of the staff member who added it | Posting new items to the channel | Until the server removes the feed or the bot leaves. `/privacy` removes your user ID from the feeds you added, and the feeds stay. Nothing about members is read from a feed |
| **Saved server templates**: names of roles, categories and channels, their permissions and order, and any bot settings the server chose to include. The server's name. No messages, no member details, no permission settings for individual members | Setting up another server from a saved layout | Until the server deletes the template or the bot leaves. A template shared with a code or in the library is also seen by the bot's operator, who reviews it, and by any server that uses the code or finds it in the library |
| **Long game patch notes**: the public text of an update the bot posted, split into pages. No personal details | So the "Read the rest" button can show the part that did not fit in the channel | 30 days |
| **Birthdays**: your user ID, the day and month, the year only if you gave it, and a time zone if you set one | Posting on your birthday and giving the birthday role, in servers that switched Birthdays on | Until you remove it, you use `/privacy`, or the bot is removed from the server |
| **Giveaway entries**: your user ID and the giveaway you entered | Picking winners | Until you use `/privacy`, or the bot is removed from the server |
| **Giveaway winners**: your user ID with the giveaway you won, and whether you pressed Claim | Showing winners, claiming prizes and picking a new winner if a prize is not claimed | Until the giveaway is deleted, or the bot is removed from the server |
| **Tickets**: who opened it, the category, the answers to the form, who claimed and closed it, the reason, an optional rating, and (if the server keeps them) a transcript of the messages in the ticket | A private channel or thread in the server, and log and transcript channels the server chose | Transcripts for the number of days the server chose (90 by default), then deleted. A server can also choose to have the bot delete a ticket's channel a number of days after it closes. The ticket record stays until you use `/privacy` or the bot is removed from the server |
| **Applications**: who applied, for which role, the answers, and the decision with its reason (made by staff, or by a decline rule the server set; an application nobody decides can be closed as expired if the server chose that) | The review channels the server chose, and telling you the result by direct message | Until you use `/privacy`, or the bot is removed from the server |
| **Invite records** (only in servers that switched on invite tracking): your user ID, which invite link you joined with and who made it, when you joined, and when you left. Bonus numbers staff added to an inviter. Personal links the bot made for a member | Counting who invited whom, invite leaderboards and invite reward roles | The record of a person who left is deleted a year after they left. Everything is removed when you use `/privacy` (people you invited stay counted, without your name) or the bot is removed from the server |
| **Suggestions and votes**: the suggestion text, who wrote it, its status and reason, and who voted | The server's suggestion channel | Until you use `/privacy`, or the bot is removed from the server |
| **Event replies**: whether you pressed Going, Maybe or Can't go on an event post, or are on its waiting list | The server's event post | Until the event ends or is cancelled, or until you use `/privacy` |
| **Waiting roles**: a role that is waiting to be given to you or taken away from you (a role menu role that runs out, or an auto role that waits), and when | The server's role settings | Until the time comes, or until you use `/privacy` |
| **Finished onboarding** (older records only): a line in your join and leave history saying you finished the bot's earlier onboarding. The bot no longer has its own onboarding, so no new ones are written. Discord's own Onboarding stays with Discord: the bot only reads and edits the server's questions, never your answers | Kept only until it expires | 90 days |
| **Saved copies of the server (snapshots)**: the names, order and permissions of roles and channels. No messages and no member details | Putting the server back after a mistake or an attack | The newest few, until the bot is removed from the server |
| **Levels** (only in servers that switched them on): your user ID, the server, your xp, how many messages earned xp (never the text) and your time in voice (not the AFK channel) | Your level and rank card, level roles and the level leaderboard | Until you use `/privacy`, or the bot is removed from the server |
| **Reminders**: your user ID, the server and channel (if you asked for it in a channel), what you wrote and when it is due | Sending it back to you | Until it is sent or you cancel it (it is deleted when it is sent, even if it could not be delivered), or until you use `/privacy` |
| **AFK notes** (only in servers that switched them on): your user ID, the server, your note and when you set it | Telling people who mention you that you are away | Until you write in that server again, or until you use `/privacy` |
| **Starboard** (only in servers that switched it on): the IDs of a message and its copy, and how many reactions it had. The copy in the server's showcase channel shows the message and its author's name. Nothing is copied from private or age-restricted channels | Showing well-liked messages | Until the bot is removed from the server |
| **Counting game** (only in servers that switched it on): the current and best number, the user ID of the last person who counted and the ID of their message | Checking that nobody counts twice in a row | Until staff reset it or the bot is removed from the server |
| **Sticky messages**: the channel and the text staff wrote. No personal details | Keeping the message at the bottom of the channel | Until staff remove it or the bot is removed from the server |
| **Template likes and reports**: the ID of the server that liked or reported a shared template, and for a report the reason it gave. No member details | Showing which templates are liked, and letting the bot's operator review reports | Until the template is removed, or the bot is removed from the server |

Servers are asked before a template is shared. A shared template shows the name the server chose (the server's name, a name of its own, or none). Taking it down, or removing it, stops its code working straight away. Servers that already added it keep the roles and channels they created, as those belong to them.

Server staff can also see what the verification feature shows about an account: its age, avatar and public badges. Nothing else is collected for that.

If a server turns on Raid protection or AutoMod, the bot acts on new members and messages automatically. Actions are recorded as moderation cases (see above) and written to the log channel staff chose. Join counts and AutoMod strikes are held in memory for a few minutes to spot a pattern and are never saved. Messages AutoMod removes are shown in that log so staff can check them, and are not stored by the bot.

If a server turns on the Security Check Point, anyone who posts in its trap channel is removed or muted automatically. The bot may send that person a direct message explaining why. It writes their name, ID, account age and what they posted to the log channel that server's staff chose, and keeps only a running count of catches. It does not store the message itself.

## What the bot does not store

Email addresses, IP addresses, locations, direct messages, voice audio, or message text from servers that have not turned on message logs. Message counting never stores what a message says. When a server lets members type their verification code in a direct message or in a channel, the bot only checks the code. It does not keep it, and a code typed in a channel is deleted. The "people online" stat channel uses Discord's presence information only to count members who are not offline. The count is shown in the channel name. Who is online, and what they are doing, is not stored. The bot stays silent in voice channels and never records audio.

## Backups

The bot's operator receives a weekly backup of the bot's data folder and code. It contains the information in the table above and is sent only to the operator's private Discord messages. Backups never include passwords or tokens. The operator can restore a whole backup, or just one server from it.

## Who can see it

- Server staff see the logs and records their own server has turned on.
- The bot's operator can see what is stored, to run and fix the service.
- Data is hosted on Discloud. The bot asks Steam, Twitch, Kick, YouTube, Epic and game publishers for public information such as live status and patch notes. No member data is sent to them.

Data is not sold, shared for advertising, or used to train models.

## Your choices

- **See or delete your data**: use `/privacy` in any server with the bot, or in a direct message with it. Deleting removes your voice and live sessions, muted and deafened time, join and leave history, stored messages, message and reaction counts, birthday, giveaway entries, the suggestions and votes you made, your event replies, your tickets and their transcripts, your applications, any roles waiting to be given or taken, and your user ID from any feed you added, in every server. Your voice time on leaderboards starts again from zero. If you cannot use `/privacy`, the bot's operator can do the same erase for you on request, in every server or in one. Moderation cases are not removed by either, because they belong to each server.
- **Server removal**: when the bot is removed from a server, everything stored for that server is deleted straight away.
- **Anything else**: ask in the support server or contact [CONTACT: your email or support server link].

## Children

Discord requires users to be at least 13 (or older in some countries). The bot is not meant for anyone younger.

## Changes

If this changes in a way that matters, the new version is posted in the support server and the date above is updated.
