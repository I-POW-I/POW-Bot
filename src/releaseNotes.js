/**
 * Release notes: the post for every release, ready to send from /owner > Announcements > Release notes.
 *
 * Each release has short lines written for members (Added, Improved, Fixed, Removed). The full entry in CHANGELOG.md is
 * one tap away. The lines are turned into whichever announcement style the owner picks (src/announcements.js), and a
 * release is marked as posted once it reached at least one server.
 *
 * Every update adds its entry at the TOP of RELEASES, with the same version as package.json. `npm run check` fails when it is missing.
 * `covers` lists the CHANGELOG versions a post is about, so one post can sum up several small releases.
 * Several posts that were never sent can also be joined into one from the Release notes screen (see `merged`).
 */

const fs = require('fs');
const path = require('path');
const globalConfig = require('./globalConfig');

/** Newest first. One entry per post. Lines are plain text, one thing each, without a bullet. */
const RELEASES = [
  {
    id: '5.39.0', label: '5.39', covers: ['5.39.0'], title: 'POW-Bot 5.39 update',
    added: [],
    improved: [
      'In /setup > Logs, the Ignore lists page now goes Back to the page you opened it from: a log, Who it records or More options',
      'In /setup > Logs, the full log check is opened from the Logs page only, so its Back button always returns there',
    ],
    fixed: [],
    removed: [
      'The Message filters, Raid protection and Security Check Point buttons under Logs > More options, and the Auto roles button under Welcome extras. Each has its own place in the /setup menu, and a Back button there could not return to the page you had come from',
    ],
  },
  {
    id: '5.38.3', label: '5.38.3', covers: ['5.38.3'], title: 'POW-Bot 5.38.3 update',
    added: [],
    improved: [],
    fixed: [
      'Accepting or denying an application now answers Discord first, so a slow role change can no longer show "This interaction failed" on a decision that went through',
    ],
    removed: [],
  },
  {
    id: '5.38.2', label: '5.38.2', covers: ['5.38.2'], title: 'POW-Bot 5.38.2 update',
    added: [],
    improved: [
      'Slash commands no longer wait for the Commands log message to be sent before they start, so they answer a little sooner in servers that use that log',
    ],
    fixed: [],
    removed: [],
  },
  {
    id: '5.38.1', label: '5.38.1', covers: ['5.38.1'], title: 'POW-Bot 5.38.1 update',
    added: [],
    improved: [],
    fixed: [
      'Making channels from /setup is now one entry in Bot settings changes, not two',
    ],
    removed: [],
  },
  {
    id: '5.38.0', label: '5.38', covers: ['5.38.0'], title: 'POW-Bot 5.38 update',
    added: [],
    improved: [],
    fixed: [
      'Buttons pressed in the Commands log now starts switched off, like menus and forms, because it records every button press. Tick it in /setup > Logs if you want it',
      'Stat channel renames and temporary voice rooms no longer show in the Server changes log when "This bot" is on. They only follow their own switches in Bot activity',
    ],
    removed: [],
  },
  {
    id: '5.37.0', label: '5.37', covers: ['5.37.0'], title: 'POW-Bot 5.37 update',
    added: [
      'Two new logs in /setup > Logs: Bot settings changes (who changed a setting or feature switch) and Bot activity (what people did with the bot, and what it did by itself)',
      'Every kind has its own on and off switch and its own channel if you want one. Posts and wording changes show the text itself',
      'The Commands log now records every button, plus dropdown menus and pop-up forms (never what was typed). Menus and forms start switched off',
      'The busy automatic kinds start switched off: stat channel names, temporary rooms, the status panel, live alerts, feed and scheduled posts',
    ],
    improved: [
      'Stat channel names and temporary voice rooms are now separate switches instead of one',
    ],
    fixed: [],
    removed: [],
  },
  {
    id: '5.36.0', label: '5.36', covers: ['5.36.0'], title: 'POW-Bot 5.36 update',
    added: [
      'Message builder: send a saved message to members by DM. Pick everyone, members with certain roles, or hand-picked members',
      'Every DM says which server sent it and has a Stop button. Members can allow a server again in /privacy',
      'Who can do what has a new option, "Message builder: send by DM", for bot manager roles (Administrators only until it is given out)',
    ],
    improved: [],
    fixed: [],
    removed: [],
  },
  {
    id: '5.35.0', label: '5.35', covers: ['5.35.0'], title: 'POW-Bot 5.35 update',
    added: [
      'Other calls: the extra panels are split into as many panels as needed, up to 10, so each one stays easy to read as a picture',
      'Other calls: up to 15 people can be listed in each call',
    ],
    improved: [
      'Other calls: "As many calls as fit on each panel" is now the default, and a limit per panel is optional',
    ],
    fixed: [],
    removed: [],
  },
  {
    id: '5.34.0', label: '5.34', covers: ['5.34.1', '5.34.0'], title: 'POW-Bot 5.34 update',
    added: [
      'Voice panel: while the other-calls panels are showing, every call is listed in them, including the one the bot is in',
    ],
    improved: [
      'Voice panel: while they show, the main panel keeps just its header, the channel and its numbers, so the people are listed in one place',
      'Other calls: choosing roles now lists a call when any one of those roles can see it',
    ],
    fixed: [
      'Voice panel: a panel that grew too tall to stay a picture no longer keeps its old picture above the new text',
    ],
    removed: [],
  },
  {
    id: '5.33.0', label: '5.33', covers: ['5.33.1', '5.33.0'], title: 'POW-Bot 5.33 update',
    added: [
      'Voice panel: extra panels under the main one that show the other calls, only while people are in them',
      'Other calls: show the people in each call or just the counts, and pick which calls may be listed, including ones hidden from members',
      'Other calls: choose the order, how many panels, calls and people to show, the times and the heading, with a preview',
    ],
    improved: [
      'The whole bot was checked and tidied, and code nothing used any more was removed',
    ],
    fixed: [],
    removed: [],
  },
  {
    id: '5.32.0', label: '5.32', covers: ['5.32.5', '5.32.4', '5.32.3', '5.32.2', '5.32.1', '5.32.0'], title: 'POW-Bot 5.32 update',
    added: [
      'Verification: members can type the code in a form, in a direct message or in the channel',
      'Invite tracking: coming back through any link counts once',
      'Invite tracking: an alert when one inviter brings in many members quickly',
      'Release notes: a ready-made post for every update, in /owner',
    ],
    improved: [
      'Verification: a button that refreshes the posted message in place',
      'A slow /setup or /owner button now waits instead of failing',
      'Rank cards and generated images no longer hold up other commands',
    ],
    fixed: [
      'Role colours no longer show a warning in the log',
    ],
    removed: [],
  },
  {
    id: '5.26-5.31', label: '5.26 to 5.31', covers: ['5.31.2', '5.31.1', '5.31.0', '5.30.0', '5.29.0', '5.28.0', '5.27.0', '5.26.1', '5.26.0'], title: 'POW-Bot 5.26 to 5.31 update',
    added: [
      'Levels: xp from chat and voice, /rank and level roles',
      '/remind and /afk',
      'Starboard, a counting game and sticky messages',
      'Edit Discord\'s own Onboarding from /setup',
      'Templates: a plan before anything changes, share codes and a library',
      'A Make it for me button next to every channel picker',
      'Free games from Epic, Steam and GOG in one channel',
      'Welcome and leave images can use a member\'s profile banner',
      'Your own kinds of ticket, each with its own category and name',
      'A Discord settings check page in /setup',
      'Setup pages say which channel a feature logs to',
    ],
    improved: [
      'Moderation is part of Logs now',
      'Voice panel: choose the buttons and the look',
      'Who can do what: one list with Allow, Block and Reset',
      '/setup starts with Start here, and every feature has one name',
      'Every switch says Turn on or Turn off',
      'The Verified role can be accepted with a confirm',
      'Verification: method, account age and auto-remove are three dropdowns',
    ],
    fixed: [
      'Free Steam giveaways that were missed are found',
      'The voice panel stops retrying after its channel is gone',
      'Leaving voice while streaming now saves the stream time',
      'Welcome images find the profile banner of members who have one',
      'Verify: pressing the button twice no longer leaves an old code on screen',
      'The same goes for other buttons that answer privately',
    ],
    removed: [
      'The separate Moderation page (it is in Logs now)',
      'The old Get started message (use Discord Onboarding)',
    ],
  },
  {
    id: '5.20-5.25', label: '5.20 to 5.25', covers: ['5.25.0', '5.24.0', '5.23.0', '5.22.1', '5.22.0', '5.21.1', '5.21.0', '5.20.1', '5.20.0'], title: 'POW-Bot 5.20 to 5.25 update',
    added: [
      'Tickets: /ticket and a panel to open private tickets',
      'Tickets: claim, assign, priority, private notes and saved replies',
      'Tickets: Escalate, and transcripts as HTML, text or CSV',
      'Applications: /apply, a panel, a review channel and /application',
      'Invite tracking: /invites shows who invited whom',
      'Message builder: role, link and reply buttons',
      'Switchboard: every feature and whether it is on',
      'Bot manager roles: choose who can use which command and setup page',
      'Forms: dropdown questions, answer checks and questions that depend on an answer',
      'Help before a ticket opens',
      'My card shows the hours you are usually in voice',
    ],
    improved: [
      'Ticket and application stats show response and decision times',
      'Applications: saved reasons, reminders and roles on a decision',
      'A log channel for each ticket event, and channels for each category or position',
      'Closed tickets can be deleted after 1 to 90 days',
      'Every /setup and /owner page looks the same and has a Help button',
      'Auto roles can be paused',
      'The Feeds page says why nothing is posting',
    ],
    fixed: [
      'My card and User lookup no longer time out on a slow moment',
    ],
    removed: [],
  },
  {
    id: '5.16-5.19', label: '5.16 to 5.19', covers: ['5.19.3', '5.19.2', '5.19.1', '5.19.0', '5.18.0', '5.17.0', '5.16.0'], title: 'POW-Bot 5.16 to 5.19 update',
    added: [
      'Feeds: follow a subreddit, an RSS feed or a YouTube channel',
      'Server templates: save a server and add it to another',
      'Join to create: the room owner runs it from a card',
      'Protection levels: Off, Light, Standard or Strict',
      'Role menus: dropdown, buttons or reactions, with four modes',
      'Auto roles: give new members a role right away or after Discord\'s rules screening',
      '/voice: make the bot join, move or leave a voice channel',
      '/stats: your card, lookup, busy times and Wrapped in one panel',
      'A call card in a call\'s text chat',
      'Fix guides for the usual setup problems',
    ],
    improved: [
      'Command rules: a cooldown for commands members use',
      'Giveaways: bonus entries for server boosters',
      'Scam filter: fewer false alarms and an allow list for each server',
      'Role menus can be changed after they are posted',
      '/setup is four menus instead of one long list',
      'Verification is optional, and Approve and Kick buttons are a choice',
      'A new Security Check Point warning that shows how many it has caught',
    ],
    fixed: [
      'Too many wrong Verify codes now tells the member to try again later',
      'A call card left behind after a restart is removed',
    ],
    removed: [
      'The raid alert inside Verification (Raid protection does it)',
    ],
  },
];

