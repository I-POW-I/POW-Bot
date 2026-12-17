# Changelog

## 5.39.0

A clean-up of the owner panel and /setup after clicking through every page with a script and checking where each Back button lands. Several went somewhere other than the page you came from, and a few pages had the wrong heading. Nothing here changes what the bot does for members.

- **Health is headed Health and goes back to Monitor.** Its screens (Freeze history, Restart history, Slowest answers, Recent errors) were headed "Owner · Owner tools" and their Back went to the Owner tools page in the Control group. They are now headed Health, Back on Health goes to Monitor and Back on the lists goes to Health. Usage is headed Usage. A server's tools page is headed Servers and goes back to that server.
- **Recent errors goes back to where you opened it.** From Health it goes back to Health, from Usage back to Usage. It always went to Usage before.
- **Release notes has a working Back button.** It pointed at an id nothing handled, so it did nothing.
- **Links that could not lead back are gone.** Owner tools no longer has a Health button (Health is in Monitor), Health no longer has a Discloud button (Discloud is in Control), the Deploy page no longer links to Release notes and Restart history, and Alert rules no longer links to Quiet hours (the Alerts page has it).
- **Maintenance and features and Features are one page.** Features now holds the maintenance mode button and shows when maintenance is on. The seven quick switches that were on the old page are gone: they switched the same settings as the Features list. Re-register commands and Back up now (with the backup status) moved to Owner tools. The bot admin permission is called Features too.
- **Servers > Support is called Contact a server**, so it no longer clashes with The bot > Support server.
- **/setup > Logs.** Ignore lists goes back to the page you opened it from. The full log check is opened from Logs only. The Message filters, Raid protection and Security Check Point buttons under More options are removed, and so is the Auto roles button under Welcome extras: each is on the /setup menu and its Back button goes there.
- **Checked and left alone.** The dropdown that will not close when you click its arrow is a bug in Discord's own app (it does the same in Discord's settings), so the bot cannot change it. Press Esc or click outside the dropdown. "Buttons pressed" in the Commands log has been off by default since 5.38.0.

## 5.38.3

Found by reading the first log from 5.38.1, the Health screens and the database console on Discloud. Nothing in them showed a slow database. They did show one handler that answers Discord late, and that the database logging could say more.

- **Accepting or denying an application answers Discord first.** A decision looked up the application, fetched the member, saved the decision and changed the role before Discord got any answer. Discord allows 3 seconds, so a slow role change showed staff "This interaction failed" although the decision went through. The 3.7 s `ap:drm` line in the log is this path. It now acknowledges first and does the rest as before. A message such as "someone else just decided this" is sent privately afterwards, as a follow-up.
- **Opening a database connection is timed.** The bot closes idle database connections after 30 seconds and opens a new one when it needs one, which costs the first query after a quiet moment extra time. A connection that takes 300 ms or more now gets a "Slow database connection" line, one per 30 seconds.
- **A dropped database connection is written down.** The bot already tried the query once more after half a second, without saying so. It now writes a line with the error code.
- **One database line per hour.** "Database in the last hour" gives the number of queries, the average and slowest time, the most connections in use at once, how many queries had to wait for a free connection, how many new connections were opened, the slowest one, and how many retries there were.
- **The Database page in /owner > Discloud shows more.** It said "Engine: unknown". It now shows the PostgreSQL version, how many of the server's connections are in use, the bot's own connections (open, idle, waiting), how often reads are answered from memory, and the same counts as the hourly line since the last one.

## 5.38.2

Members and staff were seeing "This interaction failed" and the bot felt slow, and the log could not say why. The 5.38.0 log showed only one real freeze in four hours and every slow answer had already been acknowledged, so the cause was not in what was written. This release removes one delay and makes the next log show the cause.

- **Slash commands start at once.** A slash command waited for its Commands log message to reach Discord before it ran, and its 2.3 s safety acknowledgement only started after that wait. It no longer waits. (Buttons, menus and forms already did not.)
- **"Answered too late" lines.** Every button, menu, form and command now has the time to its first answer measured from the moment Discord created it. When that is over 2.9 seconds the log says so by name, with the time, the time it took to reach the bot, how long the handler ran and the worst freeze just before: `Button: tk:open was answered too late: the person saw "This interaction failed"`. One line per kind per 10 minutes, with a count of the others. Nothing about how a click is answered has changed.
- **Slow database queries are written down.** A query of a second or more gives a line with its time, how many queries were waiting for a free connection (the pool has 5) and the start of the query. One line per 30 seconds.
- **Discord rate limits are written down.** When Discord makes the bot wait on a route (for example many edits to live posts), a line names the route and the wait. One line per route per 30 seconds.

## 5.38.1

Found by reading the log from the first hours of 5.38.0.

- **One click, one entry.** Pressing the button that makes channels in /setup (for example the application channels) wrote two entries in Bot settings changes: one from the shared channel maker and one from the page. Only the first is written now. The console log and the owner audit are unchanged.
- **The freeze reading on slow answers is current.** A slow-answer line says how long the bot was frozen "lately", but the reading was only reset when a slow answer happened to be written, so it could show a freeze from 40 minutes earlier (the 3.2 s shown on the "My card" button was the 3.1 s freeze from 16:58). It is now reset every 10 seconds, so it covers the last 10 to 20 seconds.

## 5.38.0

The 5.37.0 Commands log recorded every button press, so a server with a Commands log channel got a line for each press in /setup, tickets and everywhere else, with the raw button name as the title. That is too busy to be on by default.

- **Buttons pressed starts switched off.** It is now a busy kind like Menus used and Forms submitted: off until a server ticks it in /setup > Logs > Commands log. Commands used is unchanged. The Everything ready-made set still turns it on, and Standard keeps it off. A server that had it on by default stops getting button lines until it ticks the kind again.
- **Stat channel renames and temporary rooms stay out of Server changes.** With Who it records > This bot on, the bot renaming a stat channel (or making and removing a temporary voice room) was still written to the Server changes log, even when Stat channel names or Temporary voice rooms were switched off in Bot activity. Those two now only follow their own switches in Bot activity. Any other change the bot makes itself still shows in Server changes when This bot is on. The two wording lines on the This bot switch say the same.
- **Join unposted release notes into one post (/owner > Announcements > Release notes).** A "Join all unposted" button and a menu to hand-pick two or more releases. The oldest comes first, the same line is only shown once, the title names the range (for example "POW-Bot 5.33 to 5.37 update"), and every release in it is ticked as posted when the post reaches a server. It starts in the Boxes style when that fits and as Text when it does not. When the releases together are longer than one post can hold (about 4,000 characters), it says so and asks for fewer.
- **The Text style takes 4,000 characters.** Its message box was 1,500, which a joined post would not fit. The embed holds 4,096.

## 5.37.0

Staff could see what members did through Discord's own logs, but not who changed the bot's settings or what people did with the bot. A change made in /setup was only recorded in the console and the bot owner's audit, so a server's staff could not tell who switched a feature off. Two new logs fix that, and every part of them can be switched on or off.

- **Bot settings changes (new log).** Every change made in /setup is written here with who made it, where and what. Kinds, each its own switch: Settings changed, Who can do what, Features switched on or off, Log settings, Protection settings, Templates, and Feeds and alerts. The bot owner's own work (the /owner screens, joining and leaving servers) is never written here.
- **Bot activity (new log).** What members did with the bot and what the bot did by itself. Kinds, each its own switch: Giveaways, polls and events (a giveaway started, ended or rerolled, a poll posted, an event planned), Suggestions (posted, decided), Tickets, Applications, Invite tracking, Roles given by the bot (role menus, auto roles, level roles, voice rewards), Bot in voice (who told it to join or leave), Message builder (posts, updates, DMs), Stat channel names, Temporary voice rooms, Voice status panel, Live stream alerts, Feed and game posts, Scheduled posts, and Welcome and leave posts.
- **Busy kinds start off.** The automatic kinds that fire all day (the last seven above) are switched off until a server turns them on. The Standard ready-made set keeps them off, Everything turns them on.
- **Same controls as the other logs.** Each kind is ticked in the log's menu on /setup > Logs, can go to a channel of its own, shows what you lose by switching it off in "What each kind does", and follows the who-filter (members, staff, other bots), the ignore lists, the ready-made sets, the log audit and Create log channels. Nothing is written until the log has a channel.
- **Flood guard.** A server that switches on a busy kind gets at most 40 entries a minute; the rest are dropped so a channel cannot be buried.
- **Stat channel names and temporary rooms are separate now.** "This bot's own changes" was one switch for both. They are two kinds in Bot activity. A server that had the old switch on keeps both on, with the same channel. The Who it records > This bot switch stays: it decides whether the bot's own channel and role changes show in the Server changes log.
- **Other logs follow the same switch.** The log channels on the Tickets, Applications, Invite tracking and Auto roles pages are now also covered by a kind in Bot activity (Tickets, Applications, Invite tracking, Roles given by the bot). Switch the kind off and that page's log stops too. They are on by default, so nothing changes until a server switches one off.
- **What was posted is shown.** A giveaway, feed item, game post, scheduled post, birthday post, welcome post, live alert, suggestion, Message builder post or DM shows the words that were posted. A wording change (message wording, Message builder, welcome, birthday, level-up, ticket and application panel text, saved replies, sticky messages) shows the new text, and the old text too where there was one.
- **The Commands log now covers menus and forms, and every button.** Until now it only caught slash commands and the few buttons the bot answered itself: the /setup screens, tickets, applications, giveaway entries, role menus, verification and the other screens that answer on their own were never written. Now every button press is (Buttons pressed), and two new kinds record dropdown menu choices (Menus used) and pop-up forms sent in (Forms submitted). Only which button, menu or form it was is written, never what was typed or picked, and the /owner screens are left out. Menus and forms start switched off, like the other busy kinds.
- **Set up for me** now includes Bot settings changes, so the guided setup makes a channel for it with the others.
- **Support server kit.** The kit's last log channel (pow-bot-own) is replaced by bot-settings and bot-activity.
- **Nothing is changed for servers that do not pick a channel.** No channel is set by default, so no server gets new posts until staff choose.

## 5.36.0

A server could post a message from the Message builder in a channel, but could not send it to people. Staff asked for announcements that go straight to members, so the Message builder can now send a message by DM. Sending lots of DMs is the thing Discord watches bots for most, so it comes with a test step, a Stop button and a slow, saved send.

- **Send by DM.** Open a message in /setup > Message builder and press **Send by DM**. Choose who gets it: everyone in the server, members who have any of the chosen roles, or hand-picked members (up to 25). Bots are never included. The page shows how many people would get it before anything is sent.
- **Test first.** **Send me a test** sends the message to the person setting it up. The send button stays off until that has been done, and a change to the title, text, footer, colour, pictures or link buttons means testing again. Changing who it goes to does not.
- **A confirm before it goes.** The confirm screen shows how many people, how long it will take and that a message cannot be taken back.
- **Slow and saved.** One DM goes out about every 2 seconds. The send keeps its own copy of the message, so editing it while it runs changes nothing. The people still waiting are saved with the server, so a restart carries on where it stopped. Only one send runs per server at a time and one send is limited to 1000 people (use a role, or send in parts, for more). If Discord says DMs are being opened too fast, the send pauses for 10 minutes and stops for good after three pauses. The page shows the progress and, afterwards, how many were delivered, how many had closed DMs and how many failed.
- **Every DM says who sent it and can be stopped.** The footer ends with "Sent by the staff of (server name)" and the last button is **Stop messages from this server**. Stop is remembered for that server only, is checked again before each DM (so it works half-way through a send) and survives **Delete my data** in /privacy. /privacy lists the servers a member stopped and has a menu to allow one again. The stops are deleted when the bot leaves the server.
- **Buttons.** Link buttons go in the DM. Role and private reply buttons are left out, because they only work inside a server. The page says how many were left out.
- **Who can send.** A new option in Who can do what, **Message builder: send by DM**, marked as risky. Administrators and the server owner can always use it. A bot manager role can be allowed (it is left out of the Head staff preset), and everyone else is turned away with the same message the other options use. The owner has a new switch, **Messages by DM**, in /owner > Features, for everyone or one server at a time.
- **Nothing is changed for servers that do not use it.** The Message builder, the panels and the posts are exactly as before.

## 5.35.0

The other-calls panels had fixed limits (3 panels, 4 calls on a panel, 8 people in a call), and a panel that got too tall was sent as a classic embed instead of a picture. They now split by what fits.

- **As many panels as needed.** A panel is filled until the next call would make the picture too tall to read (Discord shows a picture at most about 550 by 400, and Smart display falls back to an embed below 62% of that), then the next panel starts. The limit on extra panels goes from 3 to 10, and it is 5 for a server that never chose one. What still does not fit within the last panel becomes one "+ 3 more calls · 7 people" line at the end of it, and the last panel keeps room for that line.
- **Pictures stay pictures.** Because a panel is split before it gets too tall, a server on Smart or Image never gets the embed fallback for these panels. When a server uses embeds or containers, or the Display setting is classic, the panels are split by text length instead.
- **Higher limits.** Up to 15 people can be listed in each call (it was 8). Calls on each panel is now "As many as fit" by default, with an optional cap of 1 to 10 (a server that had chosen a number keeps it; pick "As many calls as fit on each panel" to switch to the new way). Counts only mode is split the same way and fits about nine calls on a panel.
- **Help and setup text** on the Other calls pages describe the new splitting.

## 5.34.1

When an other-calls panel grew too tall to read as a picture (4 calls with many people each), the display on Smart sent it as a classic embed instead, but Discord kept the old picture on the message, so the old card showed above the new text. An edit that falls back to an embed now clears the picture the message had. This is in the shared picture code, so the main panel gets the same fix. To keep a panel a picture, show fewer calls per panel or fewer people per call in Sizes and wording.

## 5.34.0

With the other-calls panels on, the people in the bot's own call were listed on the main panel and everyone else in the panels under it, in the same style, so you had to look in two places to see who is in voice. Now everyone is listed in one place.

- **The bot's call joins the extra panels.** While extra panels are showing, the call the bot is in is the first entry in them, with its people, like any other call. A server that never lists that channel (the never-list) keeps it on the main panel instead.
- **The main panel keeps just its numbers.** While the extra panels show, the main panel has its header, the channel the bot is in, the six numbers and the buttons. The call line ("4 in this call · running …"), the people and the "Top this week" list are left out. As a card it is shorter; as an embed or container the same lines are left out. When the extra panels go away (nobody in another call, or the setting is off), the main panel is whole again within a minute.
- **The green line is under the call's name.** On the extra panels each call's status ("4 in this call · running 1 hour 9 minutes") is now written in green just below its name and above the people, instead of at the right-hand end of the name line. The names line up and a long channel name has the whole width.
- **Nothing changes when the extra panels are off or not showing.** The main panel is drawn exactly as before; this was compared pixel for pixel.

## 5.33.1

The other-calls panels did not show up in a server that picked several roles under "Channels chosen roles can see". A call was only listed when **every** picked role could see it, so picking five roles (some of them only for one game or for bots) left almost every call out. That is not what picking roles should mean.

- **Chosen roles now work as "any of these".** A call is listed when at least one of the picked roles can see its channel. The role picker, the help text and the setup page say so.
- **The setup page says why nothing is listed.** When people are in other calls but none can be listed with the current settings, "Right now" now says that and points to Calls listed and the never-list. It used to say nobody was in another call.

## 5.33.0

The voice panel can now show the other calls in the server. Until now it only showed the call the bot was in. This is a new, optional part under the main panel: the main panel itself, its buttons and its numbers are exactly as they were (the picture it draws was compared before and after, and it is identical). This release also holds a clean-up of the whole bot.

- **Other calls panels.** When people are in calls the bot is not in, extra panels are posted in the same channel straight under the main panel. Each one lists calls with a green dot, the call's name, how long it has been running and the people in it (picture, name and how long they have been there). They are separate messages, so only the main panel has the buttons. They appear only while someone is in another call, are edited in place, and are removed when those calls end. They follow the server's display look (picture, embed or container). It is off by default; switch it on in `/setup` > Voice panel > Other calls.
- **What they show.** Names (the people in each call) or Counts only (one line per call, up to 10 calls on a panel). Panels are refreshed when people join or leave (picked up on the minute pass) and every 5 minutes for the times. The bot's own call, the AFK channel, empty channels, stage channels and channels the bot cannot see are never listed.
- **Hidden channels.** Pick which calls may be listed: ones everyone can see (default), ones chosen roles can see (up to 10 roles), or every channel the bot can see, including ones hidden from members. The setup page warns when hidden channels would be listed to everyone who can read the panel channel.
- **Everything is adjustable.** Order (most people, longest running, or channel order), how many extra panels (1 to 3), calls per panel (1 to 4), people shown per call (1 to 8), times on or off, the heading (up to 24 characters, "Also in voice" by default) and a list of channels or categories that are never shown. The Preview button shows how it will look, with made-up people when nobody is in another call.
- **Safe by design.** A failed update never touches the main panel: it is logged once in 30 minutes and tried again on the next pass. A deleted extra panel is posted again, and a changed or reposted main panel brings the extra ones back in order underneath it.
- **Clean-up.** A check of the whole bot with a linter and a scan for unused code. Removed: a duplicate entry in the template exports, unused imports and variables in 10 files, and more than 25 helper functions and constants that nothing used any more. One internal `throw 0` is now a proper error, and a few lines of stray spacing were tidied. Nothing that members or staff use changed. The scan also covered secrets, leftover debug output, every database query (all values are parameters), who may press which button, and every address the bot fetches; nothing needed changing there.

## 5.32.5

My card and the member card were sent as a plain embed instead of a picture for some people. With the display on Smart, a picture that Discord would shrink too small to read is sent as an embed, and the card of someone who is in voice right now was just over that line: it had a "Last in voice: In voice now" field and an "In voice now" line saying the same thing.

- **Member card:** someone who is in voice now no longer gets the "Last in voice" field, because the "In voice now" line below it says it. That is what brings the card under the line, so it stays a picture. People who are not in voice still see "Last in voice".
- **Screen share:** the field is now called "Screen share time" and shows just the time. It still counts only the time someone else was in the call.
- **Times of day:** "Usually in voice", "Quietest hours" and "Most active chatting" no longer have the time zone written under them.
- **Display page:** Showpieces now says what its default does: an image, or an embed when it is too long. Pressing the button to pick Image says "Image, always".
- **Console:** a slow button or menu is written once per 10 minutes instead of every time, with a count of the ones left out. Answers under 3 seconds are not written at all, because sending a picture to Discord alone takes up to 2 seconds. A click that reaches the bot late, or one that had to be answered automatically after 2 seconds, still shows.

## 5.32.4

After 5.32.3 the console still got a "voice panel update was slow" line about ten times an hour. Every one was the same thing: sending the panel to Discord took 1.5 to 2.3 seconds while the numbers took about 10 ms and the drawing under 1 s. Sending is a wait on Discord and does not hold the bot up (there were no freeze lines in the same 80 minutes), so it should not be written as a problem.

- **The slow-panel line only counts the bot's own work.** It is written when the numbers or the drawing take 1.5 seconds. Getting the message and sending it only count when one of them takes 10 seconds. Still once per server every 30 minutes.

## 5.32.3

5.32.2 stopped the freezes: in the 20 minutes after the restart there were none, where there had been 22 to 25 every 10 minutes. The per-server timings it wrote showed what a panel costs on Discloud: about 0.4 to 0.9 s to draw and 0.3 to 1 s to send. This release finishes the job for the places that still updated every server at once.

- **Every panel update goes one server at a time.** Start-up, the heartbeat's rejoin, `/owner` and the voice panel still used the old call that started every server's panel together. They now share the same one-at-a-time pass. A change asked for while a pass is running gets exactly one more pass straight after.
- **Start-up draws each panel once.** It used to draw them twice, once by the panel updater and once more all at the same time just before "Bot fully ready". The second one is gone.
- **The slow-panel line only appears when something is wrong.** A normal panel takes about a second, so the line was written for every server every 30 minutes. It now needs 3 seconds in total or 1.5 seconds in one part.

## 5.32.2

The freeze summary from 5.32.1 named the live voice panel update as the job running in 53 of the 54 freezes it counted in two 10-minute windows (1 to 2 seconds, about once or twice a minute). This release changes how that job works and adds a measurement, so the cause can be read from the console instead of guessed. Nothing here changes what members see.

- **One server's panel at a time.** The panel update used to start every server's panel at once. It now does one server, waits 60 ms, then the next, so the bot can answer a click in between. A server without a panel costs nothing. If the update from the last minute is still running, the next one waits instead of starting on top of it.
- **Slow panel updates are named.** When one server's update takes 1.5 seconds in total, or 0.4 seconds in one part, the console gets a line with the server's name and the time for getting the message, working out the numbers, drawing the card and sending it. Each server is written at most once every 30 minutes.

## 5.32.1

Follow-up to 5.32.0, from the first Discloud log after it went live. That log showed the bot freezing for 0.5 to 2 seconds about three times a minute, at the same seconds every minute, and nothing in the freeze history named the cause. Nothing here changes what members see.

- **More jobs are named in the freeze history.** The live voice panel update (every 60 s), the Kick, Twitch and YouTube streamer checks and the Discloud host-stats refresh now start through the same job helper as the others (`src/jobs.js`). Each has its own second inside the minute, so they no longer fire together, and a freeze names the job that had just started. The status rotation is named too, but keeps its own timing because the owner sets its seconds.
- **The console is quieter.** A freeze of 3 seconds or more is still written at once. Shorter ones are counted and written as one line every 10 minutes (how many, the longest, which jobs were running most often). Every freeze still goes into /owner > Health > Freeze history.
- The Kick picture code already asks like a browser and falls back to a picture relay, so it was left alone. The one 403 in the log was a single failed attempt, and the post showed its picture.

## 5.32.0

Verification can take the code in a direct message or in the channel, invite tracking has two new checks against fake invites, the owner panel has ready-made posts for every release, and a slow button no longer ends in "This interaction failed". Nothing here needs a change in the Developer Portal.

**Verification**

- **Choose where the code is typed.** /setup > Verification > Method and rules has a new menu for the human check: **In a form window** (what it did before, and still the default), **In a direct message** or **In the verification channel**. With a direct message, the bot sends the picture to the member's DMs and they type the 5 characters back there. If their DMs are closed, they get the form and a line saying why. In the channel, the picture stays in the private message and they type the code as a normal message; the bot deletes it right away. Anything that is not 5 letters or numbers is treated as normal chat and costs no attempt. A wrong code gives a new picture and counts as an attempt, three wrong codes lock the member out for 10 minutes, exactly as with the form.
- **The channel needs to allow it.** Members who are not verified must be able to write in the channel, and the bot needs Manage Messages there to delete what they type. /setup checks both when you choose it and says what to change. A member who cannot write there gets the form.
- **Refresh the posted message.** The main Verification page has a new button that updates the posted message in place, or posts it again in the same channel when it was deleted. The look and the wording already updated the message by themselves; this covers the rest.

**Invite tracking**

- **Coming back through any link counts once.** A member who joined through an invite before, left and came back through someone else's link, no longer counts again for the new inviter. Before, only coming back through the same person's link was caught. It shows as "not counted: they joined this server through an invite before". A join the bot could not place does not count as an earlier one. Off until a server turns it on, under /setup > Invite tracking > What counts.
- **Farming alert.** /setup > Invite tracking > Farming alert posts in the invite log when one inviter brings in more than a number of members within a time you choose (more than 3, 5, 8, 10 or 15 joins, in 5, 10, 30 or 60 minutes). It lists the accounts and how old they are, once for each burst. It changes nothing: a link that took off and a batch of made-up accounts look the same from here, so the joins still count unless another rule marks them. It needs an invite log channel, and the page says so when there is none. Off until a server turns it on.

**Release notes in /owner**

- **Announcements > Release notes.** A ready-made post for every release, written for members, with the full CHANGELOG entry one tap away (long ones come as a file). Pick one, change how it is posted (boxes, list, text or plain), edit the words, then choose the servers and channels like any other announcement. Each release is ticked once it reached a server, and the list shows which one is next. If you posted one yourself, tick it by hand.
- **Catching up.** 5.16 to 5.31 are three posts (5.16 to 5.19, 5.20 to 5.25, 5.26 to 5.31). From here every update is one post.
- **The support server posts in its change-log channel** when it has no announcement channel set.
- `npm run check` now fails when the version in package.json has no release notes, so one cannot be forgotten.

**Owner panel: finding what is slow**

- **Freeze history.** /owner > Health has a new Freeze history screen. Every time the bot could not answer for half a second or more is saved (the last 30), with how long it lasted, what it was answering and which background job had just run. Before, the longest freeze was reset every time Health was opened, so it was gone before it could be looked at. Health also warns when there was a freeze of 1 second or more in the last day (start-up freezes do not count).
- **Restart history.** Every start is saved with its reason: asked for by the bot (a scheduled task, a restart from /owner, the memory watch), stopped by Discloud (a restart, a stop or a deploy), killed for using too much RAM, a crash, or the first start. Discloud's own exit code is shown when it has one.
- **Slowest commands and buttons.** A new Health screen lists the commands, buttons and forms that take longest on average, with the worst time. A kind needs at least 3 answers to be listed.
- **The 60-second jobs no longer all run at the same second.** Every repeating job (tasks, role timers, autoposts, server events, tickets, applications, raid, giveaways, verification sweeper, stat channels, birthdays, staff digest, application reminders) now starts through one small helper (`src/jobs.js`) that gives each its own second inside the minute, catches its errors and remembers when it last ran and how long it took. The freeze history names the jobs that were running during a freeze, so it can show whether they are the cause. The in-memory expiry sweep was left as it was.
- **Rank cards and generated images no longer block the bot.** The two image makers that can take long now encode the picture off the main thread. The banner and the captcha image are small, so they were left as they were.
- **Health shows more.** Host CPU, disk and network (from Discloud), the Discloud plan and when it ends, and a warning when the last backup is more than 8 days old (backups run weekly, so "5 days ago" is normal) or when the plan ends within 7 days.

**Owner panel: Discloud**

- **New Discloud section** (bot owner only, never bot admins). It shows whether the bot is online, memory, CPU, disk, network, when it started and last restarted, whether Discloud killed it for RAM, the plan and how much RAM is left on it.
- **Controls, each with a confirm screen:** restart, stop, change RAM (100 MB up to what the plan has), link to Discloud's own code backup, snapshots (list, take one, get a download link) and the database (state, RAM, back up now, backups with download links, logs, start, restart, stop). The database password is never shown.
- **Terminal.** Type a command, check it on a confirm screen and it runs in the bot's container through Discloud. Bot owner only, never from a scheduled task, output cut to fit and scrubbed of tokens and the database address, every command written to Recent changes, and a red warning on commands that can delete or kill things. There is no file editing, package install or delete.
- **Variables** lists the environment variables the bot needs and which are set, by name only. Values are never shown.
- **Deploy tracker.** The live version, how long it has been running, what the release contains, whether its release post was sent, how many releases have not been posted and the last 3 starts.
- The bot stop button warns that only Discloud can start it again. There is no Start button for the bot, because a stopped bot cannot answer a click.

**Owner panel: servers**

- **Server report.** A page per server with missing permissions, Discord refusals, recent errors, posted messages that have a problem, what the server used in the last 30 days and the latest changes made to it.
- **Posted messages.** Every message the bot has posted for a server (verification, voice panel, ticket panels, application panels, Message builder posts and role menus), whether it still exists and whether it is the bot's. Update one, or update every post that is still there. Looking needs the Support ability, updating needs Server actions.
- **The server list** shows how many problems each server has and can be sorted by members, problems, newest or name.
- **Per-server feature usage** is counted (command and button areas only, no content or members) and kept as long as the usage retention you chose.

**Slow answers**

- **A slow button waits instead of failing.** When a /setup or /owner button has not been answered after 2 seconds, the bot tells Discord it is working on it (Discord then allows 15 minutes) and the page appears when it is ready. A form cannot be opened that late, so those still end as "too slow" in the log, as before.
- **The log says why.** A click that reached the bot more than 1.5 seconds late, or took that long to answer, is logged with how late it arrived, how long it took and the worst time the bot was frozen lately. That tells a busy bot from one waiting on Discord or the database.
- **The Discord settings lines wait at most 1.2 seconds** on the pages that show them, so a slow answer from Discord cannot hold a page up.

**Fixes**

- **Support server kit: channels in the wrong category.** Discord accepts only one category change in each request, so the whole reorder failed with error 40009. The kit now moves each channel on its own, then puts them in order.
- **The kit's Order switch is off by default.** Turn it on in the review to put categories and channels in the kit's order and move channels into the kit's category.
- **Role colours.** Roles are changed with Discord's current colour setting, so the log no longer warns that "color" is deprecated.

## 5.31.2

One fix, for every button that answers with a message only you can see.

- **Pressing the same button again replaces your private message.** Before, each press added another one and the old ones stayed until you dismissed them by hand. On Verify that left an old code on screen above the new one, and a member could not enter the code until they dismissed the old message. Now when you press a button on a public message again, the bot deletes the private message from your earlier press of it and shows the new one. This applies to every button and menu on a public message that answers privately (Verify, My card, the ticket and application buttons, the voice panel, and so on), not just Verify. It is per person and per button, so nobody else's messages are touched, and pressing "New image" still changes the code on the same message. Discord lets the bot remove a private message for 15 minutes after the press that made it; after that an old one stays until it is dismissed.
- A form sent from a private message that was just replaced is now logged as a quiet warning instead of an error.

## 5.31.1

Fixes for the support server kit, which wanted to add a second copy of everything the server already had. Bot owner only; nothing here changes how the bot works in other servers.