/** The styles a release can be posted in, and what each one is called on the screen. */
const POST_STYLES = {
  sections: ['Boxes', 'An embed with Added, Improved, Fixed and Removed boxes'],
  changelog: ['List', 'A title and a coloured list (green added, red removed)'],
  update: ['Text', 'An embed with the lines as plain sections'],
  plain: ['Plain', 'Just text, no embed'],
};
const DEFAULT_STYLE = 'sections';

const MERGE = 'merge:';

/** Several releases as one post: the oldest first, the same line only once, a title that names the range. */
function merged(ids) {
  const picked = RELEASES.filter(r => ids.includes(r.id)).reverse();
  if (picked.length < 2 || picked.length !== new Set(ids).size) return null;
  const once = (key) => [...new Set(picked.flatMap(r => r[key]))];
  const from = picked[0].label.split(' to ')[0], to = picked[picked.length - 1].label.split(' to ').pop();
  return {
    id: `${MERGE}${picked.map(r => r.id).join('+')}`, label: `${from} to ${to}`, title: `POW-Bot ${from} to ${to} update`,
    covers: [...picked].reverse().flatMap(r => r.covers), parts: picked.map(r => r.id),
    added: once('added'), improved: once('improved'), fixed: once('fixed'), removed: once('removed'),
  };
}

const all = () => RELEASES;
const get = (id) => (String(id).startsWith(MERGE) ? merged(String(id).slice(MERGE.length).split('+')) : RELEASES.find(r => r.id === id) || null);
const lineText = (list) => list.join('\n');

/** The lines as one text with a heading for each part: used by the Text and Plain styles. */
function asText(r) {
  const part = (name, list) => (list.length ? `**${name}**\n${list.map(l => `• ${l}`).join('\n')}` : null);
  return [part('Added', r.added), part('Improved', r.improved), part('Fixed', r.fixed), part('Removed', r.removed)].filter(Boolean).join('\n\n');
}

/** The form values of an announcement style, filled from a release. */
function valuesFor(r, style) {
  if (style === 'changelog') return { title: r.title, added: lineText([...r.added, ...r.improved]), fixed: lineText(r.fixed), removed: lineText(r.removed), note: 'Full list in /changelog.' };
  if (style === 'update' || style === 'plain') return { title: r.title, body: asText(r) };
  return { title: r.title, added: lineText(r.added), improved: lineText(r.improved), fixed: lineText(r.fixed), removed: lineText(r.removed) };
}

/** The full CHANGELOG.md text for a release (all the versions it covers, newest first), or null when the file or the entry is missing. */
function fullEntry(r, file = path.join(__dirname, '..', 'CHANGELOG.md')) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const parts = text.split(/^## /m).slice(1);
  const found = r.covers.map(v => parts.find(p => p.split('\n')[0].trim() === v)).filter(Boolean).map(p => `## ${p.trim()}`);
  return found.length ? found.join('\n\n') : null;
}

const postedOne = (id) => Number(globalConfig.get().announce.releasesPosted[id]) || 0;
/** When a release was posted (0 = not yet). A merged post counts as posted when every release in it was. */
const postedAt = (id) => {
  const r = String(id).startsWith(MERGE) ? get(id) : null;
  return r ? (r.parts.every(postedOne) ? Math.min(...r.parts.map(postedOne)) : 0) : postedOne(id);
};
const markPosted = (id) => globalConfig.update(s => { for (const one of (String(id).startsWith(MERGE) ? get(id)?.parts : null) || [id]) s.announce.releasesPosted[one] = Date.now(); });
const clearPosted = (id) => globalConfig.update(s => { delete s.announce.releasesPosted[id]; });

/** Every release that is not posted yet, the oldest first. */
const unposted = () => [...RELEASES].reverse().filter(r => !postedAt(r.id));

/** The release that is not posted yet and is the oldest, so catching up goes in order. */
const nextToPost = () => [...RELEASES].reverse().find(r => !postedAt(r.id)) || null;

module.exports = { RELEASES, POST_STYLES, DEFAULT_STYLE, all, get, merged, asText, valuesFor, fullEntry, postedAt, markPosted, clearPosted, unposted, nextToPost };