- **The kit finds what a server already has, whatever it is called.** "INFO", "｜INFO｜" and "◜📖｜INFO◝" are the same category, "Old Member" counts as the OG role, and a name no longer has to match letter for letter. Roles and channels no longer lists a category or channel as missing when the server has it under its own name, and Apply never renames anything.
- **The kit's names follow the support server:** `〉change-log` (it was announcements, and 5.31.0 added a second change-log by mistake), `〉general-chat`, `〉nickname-changes`, `〉tickets` (it was `〉open-a-ticket`) and `〉ticket-log`. The Lounge voice channel and `〉trial-reviews` are no longer part of the kit.
- **Tickets in the kit.** Closed tickets are now deleted 10 seconds after closing, with the transcript saved first (5.31.0 locked and kept them). That is set the first time only, so a later choice is never undone. The test ticket panel and a test kind with the same name become the real ones, keeping the same channel and key, so tickets that are already open stay linked. Channels the ticket system already uses are kept.
- Tidy up renames an old change-log channel to `〉change-log` instead of deleting it.

## 5.31.0

Setup pages now say where a feature logs to, every on/off button says what pressing it does, post banners have a new look, and the support server kit sets up tickets. Nothing here needs a change in the Developer Portal.

- **"Logs to" on the feature pages.** Verification, Raid protection, AutoMod, Anti-nuke, Security Check Point, Invite tracking, Tickets, Applications and Auto roles each show which channel their log goes to, with where to change it ("Change it in Logs > Verification") or "No channel yet" when there is none.
- **Every switch button says what it does.** The last buttons that showed their state ("Threads: off", "Show ages: on") or only changed colour now read "Turn on" or "Turn off" with the feature's name, green when pressing turns something on. This covers Tickets, Applications, Invite tracking, Protection, Logs, Levels, Alerts, Onboarding, Templates, Role menus, Birthdays, Check Point, Leaderboard, Community, Wrapped, Safety and Welcome & leave, and the command panels.
- **New banner image.** The banner on role menus, posts and other embeds with fields or containers is drawn in a new look: dark on the left, the post's colour coming through towards the right, with a field of dots. The label and the title are centred as one block. Posts keep their own colour.
- **Support server kit (bot owner only).** A new TICKETS category, `〉open-a-ticket` for the panel, and `〉ticket-logs` and `〉ticket-transcripts` under LOGS. **Set up the bot** now also sets up tickets: Private help, Bug report and Partnership, each with its own questions, welcome text and staff (partnership tickets only go to Owner, Management and Admin), closed tickets locked and kept, and the panel posted. A kind or panel you have changed is kept; one you deleted is added again. The kit also has a `〉change-log` channel (Tidy up renames an old change-log channel instead of deleting it), the command list includes `/rank`, `/remind` and `/afk`, and the welcome post points to the ticket panel and no longer mentions a channel the kit does not make.
- The Discord settings lines are read-only and fail safe: if Discord does not give the bot the information, the page shows without the line.

## 5.30.0

The last of the setup audit, and the Verified role can now be accepted with a confirm.

- **Verified role with a mild extra permission.** If the role has only Mention @everyone, Manage Messages, Timeout Members or Manage Webhooks, you get a confirm screen saying what every verified member would get. Only an Administrator can press **Use it anyway**. If the role's permissions change later, verification stops giving it and Permission check says so. Administrator, Manage Server, Manage Roles, Manage Channels, Kick and Ban are still refused, and so is @everyone.
- **The setup home starts with "Start here"** (Logs, Welcome & leave, Permission check). What you have set up shows by what it does ("Posting to #welcome"), and the optional tools you have not set up are a count instead of a list of 30. Discord allows five rows of menus on a message, so there are five menus, not seven: Permission check moved to Bot settings, and Tickets, applications and alerts share one menu.
- **Discord settings check.** A new page under Bot settings, and a read-only line on Verification, Welcome & leave, Logs, AutoMod, Raid protection, Events and Role menus, saying what Discord already does (its verification level and rules screening, its own join message, its audit log, its AutoMod rule count, raid alerts and paused invites). It only reads Discord, stores nothing and changes nothing.
- **Switchboard lists every feature**, grouped, including Voice panel, Streamer alerts, Game and Free game alerts, Feeds (once the bot owner switches them on), Role menus, Scheduled posts, Stat channels and Events. A feature with no single switch says "no switch". The two extra menus for opening features are gone, because the Setup home does that.
- **One name for each feature.** Invite tracking and Custom replies had a different name on their screen than in the menu, and the Switchboard screen is called Switchboard.
- **One rule for buttons: the label says what pressing does.** The On and Off button on a page is now "Turn on" or "Turn off" (green when pressing it turns something on), and Verification's DM prompt and Staff buttons and the Owner message button follow the same rule.
- **Logs** has a "Where do other logs go?" section for the pages that keep a log channel of their own: Security Check Point, Invite tracking, Tickets, Applications and Auto roles.

## 5.29.0

The rest of the setup audit: one clearer "Who can do what", test buttons for the alerts, and a clearer message when a role is refused. This version also includes everything in 5.28.0, which was never pushed.

**Roles the bot refuses**

- **The refusal names every permission** the role has that the bot never hands out (for example "Mention @everyone, @here and All Roles", which a copy of the default Member role usually has) and says where to switch it off: Server Settings > Roles > the role > Permissions. Verification says the same when the role cannot be given. There is no way around the refusal on purpose: a role that can ping everyone or manage the server is not given out by the bot.

**Who can do what**

- **"Setups" are now called role groups** everywhere (screens, help, audit log).
- **Fewer, clearer areas.** The Tickets and Applications setup pages sit in the Tickets and Applications areas, and the leftover area is named Setup: Alerts and feeds.
- **One list, three buttons.** Each area is one list of options. Tick what you want, then press **Allow ticked**, **Block ticked** or **Default for ticked**. Allow only shows for a group that picks what is allowed. Risky pages still need an Administrator.

**Setup pages**

- **Command rules** shows how many staff commands there are and how many a role group changes, and lists only those. Cooldowns lists only the commands that have one.
- **Voice panel:** the buttons-and-look page says what Display gives, and has a Preview button (every button switched off).
- **Call card:** Move and Leave have a colour dropdown (Blurple, Grey, Green, Red). The wording pop-up is plain text boxes, with no "wording | colour" typing.
- **Voice leaderboard:** the tier roles are on one screen with a tier list and a role picker, and it moves to the next tier that has no role.
- **Streamer alerts** and **Free game alerts** are numbered steps. Add streamer and the test buttons are switched off until a channel is picked, and there is a **Send a test alert** and **Send a test post** button (no ping).
- **Feeds** stays off the setup home menu until the bot owner switches it on for the server.
- **Tickets:** **Remove feature** is on the main page. The first message look has its own screen (More > First message look), and the Ticket buttons screen only holds the buttons.
- **Applications:** a position's rules are grouped under Who can apply, When one comes in, and After a decision.

## 5.28.0

Setup that lets you name everything yourself, a "Where things go" screen for Applications, ticket categories for each kind of ticket, a stats fix, and the rest of the setup audit.

**Tickets and applications**

- **Your own kinds of ticket and positions first.** The guided setup for tickets and for applications starts with **Make your own** (name, emoji, description and questions). The presets are still there as an extra, so nobody has to use them. The same button is on the page that adds a position.
- **A category for each kind of ticket.** Support, Bug reports and the rest can each have their own category for open tickets and one for closed tickets. There is a new step in the guided setup for it (the guided setup now has seven steps), with **Make for this kind** and **Make for every kind** to create the categories for you. Nothing already chosen is replaced.
- **Ticket names for each kind.** A kind of ticket can have its own name pattern, such as `partner-{number}`, in the guided setup or in its Details. A kind without one uses the server's pattern. Escalating a ticket uses the new kind's pattern.
- **Each kind shows a checklist** (description, questions, welcome text, staff, own category). The ticket page's **More** button is now called **Limits and more**. The Escalate buttons say what they do ("Free it for others to claim: yes").
- **Applications: one Where things go screen** for the waiting, accepted and denied channels, with Make the missing channels. The accepted and denied pickers only show when posts move. **Waiting channel** is the name everywhere. Decisions only shows the delete timer when posts are deleted. **Remove feature** moved to the main page, and there is a **Blocked people** page with a user picker to block and a list to unblock.

**Stats**

- **Screen share with others.** My card and User lookup show how much of a person's streaming time someone else was in the call (the bot cannot see who is watching, so this is the most the Discord Streaming badge could count). Time streaming now also shows its share of voice time, like muted and deafened time.
- **Fixed:** leaving voice, or moving to another channel, while streaming never closed the stream, so that time was lost. It is now saved.

**Setup**

- **Make it for me** now also works for the Sticky messages page, Discord Onboarding's channel lists, the Custom replies channel list (the channels already chosen are kept) and the log channel for one kind of event.
- **Verification:** the method, the youngest account and the auto-remove time are three dropdowns with plain choices on one screen, and **Make the roles for me** creates the Verified and Unverified roles.
- **Anti-nuke:** the limits screen lists and edits all nine limits (before, four of the full level's limits could not be changed). The alert reads as a sentence.
- **Birthdays:** the time zone is a dropdown of plain names, like Display, with "Follow the server time zone".
- **/leaderboard (levels):** the post in the channel has Previous, Next and Show voice time buttons. They answer the person who presses them in private and never change the post for others.
- **Logs:** the rule that Moderation actions and Verification always record everything is said once, on the Logs page. More options links to Message filters, Raid protection and Security Check Point.
- **Wording:** Raid protection says what raid mode catches and what the age gate always does. The AutoMod timeout menus are labelled Filter timeout and Strike timeout. Security Check Point says who is never actioned. The Stats command shows the channel picker only for One channel only. Suggestions, Stat channels and Events lose their greyed-out buttons and repeated lines. Scheduled posts has a Time zone button. Custom replies shows the chosen roles and channels, and has the placeholders under Help. The Display buttons name their current choice.
- **Easier to read.** Sentences written as small text in setup screens and log cards are shown at the normal size. Small text is only kept for short labels.

**Discord changes**

- Since 16 November Discord shows a channel the bot cannot see as `___hidden___`. The bot no longer saves or shows that name for voice sessions, the voice panel or the startup log.

## 5.27.0

A big update: templates you can fully control and share, Discord's own Onboarding managed from the bot, Moderation folded into Logs, a better voice panel, free game alerts that find Steam giveaways again, and a set of member features (levels, reminders, AFK, starboard, counting, sticky messages). Two files are removed (`src/onboarding.js` and `src/setupModeration.js`). Two new database steps (19 and 20) run by themselves and only add tables and columns. There are three new slash commands (`/rank`, `/afk`, `/remind`): the bot registers them when it starts. No new permission or Developer Portal change is needed, but Discord's Onboarding needs Manage Server and Manage Roles, which the invite already includes.

**Setup**

- **"Make it for me" next to every channel picker.** Wherever /setup asks you to choose a channel (welcome, leave, free games, streamers, game updates, feeds, the voice leaderboard and panel, Role menus, Verification, Suggestions, Scheduled posts, Events, Announcements, Wrapped, Levels, Starboard, Counting, the logs, the ticket and application panels and more) there is now a **Make #name for me** button. It shows the channel, lets you rename it and choose its category, makes it, and then saves it exactly as if you had picked it yourself. Channels only the bot should write in are read-only for everyone else, and channels meant for staff (raid alerts, AutoMod log, digest, logs) can be seen only by you, administrators and the bot until you give your staff access in Discord. Pages that already had their own "make" button keep that one. The channels it makes are remembered like the other channels the bot makes.
- **Tickets: Where things go.** The ticket log and transcript channels were set in six places. They are now chosen on one screen, **Where things go**, which also lists each event's own log channel and each ticket type's own places. The main ticket page and Log events link to it instead of repeating the picker.
- **Welcome and Leave posts.** The long list of placeholders is now one short line with the full list under **Help**. A page says why a button is greyed out (for example, Edit embed needs the Embed format), says when `{inviter}` and `{invites}` need Invite tracking, and the Leave forms show hints that fit a leave post.
- **A clearer home menu.** Five menus: Members & roles, Safety & moderation, Community & voice, **Tickets & alerts** (tickets, applications and the alert pages) and **Bot settings** (who can do what, command rules, Display, Announcements, Switchboard, Templates and Fix guides). Invites moved to Members & roles. Who can do what still works per page, so nothing changes for the people who already have access.
- **One name for each feature.** The menu, the page title and the Switchboard now use the same name: Welcome & leave, Raid protection, Invite tracking, Wrapped, Anti-nuke, Staff digest, Discord Onboarding, Voice leaderboard. The Switchboard also lists Levels, Starboard, Counting game, Sticky messages and AFK notes.

**Templates**

- **A plan before anything changes.** Adding a template now shows every role and channel with a choice: **Create**, **Keep** what you have, **Replace** (change the existing one to match), **Rename** (an item you already have becomes the template's item, with its messages and members), **Replace with a new one and delete the old**, or **Skip**. Nothing is touched until you press Apply. A clash with Discord's limits is said before it starts.
- **Deleting is possible, and careful.** Items that are in your server but not in the template can be marked for deletion on their own screen. Administrators can do it, with a second confirmation, and the bot saves a snapshot first. The server owner can switch it to owner-only on the Templates page ("Who can do what" screen). Everything is done in a safe order (roles, renames and changes, new items, deletes last) and can be undone for a day.
- **Full control of your own templates.** Save the server and tick what goes in (roles, channels, bot settings, name, categories). Open a saved template to rename, move, add or take out single roles and channels, and rename the template.
- **Sharing.** A code to give to anyone. Sharing in the public library is optional, and nothing is shared until the bot owner has looked at it (in /owner > Templates). A shared template can be taken down and its code stops working at once.
- **A library.** Search by words, filter by category, sort (most used, most liked, newest, recently updated, smallest), look inside before adding, like a template (once per server), report one, and see which ones are Featured. Five ready-made starters are included. Discord's own server templates (discord.new links) can be read, and one can be made from your server.
- Who may do what is split: with Manage Server a person can browse, look inside, save, edit and copy templates. Adding a template to the server, sharing and deleting need Administrator.

**Discord Onboarding (replaces the bot's own "Onboarding")**

- The old "Get started" message clashed with Discord's own Onboarding, so it is gone. **/setup > Discord Onboarding** now reads and edits the real thing: the default channels, the questions, and for each answer the roles and channels it gives. Edit as much as you like, then press **Save to Discord**: nothing reaches Discord before that, and the bot refuses to save over a change someone made in Discord's settings after you opened it.
- Ready-made question sets (games, pronouns, region, why they joined), the 7 channels and 5 open to everyone rule that Discord needs before Onboarding can be on, with a checklist, and **Put it back as it was** for an hour after saving.
- Roles with powerful permissions are never offered as answers.
- If the bot cannot read Onboarding (the server is not a Community server, or a permission is missing), the page says so and stays read-only instead of failing.
- Auto roles now shows whether Discord's Onboarding is on, and warns when roles are waiting for it and it is off.
- When the bot starts, the old Get started message is removed from the channel it was posted in and its saved settings are cleared. Old buttons that are still around answer that they are no longer used.

**Logs**

- **Moderation is part of Logs.** The separate Moderation page is gone (`src/setupModeration.js` is deleted). Its settings are on the Logs page, with a case count, a Tell-members switch (members are told when they get a warning, timeout, kick or ban) and a warning when the bot lacks a permission.
- Wording: "All 10 events on" instead of "10 of 10 kinds on", and the log audit says how many logs have no channel and how many events are off. Its lists end with "…and N more" instead of stopping in the middle of a word.

**Voice panel**

- The drop-down on the panel was being ignored, so the buttons people use most are now buttons: Join, Move, Leave, **Leaderboard** and **My card**. Busy times, Weekly recap, Server Wrapped, My Wrapped and User lookup are in a **More** drop-down that says what is inside it. A server that chose its own buttons earlier keeps exactly the look it has.
- **/setup > Voice panel > Look** has a Buttons picker, a More menu picker and a Look picker. Taking a button off the panel puts it in the menu.

**Levels, rank card and more**

- **Levels.** Members earn xp by chatting (once per wait, so spamming does not help) and by time in voice (the AFK channel never counts, and a visit counts for at most 8 hours). **/rank** shows a picture card with level, rank, xp bar, messages and time in voice. **/leaderboard** can rank by level, and the voice leaderboard has a button to switch. Off until a server switches it on.
- **Level roles.** As many as you like, each at its own level. Keep every earlier role or only the highest. Roles with powerful permissions, bot roles and roles above the bot are refused, and the page names what is wrong. **Give roles now** fixes everyone.
- Setup: xp per message and the wait, xp per minute in voice, channels and roles that earn nothing, where level-ups go (the channel, one channel, a private message or nowhere), the level-up message, the card background and accent colour, and a Members screen to set or reset someone's level or start everyone over.
- **/remind** (`me`, `list`, `cancel`): a note to yourself, sent back in a private message or in the channel, from 10 seconds to a year, 25 waiting at a time. A reminder in a channel can only ping the person who set it.
- **/afk**: a short note. People who mention you see it, and it comes off when you write again. Off until a server turns it on.
- **Starboard**: messages with enough reactions of your emoji are copied to a showcase channel and removed again if the reactions drop. Nothing from private or age-restricted channels is ever copied.
- **Counting game**: everyone counts up together in one channel. A wrong number or the same person twice starts again (or the message is deleted, your choice). The best count is kept.
- **Sticky messages**: a note the bot keeps at the bottom of up to 10 channels.
- Each of these has its own page under **Community & voice** and its own switch in the Switchboard. Levels, reminders and AFK notes are part of **/privacy**, so a member can see and delete their numbers,.

**Fixes and wording**

- **Steam giveaways were being missed.** The bot only looked at the games Steam features on its store lists, so a publisher giving a game away (for example Call of Juarez: Gunslinger) never showed up. It now also searches Steam's own store for games on sale at 100% off, and checks each one against Steam's price information before posting, so only real "free to keep" games are posted (no DLC, demos or half-price deals).
- If one of Steam's lists can't be reached, the other still works, and the log says which one failed.
- Games found this way don't show an "Offer ends" time, because Steam doesn't give one for them.
- Free game alerts: "Pick a channel and all three stores (Epic, Steam and GOG) start posting there. You can turn any of them off after."
- Auto roles: the button "Remove all" is now "Clear the lists", so it does not sound like it takes roles from members.
- Anti-nuke: "Save a copy when an attack starts" says what it does.
- Join to create: "Block bad words in room names" instead of "AutoMod words".
- Security Check Point: Softban says what it does (ban, then unban straight away, which deletes their recent messages).
- Fix guides: the back button says "Back".
- **The voice panel no longer retries forever.** When the channel (or the message) of a server's voice panel is deleted in Discord, the bot used to fail to update it every minute. It now forgets the panel; **/setup > Voice panel** shows "Not posted" and can post it again.

## 5.26.1

A fix for the profile banner on welcome and leave images, which found no banner for members who had one.

**Fixes**

- **The banner is now looked up properly.** Discord's member information often says "no banner" when it simply has not looked, and 5.26.0 believed it, so the plain image style was used. The bot now asks Discord for the banner itself.
- **Server profile banners.** A banner a member set only for your server is used first, then their main profile banner.
- If a banner lookup fails, the log says so (a warning) instead of staying silent, and the image falls back to the normal style.

## 5.26.0

The welcome and leave image can use the member's profile banner as its background. Nothing here needs a change in the Developer Portal, a new permission or a new slash command, and nothing is stored that was not stored before.

**Welcome & leave**

- **Profile banner as the background.** On each post's page (/setup > Welcome & leave > Welcome post or Leave post) there is a new **Banner** button, off by default and kept separately for the welcome and the leave post. When it is on, the member's own profile banner fills the image behind the avatar and name, darkened a little (more at the bottom) so the text stays easy to read. It sits over the image style you picked, so members who have no banner still get that style, and a banner that cannot be loaded does the same. The summary on the page says whether it is on, and **Preview** shows it with your own banner.
- **Animated banners animate.** Nitro members often have an animated banner (a GIF). For them the welcome or leave image is an animated GIF too, with the avatar and name on top. Discord's colour limit for GIFs is 256 colours, so a very colourful banner can look a little banded. A banner with a lot of frames is thinned to at most 50, keeping the same running time, and the image is kept under Discord's size limit.
- **Falls back to a still picture.** If an animated card cannot be drawn (the GIF is broken, too big or takes too long), or when several animated banners arrive at once (one is drawn at a time, at most four a minute), the member gets the still card with the first frame of the banner instead. A post is never lost because of a banner.
- **Cheap on busy days.** The banner is only looked up when the image is drawn, so during a raid, when only the first few joins each minute get a picture, the rest cost nothing extra. A member Discord already says has no banner costs no extra request.
- **No new packages.** The GIF reading and writing is part of the bot (`src/gif.js`), so there is nothing new to install.

## 5.25.0

Smarter forms for tickets and applications, and help that can answer a question before a ticket is opened. Nothing here needs a change in the Developer Portal, a new permission or a new slash command, and nothing is stored that was not stored before. Questions you already wrote keep working exactly as they were.

**Forms (tickets and applications)**

- **Dropdown questions.** Add `(choice: PC / Xbox / PlayStation)` to the end of a question line and people pick one answer from a dropdown inside the form. `(multi: A / B / C)` lets them pick several. Up to 25 choices (the choices of a pick-several question can't contain commas). In an application answered by direct message, the same questions show a menu under the message instead.
- **Answer checks.** `(min 50)` needs at least 50 characters, `(number 16-99)` needs a number in that range, and `(link)` needs a web link. The form window enforces the length by itself. For the rest, a wrong answer brings up a message saying what to change and a **Try again** button that opens the form again with everything they typed still filled in. In a direct message the bot just asks the question again.
- **Questions that only show for some answers.** `(if 3 = Yes)` asks a question only when question 3 was answered Yes. `(if 3 != No)` asks it for any other answer, and `(if 3 = Yes / Maybe)` matches either. The bot works out the parts of the form by itself: a question goes in a later part than the one it depends on, and it is left out of the answers when it is not asked. Questions are numbered from 1, counting every line, and the Questions screen now shows them with their numbers and what is special about each one. A form can still have at most 4 parts (5 for applications), and the editor says so when conditions would make it longer.
- **Decline rule for applications.** `(decline if <16: You must be 16 or older.)` declines the application as soon as the answer fails the rule, and the applicant sees the message you wrote. The application is saved as denied and posted where decided applications go (the Denied channel, or the waiting channel if you keep decided posts there), marked **Declined automatically** with the message and all the answers given so far. It has no buttons, nobody is pinged, and it is left out of the decision-time stats. It also shows in `/apply mine`, the log and the CSV export, and it counts for the waiting time between tries like any denied application. Works with `<` and `>` for numbers and `=` and `!=` for dropdown answers. Someone who keeps sending the same failing answer is told every time, but only the first is posted for your team in an hour.
- The Questions screens in /setup now list what you can put in brackets, and the editor holds up to 4000 characters, so longer questions with choices are not cut off.

**Tickets**

- **Help before a ticket opens.** Each category has a new page, **Before opening** (/setup > Tickets > Categories). It can show a message first, with a Continue button, and it can answer questions: you add answers with a few words to look for, the member types what they need, and if a word matches they see your answer privately with **That solved it** and **Open a ticket anyway**. No match, or no wish for help, and they carry on to the form. It is off by default for every category, the page counts how many answers were shown, how many solved it and how many opened a ticket anyway, and every rule (open or closed, limits per person, roles) is still checked.
- **Escalate can post the new kind's welcome.** Under /setup > Tickets > More > Escalate there is a new switch, off by default. When it is on, the new category's welcome title and text are posted in the ticket after the escalation message, so the new team sees what that kind of ticket is for.

**Left for later**

- Closing or pinging tickets after a time without a reply. It needs a small database change, so it comes on its own.

## 5.24.0

Ticket upgrades, plus faster My card and User lookup. Nothing here needs a change in the Developer Portal or a new permission. The slash commands update by themselves when the bot starts (`/ticket` gets one new command, `escalate`).

**Tickets**

- **Escalate.** A new button inside tickets (off by default, switch it on under /setup > Tickets > More > Ticket buttons) and `/ticket escalate`. Staff pick another kind of ticket, add a reason if they want, and the ticket moves to that team: the old team loses access, the new team gets it and is pinged, the header shows the new kind, and the reason goes in the ticket and the log. Under /setup > Tickets > More > Escalate you choose whether the ticket is handed back so anyone can claim it (on), whether it is renamed with the new kind (on), and what the message says, with a preview. `/ticket move` works as before.
- **Choose the export format.** The Transcript button and `/ticket transcript` now offer HTML, plain text, **CSV** (one row per message, opens in Excel or Sheets) and **JSON**. The format a transcript is made in when a ticket closes can be CSV or JSON too (/setup > Tickets > More > Transcripts). A transcript that is too big for Discord drops its oldest messages instead of being cut in half. Text starting with `=` or `+` is marked in CSV so a spreadsheet does not run it.
- **Response times.** `/ticket stats` now shows the last 30 days: average and median time to a first response, how many were answered within an hour, average and median time to close, how many tickets are waiting for a first response and for how long, and the first response time for each kind of ticket. A first response is the first message from staff, or the ticket being claimed, whichever comes first.
- **Applications.** `/application stats` adds the last 30 days: average and median time to decide, the share decided within a day, and how long the oldest waiting application has waited.
- **Renamed.** The applications button **Interview** is now **Open ticket with user**, which says what it does. Servers that renamed it themselves keep their name. It opens an Applicant ticket by default.

**Fixes**

- **My card and User lookup no longer time out.** They built the whole card before answering and, on a slow database, Discord gave up waiting ("This interaction failed"). The bot now answers straight away and sends the card when it is ready.

## 5.23.0

A bigger Who can do what (bot manager roles), voice habits on the member card and in User lookup, and a Feeds page that says why feeds are not posting. Nothing here needs a change in the Developer Portal. Setups you already made keep working and are shown with an access level. The database gets two small new tables the first time the bot starts.

**Who can do what**

- **Access levels.** Each setup now has one of three levels, picked in a menu at the top of its page. **Same as an admin** can use every command and every setup page, including the risky ones (Control, Anti-nuke, Templates, Protection). **Same as an admin, except…** is everything apart from what you block. **Only what I pick** is the old behaviour: only what you allow, and the rest follows Discord. Only the owner and Administrators can hand out the first two.
- **A summary of every area.** The setup page lists each area (Features, Moderation, Tickets, Applications, Tools, People and the setup pages) as All, N of M or Default, with how many are blocked.
- **Edit one area at a time.** An area has its own page with an Allowed menu and a Not allowed menu, and buttons to **Allow all here**, **Block all here** and **Clear here**. Without Administrator, the risky pages stay as they were.
- **Check a member.** Pick anyone and see what they can do: the roles that count, how much of each area they have, what a setup blocks, and what is left to a Discord permission they lack. The owner and Administrators show as able to do everything. It is also on the list page.
- **Presets.** "Full access" is now **Same as an admin**, and "Head staff" is the same level with the four risky pages blocked.
- **Fix.** The Community tools hub page can now be opened by a role with the same access as an admin, without Manage Server.

**Voice habits on the member card**

- **Usually in voice.** My card and User lookup now show the three hours a member is most often in voice, their quietest six hours, and a chart of the whole day. It shows as soon as there is any voice time, however little. It uses the voice sessions the bot already keeps (the last 90 days), in the server's own time zone and clock. Time in the AFK channel is left out. Where a server counts messages, the card also shows when the member chats most.
- **Time muted and time deafened.** Recorded in every server all the time, like voice time, with no switch. The card shows each as a time and a share of their voice time, with the date it counts from. That date is the first time the bot saw the server with this update, so there is nothing before it. A deafened member is also muted, but that is counted once, as deafened. /setup > Wrapped has **Erase muted time**, which deletes what was recorded and starts again from now.
- **Members can hide it.** /privacy has a button to hide your usual hours and muted time from other people's lookups. You always see your own. Deleting your data does not undo the choice. The privacy policy, the README, /help and the owner's Erase a member screen list the new data, and "Delete my data" and the yearly reset cover it too.

**Feeds**

- **The Feeds page says why nothing is posting.** When the bot owner has switched feeds off, locked them for the server or kept them in beta, the page says which one, and where the owner changes it.
- **Test posts warn you.** A test post still works while feeds are off for the server, so it now tells you that new posts will not be sent.

## 5.22.1

Wording only. Nothing here needs a change in the Developer Portal.

- **Privacy policy and README.** They now say how long ticket and application records are kept, that a server can have closed ticket channels deleted after a set time, that an application nobody decides can expire, and that the applicant is told the result by direct message. The README's Data list now covers tickets, applications and invite records.

## 5.22.0

A fuller setup for tickets and applications: the bot can make the channels for every kind of log and for each category or position, closed tickets can clean up after themselves, and decisions on applications give you more control. Nothing here needs a change in the Developer Portal.

**Tickets**

- **A log channel for each event.** Ticket opened, closed (which also covers reopened, deleted and transcript saved), activity (claimed, reassigned, people added) and ratings can each go to their own channel. Anything you leave blank uses the main log channel. A new **Log channels by event** page lets you pick them or have the bot make them, staff only, under a "Ticket logs" category.
- **Channels for each category.** A category can have its own open ticket category, closed ticket category, log channel and transcript channel. The bot can make a log and a transcript channel named after the category. What is left blank uses the server's.
- **Delete closed tickets later.** Choose to keep closed tickets for 1, 3, 7, 14, 30 or 90 days and the bot deletes the channel afterwards and logs it. The default is never. The transcript is still saved when the ticket closes.
- **Closing page and wizard.** The Closing page and wizard step 5 have the new delete choice. The Channels and Events pages list who has their own channels.

**Applications**

- **Roles on a decision.** Each position can give a role when accepted (as before), take roles away when accepted, such as an Applicant role, and give a role when denied. The bot checks it can manage every role before it decides, and says so when the applicant has left.
- **Channels for each position.** A position can have its own waiting, accepted and denied channels, or have the bot make them, staff only. Blank means the server's channels.
- **Saved reasons.** Keep up to 25 ready-made accept and deny reasons. Accept with reason and Deny with reason offer them in a menu, and the reviewer can still change the wording before it is sent.
- **Reminders and expiry.** Remind the team once when an application has waited 6 hours to 7 days, and optionally close applications nobody decided after 3 to 90 days. An expired application says so on its post, the applicant is told, it is logged, and it does not count towards the cooldown.
- **Stats and logs.** Expired applications are counted in the stats, and "An application expires" is a new log event.
- **Ready checks.** The home page, the switches page and the guided setup treat applications as ready when every position has a waiting channel, its own or the server's. `/application export` can filter by Expired.

**Fixes**

- Moving the database to PostgreSQL now copies a ticket's priority and notes.
- Wizard step 2 no longer loses its Back and Next buttons when closed tickets are renamed.

## 5.21.1

Bot manager roles now reach the rest of the bot. A role with no Discord permissions at all can run exactly what you allow it, and nothing else. Nothing here needs a change in the Developer Portal.

- **More options in Who can do what.** New yes or no choices for raid mode, lockdown, the member overview, the server check-up and snapshots (a risky one, kept apart), for approving and rejecting verification, for the invite tools, the stream, game and free game alerts, birthdays and voice rooms.
- **Those commands follow your choices.** `/raidmode`, `/lockdown`, `/serverhealth`, `/snapshot` and `/members` no longer need a Discord permission to appear or run. They are visible to everyone and checked when used, like the other staff commands.
- **Allowed roles count as staff.** Someone in a setup that has anything allowed is treated as staff by AutoMod, the checkpoint, logs and cooldowns.
- **Clearer help.** The Who can do what help now says the Discord role needs no permissions, that Discord still decides which channels a role can see, and that the bot will not act on someone whose top role is the same as or higher than the person acting.
- **Application posts.** The application number is no longer shown twice on a post that is still waiting.
- **Wording.** Small fixes to the Applications setup text and the birthdays staff option.

## 5.21.0

Bot manager roles, a bigger Tickets page and a better Applications flow. Nothing here needs a change in the Developer Portal.

**Who can do what**

- **Many bot manager roles.** Make as many setups as you like, each with its own name and roles. For every option you choose Allowed, Not allowed or Default. Default means Discord's own permission decides.
- **Allowed works without the Discord permission.** A role can be allowed to use any command, any ticket tool, reviewing applications or any `/setup` page, even without Manage Server. That includes the whole bot if you want it to.
- **Not allowed beats the Discord permission.** Someone with Manage Server can be blocked from a single option. The server owner and anyone with Administrator are never blocked.
- **When two roles disagree.** Not allowed wins by default, and there is a switch to let Allowed win instead. The page warns you when setups disagree.
- **Only the owner and Administrators edit setups.** They can also allow the four risky setup pages (Who can do what, Anti-nuke, Templates and Protection) as single options.
- **Staff commands are visible to everyone** in the command menu. The bot checks who may use them when they run, so a role you allow can use them without the Discord permission.

**Tickets**

- **A fuller ticket message.** Opened by, category, who is handling it, priority and staff are listed in the ticket, and each answer sits in its own block.
- **Staff commands.** `/ticket` now has claim, unclaim, assign, open, delete, rename, move, priority, note, notes, transcript, closerequest, info and reply. `/panel` posts or refreshes a panel.
- **Priority and private notes** for each ticket.
- **Saved replies.** Write a reply once, send it into any ticket with `/ticket reply`.
- **Automatic replies inside tickets.** Per category, pick the words or phrases that trigger a reply. A reply can be sent once or again after a set time, and with or without the ticket buttons. Replies stop when staff answer, unless you turn that off. Try a message shows what would trigger. Copy replies from another category.
- **Channels page.** Pick the open and closed categories, the log channel and the transcript channel, or let the bot make what is missing. Log and transcript channels are only visible to staff.
- **Guided setup.** A six step walk through staff, channels, categories, the panel, closing and transcripts, and going live.

**Applications**

- **Waiting, Accepted, Denied.** New applications wait in one channel and the post moves to the Accepted or Denied channel when the team decides. Editing the post, deleting it later or keeping one channel are still choices.
- **Easier to read.** Each answer is in its own block with space between them. Long forms share blocks so the post always fits.
- **`/application` for reviewers.** `pending`, `review`, `history`, `stats`, `blacklist` and `export` (a CSV file).
- **Block list.** Stop a person from applying.
- **Guided setup** and a button that makes the three channels for you.

**Fixes**

- Starting an application by direct message no longer shows "Unknown interaction" when the check takes a moment.
- Long posts in the container layout can no longer go over Discord's limits.

## 5.20.1

A tidy-up of 5.20.0. Every page in `/setup` and `/owner` now looks and works the same way, and two small bugs are fixed. Nothing here needs a change in the Developer Portal.

**Setup and owner pages**

- **Same layout on every page.** Each page opens with the section line, whether the feature is On, Off or Needs setup, one plain sentence about it, and its settings listed underneath.
- **The same buttons at the bottom.** Where a page has them, you will find On/Off, Preview, Reset to default, Help and Back in the same place. The On/Off button switches the whole feature; extra switches for single parts sit inside the page.
- **A Help button on every page.** It explains the page in a few plain lines. Nothing that was on a page before has been removed; longer explanations moved behind Help.
- **Auto roles can be paused.** Auto roles now has an On/Off button, so you can stop giving roles to new members without losing your settings.
- **On/Off and Reset where you expect them.** Welcome & leave, Anti-nuke, Staff digest, Raid protection, AutoMod, Suggestions, Custom replies and the call card keep their On/Off in the bottom row, and pages such as Voice panel buttons, Announcements, Who can do what and Access have a Reset to default there too.

**Fixes**

- `/purge` and `/serverinfo` no longer show up in direct messages with the bot, where they could not work and caused an error. They are for servers only.
- A command with a very long option text no longer breaks the command log entry.

**Behind the scenes**

- The last files that still had leftover comments and notes were tidied. Nothing about how the bot looks or behaves changed because of this.

## 5.20.0

Tickets, applications, invite tracking and a message builder arrive, and every page in `/setup` and `/owner` now reads the same way. Turn on **Server Members** under Privileged Gateway Intents in the Developer Portal if it is not on already (invite tracking needs it), and use Update permissions once so the bot has the new permissions.

**New**

- **Tickets.** `/ticket` and a panel members press to open a private ticket. Choose the categories, the questions asked, who can see them, which buttons are inside a ticket, and how transcripts and ratings work. Staff can claim, close and reopen from the ticket itself.
- **Applications.** `/apply` and a panel for staff roles, events or anything else you run. Each form has its own questions and its own reviewers, and the applicant is told the result by direct message.
- **Invite tracking.** The bot now sees which invite each member used, who invited them and whether they stayed. `/invites` shows your own count, a leaderboard and your personal link. Staff can see who invited someone, adjust a count or reset it. Brand-new accounts, people who leave within minutes and people who come back through the same link can be left out of the count, and you choose each of those rules, plus whether members who left still count. It needs Manage Server, and personal links need Create Invite.
- **Message builder.** Write a post once and send or edit it as an embed, a container or plain text, with buttons that give a role, open a link or reply privately. Everything is previewed before it is sent.
- **Switchboard.** `/setup` > Switchboard lists every feature with its state (on, off, needs setup or locked by the owner) and an on/off switch for each, so nothing has to be hunted down.

**Setup and owner**

- **One look everywhere.** Every `/setup` and `/owner` page now carries the same section line, so you always know which page you are on, and the wording has been tidied to match.
- **Shared channel step.** Anywhere the bot creates channels (log channels, stat channels, tickets and the rest) it first asks you to pick existing ones or name new ones, and nothing is created before you confirm.
- **Quick-start tips.** Pages that are still empty, such as Community tools and Custom replies, now say where to begin. The tip disappears once something is set up.

**Smaller changes**

- Suggestions, events, role menus and auto roles have more options, and `/botinfo` and `/demo` have been refreshed.
- Direct messages that come from a server now have a "Sent from [server]" button that jumps back to the message.
- The `/setup` panel post can be pinned with one button.
- Tidier code behind the scenes: about a thousand lines of leftover comments and notes were removed. Nothing about how the bot looks or behaves changed.

## 5.19.3

- **Invite permissions.** The invite and the Update permissions button now ask for the same list as the Developer Portal. It adds Add Reactions (reaction role menus need it) and the permissions the coming ticket and application features use, plus what lets staff roles from templates keep their powers. A server that leaves any of these off only loses that one thing.
- **Anti-nuke page.** It now has a Full protection invite button (Administrator) of its own, instead of only in Fix guides. It disappears once the bot already has Administrator.

## 5.19.2

- **Security Check Point look.** The warning now reads "Do not send messages in this channel", with a short line saying what happens to anyone who posts, and a button showing the number caught (for example 🪤 Softbans: 1,234). Pressing it opens a private page with an explanation of what a Check Point is, this server's totals (including the last 7 days and the last catch) and the totals across every server: how many servers the bot is in and how many have been sent to the cells. A short joke closes the page. A server's post changes to the new look the next time it is refreshed or someone is caught.
- **Call card.** A control card left in a call's text chat before a restart is now removed when the bot leaves that call. Before, it stayed behind saying the bot was still there.

## 5.19.1

Small fixes to 5.19.0. Nothing here needs a change in the Developer Portal.

- **Owner switches.** `/voice` now has its own switch in `/owner` > Features (Voice control), and it also covers Join, Move and Leave on the panel and the call card. The Stats panel and the voice panel buttons follow the Voice leaderboard and Wrapped switches: a switched-off item answers with the usual "switched off" message, and `/stats` greys it out.
- **Server tools.** There are now more features than fit in one menu, so `/owner` > Servers > one server shows the lock list in two menus.
- **Verification.** After too many wrong codes, the staff log post could fail and the member never got the "try again later" message. Fixed.

## 5.19.0

Voice and stats get their own commands, the voice panel and the call card can look the way you want, and the Security Check Point has a new look. Nothing here needs a change in the Developer Portal.

**Commands**

- **`/voice`.** Join the bot to a voice channel, move it to another one or make it leave. It opens a private panel and checks who you are every time you press a button.
- **`/stats`.** My card, lookup, busy times, the weekly recap and Wrapped, in one private panel. In `/setup` > Stats command, choose whether it only works in one channel (and whether the answer is private or posted for everyone) or works anywhere with private answers.

**Voice panel**

- **Buttons and look.** Join, Move and Leave always stay. Choose which of the other buttons the panel has, and whether it is a container, an embed or the classic look. If you change the layout, the bot reposts the panel by itself.
- **Call card.** When the bot joins a call it can post a control card in that call's text chat. Choose the buttons, their wording and colours, the title and text, the accent colour, who can press them (everyone, people in the call, or staff) and whether the card is removed or kept when the bot leaves.

**Security Check Point**

- **New warning.** It is a container with the bot's picture and a button that shows how many it has caught, how many in the last 7 days, the last catch and what happens to them. The channel stays at the top of the list.

**Setup**

- **Making channels.** Everything that can make channels for you (logs, birthdays, Check Point, Join to create) now shows you what it will make first. Untick, rename, pick a category or have a new one, then create. The bot remembers what it made, so you can remove it again later from the same page.
- **Choosing channels.** The channel pickers now also show announcement channels.
- **Voice panel is optional.** It no longer counts towards the core setup.

## 5.18.0

Setup is easier to find your way around, welcome roles can wait for Discord's own rules and onboarding, and role menus and posts can look like the ones in other bots. Nothing here needs a change in the Developer Portal. Everything you set up before keeps working.

**Setup**

- **Four menus.** `/setup` is now four menus instead of one long list: Members & roles, Safety & moderation, Community & voice, and Alerts, feeds & looks. Suggestions, Custom replies, Scheduled posts, Stat channels and Events are their own entries, and so is Command rules.
- **Auto roles.** `/setup` > Auto roles gives every new member a role (up to five). Pick when: straight away, after they accept Discord's rules screening, after they finish Discord's onboarding, or after both. It used to sit under Welcome & leave. Bots never get these roles, and a role the bot should not hand out (powerful permissions, above the bot's role) is refused with the reason.
- **Verification is optional.** It no longer counts towards the core setup, and a Reset verification button puts every verification setting back to off. Clearing the verified role with the × now works.
- **Approve and Kick buttons are a choice.** The staff log only shows them when verification is set up and Staff buttons is switched on in `/setup` > Verification. They are off until you switch them on.
- **One raid number.** The raid alert inside Verification is gone. When Raid protection is off, the bot still warns staff about a burst of joins, using the joins number from Raid protection.
- **One time zone.** Birthdays follow the server time zone from Display unless you set a different one for birthdays.

**Role menus and posts**

- **Four formats.** A role menu can be a message, an embed, an embed with fields (with a banner image) or a container. Choose it in `/setup` > Role menus. New menus use the embed with fields and a banner, and a menu you already made keeps its look until you change it.
- **Button colours.** A menu with buttons can use grey, blue, green or red buttons.
- **Names match Discord.** Screens, help and wording now call the formats what Discord calls them: message, embed, image and container.

## 5.17.0

Role menus work like the ones in MEE6 and Carl-bot. Nothing here needs a change in the Developer Portal. Role menus you already made keep working.

**Role menus**

- **Three kinds.** A drop-down, one button per role, or reactions on the message. Pick the kind in `/setup` > Role menus.
- **Four modes.** Normal (choosing a role again takes it away), unique (one role from the menu at a time), add only (roles can be got but not handed back) and remove only.
- **Each role has its own look.** A label, an emoji and a description per role, a colour for the menu, a role someone needs to use it, and a limit on how many roles one member can hold from it. Up to 25 roles on a drop-down or buttons and 20 on reactions.
- **Change a menu after it is posted.** Save changes rewrites the message in place, so nobody has to delete and post it again.
- **Examples to start from.** Notification pings, colours, pronouns and games.
- A drop-down on an older menu now works the way buttons do: choosing a role you already have takes it away, instead of replacing your choice with only what you selected.

## 5.16.0

A big update: the bot is easier to set up, safer to run, and gets feeds, server templates and a rebuilt join-to-create. Nothing here needs a change in the Developer Portal. Servers that used 5.15 keep every setting they had.

**New**

- **Feeds.** `/setup` > Feeds follows a subreddit, any RSS or Atom feed, a YouTube channel (videos without Shorts) or a channel's Shorts, and posts what is new in a channel you pick, as a card or just the link. A role can be pinged, and include and exclude words filter what comes through. When you add a feed, what is already there counts as seen, so only newer posts are sent. Posts older than a week are never sent, at most five go out in a round, and a feed that fails twelve times in a row pauses itself and says why. Adult subreddits only go to age-restricted channels. A server follows up to 10 feeds by default.
- **Server templates.** `/setup` > Templates (Administrator) saves a server's roles, categories, channels and permissions, and adds one to another server. It only adds what is missing, matched by name, and never changes or deletes anything. The Administrator permission is never carried, a permission the bot does not have itself is left off the role (and listed), and permission overrides for individual members are never saved. There are five ready-made starters (Gaming, Creator, Support, Study, Small friends). A template can also carry some of the bot's own settings (welcome, protection, logs, look, temp voice, digest), chosen group by group, with an undo. Templates are private. A server can share one with a code, or list it in a public library, and the bot owner reviews every shared template before it works for anyone else. Any change to a shared template sends it back for review. A server keeps up to 5.
- **Join to create, rebuilt.** The person who owns a room runs it from a card in the room's chat: rename, set a limit, lock, turn chat on or off, and claim the room if the creator left. Staff choose the name pattern (ready-made or their own), the starting limit, room chat (creator decides, always on, always off), blocked words (their own list plus AutoMod's), and the wait between rooms, with a Reset. Names are checked against the blocked words, including swapped letters and spaces, when the room is made and on every rename. Room owners no longer get Discord's own Manage Channel, since it would bypass that check. Discord allows two renames per ten minutes and the card explains it.
- **Protection levels.** `/setup` > Protection levels sets Raid protection, AutoMod and Anti-nuke together: Off, Light, Standard or Strict, with a preview of what changes and an undo for the last change. It never touches channels, log channels, exempt roles, trusted people or word lists.
- **Command rules.** `/setup` > Who can do what > Command rules shows who sees which commands and lets a server set a cooldown for the commands members use. Staff, the server owner and the bot owner are never limited, and `/privacy` never is.
- **Fix guides and two invite links.** `/setup` > Fix guides covers the usual problems (bot role too low, blocked in a channel, missing permission, closed messages and so on) with what you see, why it happens and the steps to fix it. The Permission check links to them. The standard invite asks only for what the bot needs and doubles as an "update permissions" link. The full invite adds Administrator for servers that want the strongest anti-nuke.
- **A guide at the top of Logs.** `/setup` > Logs says what to do first and what is wrong, in plain words.
- **Read the rest.** A long patch note now shows its first part in the channel and a button that opens the rest, a page at a time, for the person who pressed it. The pages are kept for 30 days.
- **Giveaways.** Server boosters can get bonus entries, on their own or together with bonus roles.
- **Do not post.** The warning the bot posts in the trap channel can be reworded by the server.
- **Server limits.** What one server may create (role menus, giveaways, scheduled posts, planned events, stat channels, temp rooms, watched games, feeds, templates and leaderboard tiers) has one flat default, and the bot owner can raise or lower any of them for one server, up to what the screens can show.

**New panel look**

- `/setup` and `/owner` screens now use Discord's newer layout: one container with text, dividers and buttons inside it, instead of an embed. A message never switches from the new layout back to the old one, so an open screen keeps its look. The bot owner can turn it off in `/owner` (New panel look), and a server can keep the classic embeds for setup screens in `/setup` > Display. If Discord refuses a screen, the other look is tried once. Posts members see and the replies to other commands are not changed.

**For the bot owner**

- `/owner` > Feeds: how feeds are doing across every server, a switch for each source (Reddit, RSS, YouTube, Shorts) that stops reading it for everyone straight away and keeps every feed as it was, a list of feeds that are failing or paused (pause, resume or remove one), and a check that reads a real example of each source from the machine the bot runs on. Reddit and YouTube can refuse some hosts, so run this once after updating.
- `/owner` > Templates: the review queue. You see the layout and the names of any bot settings in it, never anything about a server's members. You can approve, reject with a reason, or take down a shared template later, and its code stops working at once.
- **A settings editor for any server.** `/owner` > Servers > a server > **Settings** shows everything that server has saved, in plain words, by area (basics, look, logs, verification, welcome, onboarding, protection, birthdays, community, leaderboard, join to create, alerts and feeds, digest, other). The common settings (channels, roles, switches, numbers, choices) can be changed there. Channels and roles are picked from that server's own list, and the same checks as `/setup` apply (the bot must be able to post in a channel, and a role it hands out cannot be a powerful one). Settings with lists or long text are read and reset here and changed in `/setup` inside the server. Every change is written to Recent changes.
- **Reset and undo.** Reset one area, or the whole server. It removes settings and the watch lists and automatic posts (alerts, feeds, custom replies, scheduled posts, giveaway presets), and never member data (voice time, cases, birthdays, suggestions, counts) or messages the bot already posted. What describes right now (a raid in progress, open rooms, a lockdown, who holds a lock) is kept. Each reset can be undone for 7 days; the last three are kept.
- **Beta features.** Any feature can be put in beta: only the servers you choose can use it, and the rest see a short "in beta" message. **Feeds** and **Server templates** start in beta, so add your test servers under `/owner` > Features first.
- **Temporary blocks.** Block a user or a server for a set time (1 minute to 365 days) or until you unblock it. The block list shows when each one ends, and a block that has run out is lifted and written to Recent changes.
- **Scheduled announcements.** On the review screen, **Schedule…** sends the announcement once, every day or every week at a UK time you choose, to the servers you picked. It runs through Scheduled tasks, where it can be paused, run now or deleted. A server that has left or been blocked since is skipped, and the task says how many were reached.
- **Export of recent changes.** `/owner` > Recent changes > **Export all as a file (CSV)**. The list now keeps 1000 lines (it was 200).
- **Erase one member.** `/owner` > Owner tools > **Erase a member** does what `/privacy` does, for one person, in every server or in one you choose. You see counts only, never what they wrote. Moderation cases stay.
- **Restore one server.** After you send a backup file to Restore from a backup, **Only one server…** puts back just that server's data and saved settings and leaves every other server alone. It sends you a safety backup first, checks every table afterwards and puts the server back as it was if anything differs. It refuses if a row in the backup uses an id that another server holds now.
- New things the owner can allow bot admins to do under Access (all off for admins unless you turn them on): Export recent changes, Erase a member, Server settings.
- Server inspector: members joined and left this week, whether invites are open or paused (by Discord, or by raid mode), what is running there (feeds, giveaways, streamers, game alerts) and an "Its logs" screen with recent warnings, recent changes made through the bot and where its logs go.

**Fixed and safer**

- Backups step down in size instead of failing past Discord's upload limit, no longer freeze the bot while they are built, and say what was left out. Restore refuses a damaged zip cleanly.
- Feed addresses and card pictures are fetched through a safe downloader: no private network addresses, size capped.
- A scheduled restart is recorded before it happens.
- The tables the bot keeps in memory for spam, raids and cooldowns now expire, so they no longer grow until the next restart.
- Free game posts are saved one at a time, so one failure does not lose the rest. Feed polling cannot overlap and reads a few feeds at once.
- Scam filter: fewer false positives, an allow list for each server, stricter link detection, and a blocked word can no longer freeze the bot.
- `/privacy` and erasure now cover giveaway entries, suggestions and votes.
- The snapshot schedule no longer reads every snapshot. Role menu advice and an empty menu are fixed. Welcome pictures are limited during a raid. One shared list of staff permissions is used everywhere.
- On PostgreSQL, an id counter that could fall behind the data after a move is now repaired.
- The Features list and the Access list had more entries than one Discord menu can hold (25); both now continue in a second menu.
- The owner's "Switch commands off" menu only showed the first 25 commands, so `/streamers`, `/suggest`, `/suggestion`, `/timeout`, `/unban`, `/unlock`, `/untimeout` and `/warn` could not be switched off. It now continues in a second menu.
- Every `/setup` and panel channel picker now refuses a channel the person choosing cannot see themselves, so nobody can point the bot at a staff-only room they have no access to.
- Scam filter and All links: sites typed as `https://www.Example.com/page` or `*.example.com` are saved as `example.com`, and a line that is not a site is left out and counted instead of saved as junk. The Scam page shows how many sites are always fine.
- A suggestion that cannot be posted is no longer kept, and two people suggesting at the same moment can no longer end up sharing one post. A custom reply is read back by what it is, not by being the newest.
- A planned (repeating) event is only forgotten when Discord says it is gone, not when Discord was slow to answer. Stat channels are left alone while Discord reports a server as down.
- A streamer's live post that cannot be sent (for example the channel was deleted) is reported once in a while, not every minute. YouTube channel links must have a real channel ID, and `m.` phone links for Kick, Twitch and YouTube are understood.
- The database address (`DATABASE_URL`) is blanked out in alerts, like the bot token.

## 5.15.0

This is a big one. It brings in everything that was planned for 5.12 to 5.15.

**Do this after updating:** in the Discord Developer Portal, switch on the **Presence** intent (Bot page) for the "people online" stat channel, and add **Attach Files**, **Create Public Threads** and **Send Messages in Threads** to the default install permissions. Servers that already have the bot can run `/setup` > **Permission check** to see what they are missing.

- **Reword what the bot says.** About 130 messages (giveaways, suggestions, alerts, verification, onboarding, moderation replies, the staff digest and more) have ready-made versions to pick from, a way to edit one, or your own text, with a Reset button. In `/owner` > **Messages** you set all of this. Servers can change only a few things, each where it is set up in `/setup`: the verification message (wording, button text and colours), the "Do not post in this channel" post, welcome and leave text, and temp voice room names. A giveaway can have its own post wording and its own winner message, set in the giveaway panel. Everything else, including every direct message the bot sends, is locked until you unlock it, and the code screen and "Why verify?" wording are owner only. If a server worded a message before it was locked, the wording is kept and comes back if you unlock that message.
- **Stream pictures.** The Kick stream picture now refreshes with each update instead of showing the first one again, and the small Twitch icon on live cards uses a working address.
- **Server controls.** `/owner` can approve or block servers, and switch whole features off for one server (24 features, from Giveaways to AutoMod). You choose which settings servers may change.
- **A better `/setup` home screen.** It shows what is done and what is still optional, in two lists, and **Permission check** now says which feature is missing which permission, in which channel, and whether the bot's role sits too low.
- **Owner panel tidy-up.** Same tools, grouped so they are easier to find. `ADMIN_IDS` users can use `/owner` for support work, with clear limits on what they can and cannot do. New: usage stats, a health screen, a server inspector (one server's settings, permission problems and recent warnings), scheduled tasks, restore from a backup and a database tidy-up.
- **Verification look.** `/setup` > Verification > **Look and wording** sets the button text, the button colour and the message colour, with ready-made looks. The message you posted changes in place, and **Post it again** brings it back if it was deleted.
- **Onboarding.** A new **Get started** message with three optional steps for new members: accept the rules, pick roles, write an intro. It can give a role at the end. Ready-made rule sets are included.
- **Birthdays.** `/birthday` opens a panel to set, lock or remove yours, set a time zone, add or remove a friend's and see the coming ones. The bot posts on the day (as a picture card or a plain post) and can give a birthday role. Ages only show if the member gave a year and the server allows it.
- **Giveaways.** `/giveaway` opens a panel to start, edit, end, delete and reroll them, see who entered and keep templates. A giveaway can have one prize or several, each with its own number of winners, and can repeat (every week, say). Entry rules: a role, voice time, account age, time in the server, messages sent, roles that cannot enter and roles that skip the rules. Roles can get bonus entries. The post can ping roles when it starts and has two looks (A or B), your own colour, button text and colour, a banner and your own wording. A giveaway can need a minimum number of entrants and is then cancelled, or extended once. Winners can get roles and a message, and can have a set time to press Claim, after which someone else is picked. Reroll picks as many new winners as you ask for.
- **Who can do what.** `/setup` > Who can do what lets an Administrator pick a Bot managers role that can use every feature, and up to five roles for each feature on its own (voice panel, giveaways, events, polls, suggestions). People with the usual Discord permission still always can. The voice panel's Join, Move and Leave buttons now all work for Manage Server, so Leave no longer needs the server owner.
- **Safer roles and messages.** The bot will not hand out a role with powerful permissions (Administrator, Manage Server, Manage Roles and similar) from role menus, verification, onboarding, welcome roles, birthdays or giveaways, and says why when you pick one. Setup pickers for channels now check that the bot can post there. Messages no longer ping anyone unless they are meant to (a role ping on an alert, a winner, a welcome), and pressing buttons faster than a person could slows down with a short notice.
- **Suggestions.** `/suggest` posts with vote buttons, and `/suggestion` lets staff approve, deny, consider or mark one done with a reason. The author is told by message, and each one can get a discussion thread.
- **Events.** `/event` plans Discord events (voice, stage or somewhere else), reminds people before the start and makes the next one when it repeats.
- **Custom replies and scheduled posts.** Your own commands (`/reply`) and keyword replies, and messages sent once, daily, weekly or monthly. Both come with ready-made starting points.
- **Stat channels.** Locked voice channels that show members, people, bots, **people online**, people in voice, boosts, channels or roles. Pick plain, with an emoji or in words, or write your own wording. Discord lets a channel be renamed twice every 10 minutes, so a change can take a few minutes to show, and the page says so. A stat channel that was deleted in Discord is taken off the list.
- **Anti-nuke and snapshots.** `/snapshot save` and `restore` keep a copy of the roles and channels, on a schedule if you want. Anti-nuke takes a snapshot at the first deleted channel or role, pauses the scheduled ones for 45 minutes so good copies are not pushed out, and can put back what was deleted. `/lockdown` stops everyone from sending messages in every channel until you lift it. Restoring takes a safety copy first.
- **Server health and staff digest.** `/serverhealth` lists inactive members, unused roles, powerful roles, permission problems, logs that are not set up and staff activity. A weekly digest of joins, leaves and moderation can go to a staff channel.
- **Clearer console and alerts.** The Twitch and Kick icon on live cards now comes from a steady address (the old ones redirected to a dead picture, a 404 once an hour). A picture that cannot be loaded now names its address in the console. A Steam news failure is one short line instead of a stack trace. When a voice connection drops, the console now says whether it came back within 30 seconds or was left for the next check. The Add streamer form no longer has a display name box: the name comes from the streamer's own channel.
- **One command, one panel.** `/giveaway`, `/birthday`, `/event`, `/poll` and `/suggestion` no longer have a list of subcommands. Each opens its own panel with buttons, menus and short forms, and only you see it. The panels do everything the subcommands did. The birthday, giveaway and event texts that mentioned the old subcommands now point to the panel.
- **Full control over the logs.** Every log is now made of kinds of event you can switch on or off one by one: voice (10, with stream started and stream stopped as separate switches), messages (3), leaves and removals (4: left, kicked, banned, softbanned), verification (4), moderation (8: bans, softbans, unbans, kicks, timeouts, lifted timeouts, warnings, locks and slowmode), bot protection (4: Do not post catches, message filter actions, raid protection, anti-nuke alerts), commands (2: commands used, buttons pressed) and server changes (16, including the bot's own changes such as stat channel names and temporary voice rooms, which start switched off). Setup is one path: `/setup` > Logs lists every log with its channel and how many kinds are on. Choosing a log opens one page with its channel menu and a menu where you tick exactly the kinds to record. Everything else (ready-made sets, who it records, ignore lists, create channels, the audit) sits under one **More options** button. Each kind says what it records and what you lose by switching it off, on the log's **What each kind does** page and again when you switch one off. Each kind can also go to a channel of its own. **Who it records** leaves out members, staff, other bots or this bot itself. **Ignore lists** (people, bots, roles, channels) now apply to the voice, message, leave, server change and command logs, not only to message logs. Moderation actions and Verification always record everything. **Ready-made sets** (Everything, Standard, Staff and safety, Quiet) switch kinds on or off in one go, show what they would change first and can be undone. **Create log channels** makes a private Logs category with one channel per log and lets you choose which roles can read it. The bot owner can lock a server's log settings from `/owner` > Servers > the server's tools: staff can still look, but not change anything.
- **Why someone left.** The leave log now says when a member was kicked, banned or softbanned, who did it and the reason (the Do not post channel included), instead of just "left". Kicks, bans and softbans are three separate switches. The status on a member's verification card says it too. This needs the bot to have View Audit Log, and the entry says so when it does not.
- **Bot protection log.** What the bot's own protection does is now a log with a switch for each part: Do not post catches, message filter actions, raid protection and anti-nuke alerts. Until you give it a channel it goes where it always went, the Moderation log, and a channel chosen on a feature's own setup page still wins. A purge summary now follows the Bulk deletes switch.
- **Clearer messages when the bot is missing a permission.** If a command fails because the bot is not allowed to do something, it now says what it was trying to do and what permission it needs, instead of a general error. The server owner is also messaged once a day per problem (at most five a day), and `/setup` > Permission check lists what was refused recently and has a switch to turn the owner message off.
- **Patch notes are always embeds.** Game update posts now always go out as classic embeds so the text is easy to read and copy, whatever look the server chose. Streamer and free game posts stay picture cards.
- **Epic free games.** A mystery game in a sale no longer says "normally 0".
- **Log audit.** `/setup` > Logs > **Log audit** shows every log, where it goes and what is missing. A new **Other changes** log covers 22 rarer Discord actions and is off until you turn it on.
- **Game updates.** Servers pick a game and a channel in `/setup` and the bot posts there itself. The Game Hub is gone. Fortnite updates are back (patch notes and all news). If fortnite.com refuses the bot's host, the news comes from Epic's own news feed instead. There is a button to test a source. Long patch notes are no longer cut off: a long bullet continues on the next line and a long post carries on in a second box, so a full post fits in one message.
- **Server log no longer fills up with the bot's own changes.** Stat channel names and temporary voice channels change all the time and each change was logged as a channel update. Changes made by this bot itself are now left out of the server log. They are a kind of their own, "This bot's own changes", under `/setup` > Logs > Server changes, and you can tick it to switch them back on.
- **Kick pictures.** The bot now asks Kick's picture server the way a browser does. If Kick still refuses the bot's host (answer 403), the post goes out without the picture and the log says so once an hour, not on every post.
- **`/help` and the README** now cover the new commands and screens.

## 5.11.0

- **PostgreSQL support, switched by you.** The bot can now keep everything in the managed PostgreSQL database on Discloud instead of the `data/pow-bot.db` file, with every server's settings moved in too. Nothing changes on its own: the bot keeps using the file until you choose. `/owner` > **Database** shows which one is in use and has: **Check connection**, **Dry run** (what a move would copy, writes nothing), **Test import** (copies everything across and compares it while the bot stays on the file), **Switch to PostgreSQL** and **Switch back to the file**, and **Export a copy**. A switch sends you a full backup first (and stops if it cannot), holds the bot still for a few seconds while everything is copied, compares every table, and only starts using PostgreSQL if it all matches. Otherwise nothing changes. The old file is kept, with a dated extra copy, so you can always go back. Needs `DATABASE_URL` (private network, same project as the bot)
- **Game Hub channels let the bot in.** The read-only hub channels blocked the bot as well as everyone else, which gave "Missing Permissions" on new games. New channels now allow the bot by name, older ones are repaired the next time an update is posted, and the warning says what to do if the hub server still refuses
- **Slower networks are tolerated.** The PostgreSQL connection and the connection check now wait up to 30 seconds instead of 10
- **Safe if PostgreSQL goes away.** Once switched, if the database cannot be reached at startup the bot retries for a minute and a half, then stops and tells you why, instead of quietly going back to an out-of-date file. A dropped connection mid-run is retried once
- **Backups cover PostgreSQL.** When the data lives in PostgreSQL the weekly backup includes a full export of the database and the current settings
- **Every database call is now asynchronous** (about 100 functions across 26 files), so a slow database can never freeze the bot. Things that must not overlap, such as the next moderation case number in a server and a member joining and leaving a call, now run one at a time. Numbered database migrations replace the old "try to add the column" step; tables are created the same way for both databases
- **Tested on a real PostgreSQL engine**, not only SQLite: every test runs on both, and all 130 SQL statements in the bot were checked against PostgreSQL. This found and fixed four places where PostgreSQL is stricter (an ambiguous column in the message counter, `NaN` durations, a two-argument `MIN`/`MAX` in the Wrapped overlap query, and a `HAVING` that used a column alias)
- **Database size** on the health and bot info screens now shows the PostgreSQL size when it is in use
- **Alert rules and quiet hours.** `/owner` > Alerts > **Alert rules** lets you choose, for each kind of alert (errors, warnings, voice calls lost, your own changes, server setup changes, restarts and memory, the verification feed), whether it is sent straight away, held for the digest only, or off, and where it goes: the webhook or channel, your DMs, or both. Your own changes through `/owner` now default to digest only, so they no longer ping your private webhook; changes other people make with `/setup` still arrive. **Quiet hours** stop pings and hold everything except errors and restarts (you can hold those too) between the hours you pick. A rule only changes what is sent, never what is logged. A Discloud `ERROR_ALERT_LEVELS` variable still limits which levels can be sent, and the screen says so
- **Streamer posts keep updating.** Each refresh now renews the "Updated … ago" line, shows the current stream picture and the current viewer count. The picture is no longer remembered by its address (Twitch and Kick reuse the same address while the image changes), and Discord is given a fresh address each minute. One server with a broken post, or a slow platform, can no longer hold up the others, and a check that is still running is never started twice
- **Log categories.** Every log line is filed by the file that wrote it, with a few message rules where one file covers several jobs. Verification kicks are no longer under STREAM, a failed Discloud restart call is no longer under VOICE, and there are new MOD, MEMBER, STATS and OWNER categories, and `Loaded command: /purge` is filed under LOAD, not MOD
- **Digest times.** The console digest runs on the clock (for example on the hour) instead of counting from the last restart. If a Discloud variable (`LOG_DIGEST_MINUTES`, `LOG_DIGEST_TO`, `MEMORY_RESTART_PERCENT`, `ERROR_ALERT_LEVELS`) is set, `/owner` > Alerts now says so and explains why a change on the screen would not stick, instead of silently saving it
- **Database connection test.** If the `DATABASE_URL` variable is set, the bot checks on startup whether it can reach the PostgreSQL database and logs the result as one `DATA` line: connected (with the version and how long it took), or a plain-English reason it could not (the private network is off, the wrong password, the database name does not exist). It only reads the database version and never stores anything, and the address and password are never written to the log. The move itself is the Database screen above
- **Post now (Wrapped).** The button now tells Discord it is working before the picture is drawn, so it no longer fails with "could not be answered in time"
- **Cleaner audit lines.** Setup changes with nothing extra to say no longer print `details=undefined`

## 5.10.0

- **Cards where they help, embeds everywhere else.** The live panel, My card and member cards, Wrapped, busy times, the weekly recap, the leaderboard, and streamer, game update and free game posts stay as picture cards (links stay clickable buttons, and the people and channels in them are repeated above the card as real mentions). Everything else is now a classic Discord embed: verification, reaction roles, help, setup and `/owner` screens, confirmations, polls, announcements, log entries and error replies. A card that cannot be drawn, or is too long to read as a picture, is still sent as the embed. Embeds send faster, and their text can be copied and read by a screen reader. Each server can switch the picture cards to embeds with `/setup` > Display > **Card style**; the panel embed shows the same figures as the card, and the card image has a spoken description. The older per-area choices on that page still work
- **Verification wording.** The prompt, code screen, "Why verify?" and the replies are shorter and plainer, with no emoji or exclamation marks. Buttons are now **Verify** and **New image**
- **Fewer false alarms.** A brief Discord voice-server drop (errors like 522 or 503) is now a warning, not an error, and the hourly check rejoins as before. If Discord rate-limits the alert webhook (429), the bot waits the time Discord asks for and tries once more instead of losing the alert
- **Game Updates Hub.** Set `GAME_UPDATES_HUB_GUILD_ID` to your own server's ID (the bot needs Manage Channels there) and every game update is also copied there, one channel per game under a "Game Updates" category, posted once however many servers follow the game. If the server has Community on, the channels are Announcement channels, so anyone can follow them with Discord's Follow button. Other servers keep their own updates channel and are not affected. `/owner` > Owner tools shows whether it is connected
- **Alert timing.** `/owner` > Alerts > Digest and memory > Timing sets how long a repeat of the same alert is held back (1 minute to 1 hour), how often errors can ping you (5 minutes to 4 hours) and the most alerts per minute. The console digest shows the latest 14 lines instead of 6
- **Cleaner alerts.** Webhook, DM and channel alerts now share one layout: a label on top (Error, Warning, Change, Notice, Memory, Console digest), the plain-English cause, then short fields (server, user, code, where). Repeats and skipped alerts are worded clearly. The console digest reads the new log lines, shows 12-hour times, and has one row of memory, CPU, uptime and calls
- **More on My card and Wrapped.** My card shows your longest streak ever with its dates (not only the current one), your busiest day and your time streaming. My Server Time Wrapped and Server Wrapped show the streak with its dates, time streaming, and who streamed the most. Streaks no longer use imported totals, which have no dates
- **Owner tools** (`/owner` > Owner tools): Stat check (how one member's voice days, streaks and streams add up), Health (how long the bot goes without being able to answer, memory, database size), Game Updates Hub status, Switch commands off (a command you switch off answers politely for everyone but you and bot admins; `/owner`, `/setup` and `/help` can never be switched off) and Save data now
- **Announcement formatting.** After writing an announcement, Format text lets you pick the title style (bold, large, medium or small heading, capitals, small grey), bullets or numbers, words to make bold, the colour and whether the footer shows. The preview updates as you choose
- **Bot status.** 22 templates, seven ready-made sets (Minimal, Community, Voice focused, Stats showcase, Gaming, Professional, Day and time) and a shuffle option. New placeholders: `{today}`, `{calls}`, `{streaming}`, `{commands}`, `{day}`, `{time}`
- **Server options** in `/setup` > Display: an accent colour for the bot's posts and replies, and a 12 or 24 hour clock. Times read like `9:00 PM` by default
- **One tap channel.** Streamer alerts, game updates, free games and the scheduled leaderboard post offer "Use #announcements" when the server has an announcement channel
- **Names on cards.** Small capitals, stacked "zalgo" accents, odd brackets and symbols the font cannot draw are cleaned from names, so they no longer show as empty boxes

## 5.9.1

- **Console lines.** Every line is now `LEVEL | TAG | sentence | details` and starts with one of Discloud's own levels (trace, debug, info, warn, error, fatal) in its colours, so Discloud's filters and search work on all of them. Each tag has its own colour, so lines are easy to tell apart at a glance. HEART, VOICE and AUDIT are tags on info lines, a lost call is a warning, and an uncaught exception is fatal
- **Heartbeat.** One line an hour (`Connected | all 8 healthy | up …`) instead of a line per server. Server details only appear on a problem, and reconnects only when an error caused one
- **Slow replies.** The bot now tells Discord it is working sooner (after 0.7 seconds, and a watchdog at 2.3 seconds for commands that are slow to start), so a slow moment no longer becomes "Unknown interaction". A reply that still arrives too late is logged as a warning, not an error. Database saves are less frequent, because each one briefly holds the bot up
- **Streaks in Wrapped** now count every day a call ran into, so a session across midnight no longer breaks a streak (My card already did this)
- **Time zones.** `/setup` > Display has a time zone choice for the server (UK time unless the bot's `TZ` says otherwise). Busy times, Wrapped's busiest hour and the charts use it instead of UTC
- **Wrapped cards** are sent as separate messages, because Discord was putting the stats card and the chart side by side and cropping both

## 5.9.0

- **Role menus.** `/setup` > Role menus: write a title, choose up to 15 roles, a channel and whether members pick one or any, and the bot posts a message with a drop-down. Picking gives the roles and removes the ones no longer chosen. Menus can be posted again or removed from the same page
- **Join to create.** `/setup` > Join to create: pick a hub voice channel (or let the bot make one). Whoever joins it gets a voice room named after them, with control of it, and is moved in. The room is deleted when it empties, including after a restart. Room name and user limit are chosen in setup
- **`/poll`.** Discord's own polls: a question, two to six choices, how long it stays open and whether people can pick more than one. Votes are counted live by Discord
- **Leaderboard: ignore time alone.** A new switch in `/setup` > Voice leaderboard. When on, time spent in a call with nobody else does not count
- **Verification has its own log.** It used to share the member join/leave log. Servers that had one keep getting verification results in the same channel until they choose another under Logs > Verification. Raid alerts no longer fall back to the join/leave log (they use their own channel or the Moderation log)
- **Duplicate game updates fixed.** Steam's feed and its news API number the same post differently, and which one answered could change between checks, so one post could be announced twice. Every number and the title are now remembered
- **Deleted by:** Discord writes its audit entry a moment after announcing a delete, so the lookup now checks again after about two seconds
- **Owner tools:** a **Server tools** page for each server (what it has set up, stored data, log channels), a look override, features you can lock off for one server only (streamer alerts, game alerts, AutoMod, raid protection, Check Point), **Export data** and **Erase data** for one server, a **Usage** page (the last 30 days, top commands) and a **Recent errors** list
- **Memory:** cards are drawn at a smaller internal size, the image and card caches are smaller, and Discord.js forgets cached messages after 15 minutes. Most of the bot's memory is the libraries it loads (about 150 MB before it does anything), so expect a lower baseline rather than a dramatic drop

## 5.8.1

- **Voice panel redesign.** The title is your server's name, with a green **Bot online** label above it and **Bot is in** and the channel on the right. Under it: who is in the call, with their picture and how long each has been there, then six figures along the bottom: server voice today, most at once today, calls today, bot in call for, bot memory and bot uptime. When the bot is not in a call it shows the week's top three instead
- **Fewer buttons.** Only **Join**, **Move**, **Leave**, **Leaderboard** and **My card** are buttons. Busy times, Weekly recap, Server Wrapped, My Server Time Wrapped and User lookup are in the **More** menu
- **Deleted pictures** now show as their own message holding only the picture, after the log entry, instead of inside it. The channel is shown once, not twice
- **Owner commands are never logged.** `/owner` and its buttons no longer appear in any server's command log
- **Clickable names in logs.** A card is a picture, so the people, roles and channels in a log entry are also shown as real mentions in a small line above it (without pinging anyone)
- **Who deleted a message** is now found even when Discord merges several deletes by the same moderator into one entry. (When people delete their own messages Discord does not say who did it, so no "Deleted by" is shown)
- **Cards:** labels that were too long for their column ("Top voice chan…") are now set slightly smaller or shortened so nothing is cut off

## 5.8.0

- **Logs are readable.** Audit entries no longer show raw IDs or permission numbers: channels and roles are mentions, levels and durations are words, and permission changes list what was allowed or denied
- **One home for every log.** The Moderation page no longer has its own channel picker; it links to Logs. Server changes only go to the Server log (servers that relied on the old fallback are carried over once), and the Logs page shows where AutoMod, Raid protection and Security Check Point write
- **Lighter and faster.** Server settings are cached in memory and saved safely, Discord.js keeps fewer messages and no presences in memory, database saves are batched every 5 seconds and the card caches are smaller
- **New voice panel.** The title is now the channel the bot is in, under a small "Bot is in" label, with time in the call, people in the call, status, memory, bot uptime and reconnects. **Join** lets you choose the channel (a button for yours, or a menu of every voice channel with how many people are in it). **Move** (blurple) picks a channel and asks to confirm. **Leave** asks to confirm
- **My card:** a cleaner member card with voice time, sessions, streak, favourite voice channel and when you joined
- **Busy times:** people in voice now, how many usually are at this time ("5 to 7 people"), the peak today and the peak of the week, with a chart
- **Weekly recap:** the last 7 days in voice: time, people, longest call, busiest day, top three and your own week
- **My Server Time Wrapped:** your year in the server: messages, reactions, voice time, favourite text and voice channel, longest streak, busiest day, most active hour, days active, first message, who you spent the most time with, a persona and a month-by-month chart. Open it any time from the panel's More menu. **Server Wrapped** is the whole server's version
- **`/setup` > Wrapped:** switch message and reaction counting on or off (numbers only, never text, from the moment it is switched on), choose the channel and the December day for the automatic Server Wrapped post (or use the server's own announcement channel in one tap), post it now, or erase the counts
- Counts are removed with `/privacy`, and when the bot leaves a server. The privacy policy now lists them
- Live stream posts now carry the same "Updated … ago" line as the panel
- Wide cards can now hold more: up to four columns of facts, and charts sit on their own card so they stay readable

## 5.7.2

- **Cards read bigger.** Discord shrinks any picture taller than about 400 pixels, which is why long cards were small. Tall messages (leaderboard, streamers, setup home, long notes) are now drawn wide with the text in two columns, so they stay readable and no longer fall back to a classic embed
- **Fixed:** names and channels were drawn as two or three separate boxes, and some channel names showed black blocks (invisible filler characters). Each name is now one box and the blanks are removed
- **Streamers** list is more compact: the alert channel and ping role are written once when every streamer shares them
- **Panel refresh:** the control panel now carries a live "Updated … ago" line, and `/setup` > Voice panel has a refresh choice: edit in place every minute, or delete and post again every 5, 15 or 60 minutes so its sent time stays fresh
- **Deleted pictures** are now kept in the log entry: the picture is copied when the message is deleted, so it shows in the log even after Discord removes it
- `/botinfo` shows memory use instead of latency
- Faster and steadier replies: repeated cards are reused, and a command that already waited too long for the bot gets the plain embed instead of timing out

## 5.7.1

- **Fixed:** the control panels in every server failed to update ("Could not update panel") because the new card layer took the wrong argument when the bot edits an existing message
- **Fixed:** commands and buttons could time out ("didn't respond in time") while the first card was being drawn. Fonts and emoji are now loaded at start-up, and if a card is slow the bot now acknowledges first and fills it in a moment later
- **New `/setup` > Display page:** each server chooses how the bot's messages look, for everything or per area (Setup screens, Logs, Commands and buttons, Posts and alerts). **Smart** (default) draws a card, but sends a classic embed when the message is too long to read as a picture. **Always cards** and **Classic embeds** are there too. The bot owner can still switch cards off for everyone, or force a look in one server
- **Bigger, clearer cards:** a narrower card with larger text, so it is readable without opening the picture
- Game update posts no longer show the same address twice ("Read full notes" and "Open")
- Channel and role names with emoji, fancy lettering or decorative symbols now show properly in cards

## 5.7.0

- **One look everywhere.** Every message the bot sends, in every command, every `/setup` page, the owner hub, logs, alerts and posts, is now drawn as a dark card in the same style as the Wrapped card, with no plain grey boxes left. Links inside a card appear as buttons underneath, and the picture carries hidden alt text for screen readers. The owner can switch this off with **Card panels** in `/owner` > Maintenance and features (the old plain embeds come back instantly)
- **Message logs can ignore roles, people and bots** as well as channels, from the new **Ignore lists** page. Anything from an ignored person or role is left out of the deleted and edited logs and its text is not even kept
- **Voice log switches**: choose which of joins, leaves, moves, server mutes and deafens, streams, and "bot dragged out" are logged
- **Route server changes by kind**: send roles to one channel, invites to another, and so on, from **Route by kind** on the Server changes page. Anything without its own channel still goes to the main Server log
- **Console digest destination**: `/owner` > Alerts > Digest and memory now lets you send the digest to your webhook or alerts channel, to your DMs, or both. Digest summary counts are easier to read
- Console lines show each detail with a dimmer name and a lighter value, and very long values are clipped. The `|||` info style is unchanged

## 5.6.0

- **Logs overhaul** (`/setup` > Logs): every log now has its own page with a channel, a **test entry** button and, where it makes sense, switches for each kind of event
- **New Server changes log**: channels (including permission changes), roles, member roles, nicknames, emoji and stickers, invites, threads, webhooks and bots, server settings, Discord's AutoMod rules and blocked messages, and scheduled events, all with **who did it**. Servers that never choose a Server log keep getting these in their Moderation log, so nothing changes until staff pick a channel
- Message logs can **ignore channels**, and deleted messages, edited messages and bulk deletes can each be switched off
- **Owner controls**: new global switches in `/owner` > Maintenance and features for Raid protection, AutoMod and the Security Check Point, so any of them can be turned off in every server at once

## 5.5.5

- **Steam game updates are back to the clean layout** from the formatted Steam feed (headings, bullets, picture), which is the version that looked right
- **No more repeat posts.** The feed and Steam's news API number the same post differently, so switching between them made every game look like it had a new update. Posts now always keep the number your alerts already remember. As a second safety net, a post more than 7 days old is never announced as new
- **Game colour**: each update post now takes the main colour of the game's artwork instead of orange (orange is still used if no colour can be found)
- If the feed ever fails, the bot says so in the console and falls back to the full post from Steam's news API, with its images and links tidied up

## 5.5.4

- **Steam game updates fixed at the root.** The bot was asking Steam for a shortened summary of each post, and Steam sends that as one run of text with no line breaks, headings or bullets. It now asks for the full post, so Counter-Strike 2, Tarkov and every other Steam game show Maps, Misc and each change as proper headings and bullets, like the Minecraft and VALORANT posts
- The "Read full notes" button now opens the post on store.steampowered.com instead of an unfamiliar akamaihd.net address that made Discord show a "Leaving Discord" warning
- Headings written as `[ MISC ]` in the middle of a post are recognised, and the `[/*]` list-item closer is handled

## 5.5.3

- **Raid protection** (`/setup` > Raid protection): detects a flood of joins (you choose how many people and how many seconds) and either alerts staff or starts **raid mode**. In raid mode new members you choose (everyone, new accounts, accounts with no profile picture) are kicked, timed out or banned, and invites are paused. Raid mode ends after the time you pick, or when staff end it. Staff can alert a role, choose the alert channel, and decide whether people who just arrived are dealt with too
- **Account age gate**: refuse accounts under a number of days, any time, with the action you choose
- **`/raidmode on | off | status`** to switch raid mode yourself
- **AutoMod** (`/setup` > AutoMod): eight filters you switch on one by one: invite links, scam links (fake Discord and Steam sites, "free nitro" lures, your own blocked sites), all links (with an allow list), message spam, mass mentions, capitals, emoji and your own blocked words. Each has its own response (delete, delete and warn, delete and time out) and its own limits
- Strikes: every removed message is a strike, and enough strikes in a short time earn a timeout. Staff, roles and channels you pick are ignored. Every removal is logged with what was said
- **Discord's built-in AutoMod**: one button each adds Discord's own rules (bad language, mention spam, spam, scam lures), which block a message before anyone sees it
- Everything automatic is a numbered case, so `/history` shows it
- The old "possible raid" alert in Verification steps aside when Raid protection is on, so you get one alert, not two

## 5.5.2

- **Welcome & leave overhaul**: each post can now be an image card, a rich embed, a card inside an embed, or plain text. Five built-in card styles (Classic, Midnight, Aurora, Sunset, Graphite), a circle or rounded avatar, and your own wording with placeholders: `{user}` `{username}` `{mention}` `{server}` `{count}` `{ordinal}` `{accountage}` `{joined}` `{rules}`. Leave posts say how long the person was in the server. **Preview** shows exactly what will be posted
- **Extras**: a private welcome message to new members, roles given to every new member (skipped when verification is on, because verification decides roles), and a separate "welcome back" text for people who left and returned
- Staff cannot upload their own card backgrounds, only the built-in styles
- Existing welcome and leave settings carry over unchanged
- **Steam game updates**: posts are now built from Steam's formatted news feed, so patch notes keep their headings and bullet points instead of one flattened paragraph. Falls back to the old source if the feed is unavailable

## 5.5.1

- **Moderation commands**: `/warn`, `/timeout`, `/untimeout`, `/kick`, `/softban`, `/ban` and `/unban`. Each needs the matching Discord permission and respects role order, so nobody can act on someone above them. Replies are private to the moderator and the action is posted to the mod log
- **Cases**: every action is a numbered case (Case #1, #2, ...). `/case` shows one or changes its reason, `/history` shows everything for a member. Bans, kicks and timeouts done by hand in Discord, and Security Check Point catches, are recorded as cases too
- Members are sent a short message with the reason when something is done to them. Staff can turn that off in `/setup` > Moderation
- `/lock` and `/unlock` (put back exactly as it was) and `/slowmode`
- New `/setup` > Moderation page: choose the mod log channel, message to member on or off, and see which permissions are missing for which command
- `/unban` suggests the people who are banned as you type

## 5.5.0

- **Security Check Point**: a trap channel that catches spam bots and hacked accounts. Set it up in `/setup` > Security Check Point. Press **Create the channel for me** and it is on. Staff choose what happens to anyone who posts there (softban is the default, or kick, ban, timeout), where it is logged, and which roles are never actioned. **Test it** checks permissions and sends a sample log entry
- New permissions: Ban Members, Timeout Members and Manage Channels. Existing servers keep working, and `/setup` tells staff if a permission is missing for the action they chose
- Streamer alerts recover on their own: if a live post was deleted or lost during a restart, the bot posts it again and keeps it updated, and it now logs when an update fails instead of failing silently
- Fortnite and Blizzard game updates removed. Existing alerts for them are deleted automatically
- After adding a game update alert, its page opens straight away with the **Send latest post as a test** button
- Help text corrected (free games include GOG)

## 5.4.2

- `/botinfo` is now a short public post for everyone: status, latency, uptime, version and whether the bot is in voice there. The bot owner also gets the full system details, privately. Fixes the "Unable to show bot info" error
- `/leaderboard`, `/streamers` and `/botinfo` are posted in the channel. `/leaderboard` has a period option (all time, 7 or 30 days)
- Voice and live stats are kept until the bot leaves a server. A server can opt in to a yearly reset on 1 January in `/setup` > Voice leaderboard
- Steam free games now come straight from the Steam store, in the same layout as PatchBot: price, release date, reviews and platforms. Games that need another account are no longer posted
- Game updates: **Send latest post as a test** in `/setup` > Game updates > Manage alerts, and the add confirmation points to it

## 5.4.1

- Durations read naturally everywhere: `1 day 1 hour 10 minutes` instead of `34h 10m`
- Voice panel redesigned: status, channel, members in voice, connected time, uptime and memory, with the top three this week at the bottom
- Voice leaderboard and `/streamers` lists spaced out so they are easier to read
- Free games: Epic, Steam and GOG each have their own on/off button in `/setup` > Free games. `/free-games` shows all three
- Deleted POW-Bot log messages are now logged like any other deleted message

## 5.4.0

- Game update posts redesigned: game name, linked title, large section headings, sub-headings and bullet lists, a small game icon, and the Read full notes and Open store page buttons
- Optional weekly or monthly voice leaderboard post, set up in `/setup` > Voice leaderboard > Scheduled post
- `/privacy`: see what the bot has stored about you and delete it
- Stored data now ages out: join and leave history after 90 days, voice and live sessions after 1 year (voice time is kept as a total). Everything for a server is deleted when the bot is removed from it
- Permission check now flags a bot role that sits low in the role list and channels the bot cannot see or join
- Weekly backup of the whole application (without `.env`) to the owner's DMs, plus a Back up now button in `/owner`
- Timestamps removed from posts that already show their send time
- Subtle emoji added back to menus, log titles and status lines
- `npm run check` loads every file before you push. `deploy-commands.js` removed: commands register themselves on start

## 5.1 to 5.3

Added or improved

- Streamer, game update and free game alerts are set up in `/setup` with everything else
- Voice leaderboard on the panel and as `/leaderboard`, with role rewards for voice time (preset ladders or your own hours, roles created for you)
- Game update alerts for Steam, Minecraft (Java and Bedrock), Riot, Fortnite, Blizzard and any RSS or Atom feed
- Welcome and leave messages can be edited: card on or off, title, subtitle, colour and message text
- Deleted and edited message logs keep the text for 7 days so they always work, with an optional log for messages deleted from other bots
- `/changelog` shows what has changed in the bot
- Bot status shows server count, member count and hours spent in voice
- Owner announcements: changelog, update, maintenance, incident and event styles, sent to servers and channels chosen each time

Fixed

- Verify button errors when someone clicked twice
- Staff could still press Approve or Kick on a member who had already verified
- One broken command file could stop the whole bot from starting
- The setup permission check missed Read Message History

Removed

- The Bot Info panel button, the subcommands of `/streamers`, `/game-updates` and `/free-games`, and voice channel names in the bot status
