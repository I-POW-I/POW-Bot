/**
 * Messages: the wording of what the bot says, chosen from /owner > Messages.
 *
 * Every message here has a few ready-made presets. The owner can pick one, change the text of a preset, or write their
 * own from scratch. A message can also be opened to servers, so each server can word it for itself; the owner decides
 * per message whether servers may. The text can use placeholders such as {server} and {reason}.
 *
 * Messages not listed here yet are still worded in code. COVERAGE below lists what is and is not on the engine.
 */

const globalConfig = require('./globalConfig');
const { getGuildConfig, setGuildConfig, listGuildIds } = require('./guildConfig');

const TITLE_MAX = 256, BODY_MAX = 3800;
const clip = (t, n) => String(t ?? '').slice(0, n);

// ── Placeholders ──────────────────────────────────────────────────────────────

const VARS = {
  server:   { label: 'The server name',                     sample: 'Night Owls' },
  needed:   { label: 'How many are needed',                 sample: '10 entrants' },
  claim:    { label: 'How long winners have to claim',      sample: '1 day' },
  reason:   { label: 'The reason given',                    sample: 'Spamming links' },
  case:     { label: 'The case number',                     sample: '14' },
  duration: { label: 'How long, like 1 day',                sample: '1 day' },
  action:   { label: 'What happens, like softbanned',       sample: 'softbanned' },
  feature:  { label: 'The feature name, like Polls',        sample: 'Polls' },
  message:  { label: 'What the bot owner wrote',           sample: 'Please pick a welcome channel in /setup.' },
  command:  { label: 'The command, like /poll',             sample: '/poll' },
  days:     { label: 'A number of days, like 3 days',      sample: '3 days' },
  time:     { label: 'When, like in 10 minutes',           sample: 'in 10 minutes' },
  by:       { label: 'Who did it',                         sample: 'Alex' },
  date:     { label: 'A date, like 14 March',              sample: '14 March' },
  user:     { label: 'The member\'s name',                 sample: 'Sam' },
  label:    { label: 'The feed\'s name, like r/pcgaming',    sample: 'r/pcgaming' },
  title:    { label: 'The title of the post or video',      sample: 'Patch 1.4 is out' },
  url:      { label: 'The link',                            sample: 'https://example.com/post' },
  channel:  { label: 'The channel',                        sample: '#general' },
  state:    { label: 'locked or unlocked',                 sample: 'locked' },
  error:    { label: 'What Discord said went wrong',       sample: 'Missing Permissions' },
  mode:     { label: 'What raid mode does',                sample: 'New members are kicked' },
  prize:    { label: 'The prize',                          sample: 'A month of Discord Nitro' },
  winners:  { label: 'The winners, mentioned',             sample: '@Alex @Sam' },
  host:     { label: 'Who is running it',                  sample: '@Jordan' },
  count:    { label: 'A number, like 3 winners',           sample: '2 winners' },
  rules:    { label: 'The rules or entry rules',           sample: '• Account at least 7 days old' },
  id:       { label: 'The number or ID',                   sample: '12' },
  text:     { label: 'What the member wrote',              sample: 'Add a movie night channel' },
  status:   { label: 'The status, like approved',          sample: 'approved' },
  role:     { label: 'The role',                           sample: '@Members' },
  minutes:  { label: 'A number of minutes',                sample: '10' },
  have:     { label: 'What the member has so far',         sample: '12 minutes' },
  what:     { label: 'What the person did',                sample: 'channels deleted' },
  limit:    { label: 'The limit that was passed',          sample: '3' },
  did:      { label: 'What the bot did about it',          sample: 'took away 1 powerful role' },
  restored: { label: 'What was put back, if anything',     sample: 'Put back from the latest snapshot: 2 roles, 1 channel.' },
  failed:   { label: 'A note about anything that failed',  sample: ', 2 I could not change' },
  roles:    { label: 'Roles, with how many',               sample: '3 roles' },
  channels: { label: 'Channels, with how many',            sample: '2 channels' },
  keep:     { label: 'How many are kept',                  sample: '8' },
  members:  { label: 'How many members',                   sample: '1,204' },
  humans:   { label: 'How many people (not bots)',         sample: '1,180' },
  bots:     { label: 'How many bots',                      sample: '24' },
  ends:     { label: 'When it ends',                       sample: 'in 30 minutes' },
  invites:  { label: 'A note about invites',               sample: 'Invites: paused.' },
  note:     { label: 'A note, only when there is one',     sample: '' },
  why:      { label: 'Why it happened',                    sample: 'The time you set ran out' },
  lasted:   { label: 'How long it lasted',                 sample: '25 minutes' },
  age:      { label: 'How old, like 2 days',               sample: '2 days' },
  intro:    { label: 'What the member wrote about themselves', sample: 'Hi, I play a lot of Valorant.' },
  people:   { label: 'The people to ping, only when there are some', sample: '@Alex @Sam' },
  link:     { label: 'A link',                             sample: 'https://discord.gg/example' },
  owner:    { label: 'The server owner',                   sample: '@Morgan' },
  name:     { label: 'A name',                             sample: 'Movie night' },
};

// ── The messages ──────────────────────────────────────────────────────────────

const CP_REASON = 'because you posted in a channel that exists only to catch spam bots and hacked accounts';
const FREE_AGAIN = 'If this was really you, you are free to rejoin. If your account was hacked, change your password and turn on two factor authentication first.';

const mod = (action, label, vars, standard, short) => ({
  key: `mod.dm.${action}`, area: 'Moderation messages', label: `Message to the member: ${label}`, desc: `Sent to someone when staff ${label.toLowerCase()} them, if the server has member messages on.`,
  vars, colour: null,
  presets: [
    { id: 'standard', label: 'Standard', title: `${label} · Case #{case}`, body: standard },
    { id: 'short',    label: 'Short',    title: `${label} · Case #{case}`, body: short },
  ],
});
const MOD_VARS = ['server', 'reason', 'case', 'duration'];

const REGISTRY = [
  ...require('./messageText'),
  {
    key: 'support.ask', serverEditable: false, area: 'Support', label: 'Message from the bot owner to a server owner', desc: 'The wrapper around what you type when you message a server owner from Support.',
    vars: ['server', 'message'], colour: 0x5865F2,
    presets: [
      { id: 'standard', label: 'Standard', title: 'A message about POW-Bot in {server}', body: '{message}' },
      { id: 'friendly', label: 'Friendly', title: 'A quick note about {server}',          body: 'Hi, this is from the person who runs POW-Bot.\n\n{message}' },
    ],
  },
  {
    key: 'system.featureOff', serverEditable: false, area: 'Switched off and blocked', label: 'A feature is switched off', desc: 'Shown when someone uses a feature the bot owner has switched off, for everyone or for this server.',
    vars: ['server', 'feature'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: '{feature} is switched off', body: 'The bot owner has switched {feature} off for {server} for now. Please try again later.' },
      { id: 'short',    label: 'Short',    title: 'Not available',            body: '{feature} is switched off right now.' },
    ],
  },
  {
    key: 'system.featureBeta', serverEditable: false, area: 'Switched off and blocked', label: 'A feature is in beta', desc: 'Shown when someone uses a feature that is in beta and has not been opened to this server yet.',
    vars: ['server', 'feature'], colour: 0xFAA61A,
    presets: [
      { id: 'standard', label: 'Standard', title: '{feature} is in beta', body: '{feature} is being tested and is not open to {server} yet. It will be available to every server once testing is done.' },
      { id: 'short',    label: 'Short',    title: 'Coming soon',          body: '{feature} is in beta and not open to {server} yet.' },
    ],
  },
  {
    key: 'system.commandOff', serverEditable: false, area: 'Switched off and blocked', label: 'A command is switched off', desc: 'Shown when someone uses a command the bot owner has switched off.',
    vars: ['server', 'command'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: '{command} is switched off', body: 'That command is switched off for now. Please try again later.' },
      { id: 'short',    label: 'Short',    title: 'Not available',            body: '{command} is off right now.' },
    ],
  },
  {
    key: 'system.cooldown', serverEditable: false, area: 'Switched off and blocked', label: 'A command is on cooldown', desc: 'Shown when someone uses a command again before the server\'s cooldown for it is over.',
    vars: ['server', 'command', 'time'], colour: 0xFAA61A,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Slow down a little', body: 'You can use {command} again {time}.' },
      { id: 'short',    label: 'Short',    title: 'Cooldown',           body: '{command} again {time}.' },
    ],
  },
  {
    key: 'system.serverBlocked', serverEditable: false, area: 'Switched off and blocked', label: 'This server is blocked', desc: 'Shown when someone uses the bot in a server the owner has blocked.',
    vars: ['server'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'This server is blocked', body: '{server} has been blocked from using this bot.' },
      { id: 'short',    label: 'Short',    title: 'Blocked',                body: 'This server cannot use the bot.' },
    ],
  },
  {
    key: 'system.userBlocked', serverEditable: false, area: 'Switched off and blocked', label: 'This person is blocked', desc: 'Shown to someone the owner has blocked when they use the bot.',
    vars: ['server'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'You are blocked', body: 'You have been blocked from using this bot.' },
      { id: 'short',    label: 'Short',    title: 'Blocked',        body: 'You cannot use the bot.' },
    ],
  },
  {
    key: 'system.pending', serverEditable: false, area: 'Switched off and blocked', label: 'A new server is waiting for approval', desc: 'Shown in a new server while the owner has approval switched on and has not approved it yet.',
    vars: ['server'], colour: 0xFAA61A,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Waiting for approval', body: '{server} is waiting for the bot owner to approve it. The bot will start working here as soon as it is approved.' },
      { id: 'short',    label: 'Short',    title: 'Not approved yet',      body: 'This server has not been approved yet.' },
    ],
  },
  { key: 'verify.done', area: 'Verification replies', label: 'Verified by pressing the button', desc: 'Sent to a member who passes verification with the button. Only the text is shown, the title is not.', vars: ['server'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Verified by pressing the button', body: 'You are verified. Welcome to **{server}**.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'You are verified.' }] },
  { key: 'verify.correct', area: 'Verification replies', label: 'Verified with the right code', desc: 'Sent to a member who types the right code. Only the text is shown, the title is not.', vars: ['server'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Verified with the right code', body: 'That is correct. Welcome to **{server}**.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Correct. You are in.' }] },
  { key: 'verify.already', area: 'Verification replies', label: 'Already verified', desc: 'Sent to a member who is already verified. Only the text is shown, the title is not.', vars: ['server'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Already verified', body: 'You are already verified.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'You are verified already.' }] },
  { key: 'verify.notSetUp', area: 'Verification replies', label: 'Verification is not set up', desc: 'Sent when verification is pressed in a server that has not set it up. Only the text is shown, the title is not.', vars: ['server'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Verification is not set up', body: 'Verification is not set up yet. Ask a server admin to run `/setup`.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Verification is not set up here yet.' }] },
  { key: 'verify.tooNew', area: 'Verification replies', label: 'Account too new', desc: 'Sent to a member whose account is younger than the server allows. Only the text is shown, the title is not.', vars: ['server','days'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Account too new', body: 'Your account is newer than {days}, so a moderator has to approve you. They have been told.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Your account is too new, so a moderator will approve you.' }] },
  { key: 'verify.locked', area: 'Verification replies', label: 'Locked out for now', desc: 'Sent to a member who has entered too many wrong codes. Only the text is shown, the title is not.', vars: ['server','time'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Locked out for now', body: 'Too many wrong codes. Try again {time}.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Too many wrong codes. Try again {time}.' }] },
  { key: 'verify.noAttempts', area: 'Verification replies', label: 'Last wrong code', desc: 'Sent when the last attempt is wrong. Only the text is shown, the title is not.', vars: ['server','time'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Last wrong code', body: 'That code was wrong and you have no attempts left. Try again {time}.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Wrong again, no attempts left. Try {time}.' }] },
  { key: 'verify.expired', area: 'Verification replies', label: 'The code ran out', desc: 'Sent when the code has expired. Only the text is shown, the title is not.', vars: ['server'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'The code ran out', body: 'That code has expired. Press **Verify** again.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'That code ran out. Press **Verify** again.' }] },
  { key: 'verify.processing', area: 'Verification replies', label: 'Already being checked', desc: 'Sent when someone presses verify twice quickly. Only the text is shown, the title is not.', vars: ['server'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Already being checked', body: 'Your verification is already being processed. One moment.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'One moment, still checking you.' }] },
  { key: 'cmd.needChannels', area: 'Command replies', label: 'Needs Manage Channels', desc: 'Shown when a moderator uses /lock, /unlock or /slowmode and the bot lacks Manage Channels. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Needs Manage Channels', body: '⚠️ I need the **Manage Channels** permission for that.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Missing the Manage Channels permission.' }] },
  { key: 'cmd.lockAlready', area: 'Command replies', label: 'Channel already locked', desc: 'Shown when /lock is used on a channel that is already locked. Only the text is shown, the title is not.', vars: ['channel'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Channel already locked', body: '⚠️ {channel} is already locked.' },
      { id: 'short', label: 'Short', title: 'Short', body: '{channel} is locked already.' }] },
  { key: 'cmd.lockNot', area: 'Command replies', label: 'Channel was not locked', desc: 'Shown when /unlock is used on a channel the bot did not lock. Only the text is shown, the title is not.', vars: ['channel'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Channel was not locked', body: '⚠️ {channel} was not locked by me.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'I did not lock {channel}.' }] },
  { key: 'cmd.refused', area: 'Command replies', label: 'Discord refused', desc: 'Shown when Discord refuses a lock, unlock or slowmode change. Only the text is shown, the title is not.', vars: ['error'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Discord refused', body: '⚠️ Discord refused: {error}' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Discord said no: {error}' }] },
  { key: 'cmd.lockDone', area: 'Command replies', label: 'Lock or unlock done', desc: 'Shown to the moderator after /lock or /unlock works. Only the text is shown, the title is not.', vars: ['channel', 'state'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Lock or unlock done', body: '✅ {channel} is {state}.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Done: {channel} is {state}.' }] },
  { key: 'cmd.lockPost', area: 'Command replies', label: 'Post in a locked channel', desc: 'Posted in the channel itself when it is locked. The reason, if given, is added under it. Only the text is shown, the title is not.', vars: ['channel'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Post in a locked channel', body: '🔒 This channel is locked.' },
      { id: 'short', label: 'Short', title: 'Short', body: '🔒 Locked.' }] },
  { key: 'cmd.unlockPost', area: 'Command replies', label: 'Post in an unlocked channel', desc: 'Posted in the channel itself when it is unlocked. Only the text is shown, the title is not.', vars: ['channel'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Post in an unlocked channel', body: '🔓 This channel is unlocked.' },
      { id: 'short', label: 'Short', title: 'Short', body: '🔓 Unlocked.' }] },
  { key: 'cmd.slowBad', area: 'Command replies', label: 'Slowmode length not understood', desc: 'Shown when /slowmode gets a length it cannot use. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Slowmode length not understood', body: '⚠️ Use a time like `10s`, `5m` or `1h` (up to 6 hours), or `off`.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Use a time like `10s`, `5m` or `1h`, or `off`.' }] },
  { key: 'cmd.slowOn', area: 'Command replies', label: 'Slowmode on', desc: 'Shown after /slowmode sets a delay. Only the text is shown, the title is not.', vars: ['channel', 'duration'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Slowmode on', body: '✅ Slowmode in {channel}: one message every {duration}.' },
      { id: 'short', label: 'Short', title: 'Short', body: '✅ {channel}: one message every {duration}.' }] },
  { key: 'cmd.slowOff', area: 'Command replies', label: 'Slowmode off', desc: 'Shown after /slowmode is turned off. Only the text is shown, the title is not.', vars: ['channel'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Slowmode off', body: '✅ Slowmode in {channel} is off.' },
      { id: 'short', label: 'Short', title: 'Short', body: '✅ Slowmode off in {channel}.' }] },
  { key: 'cmd.raidAlready', area: 'Command replies', label: 'Raid mode already on', desc: 'Shown when /raidmode on is used while raid mode is on. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Raid mode already on', body: '⚠️ Raid mode is already on.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Raid mode is on already.' }] },
  { key: 'cmd.raidNotOn', area: 'Command replies', label: 'Raid mode is not on', desc: 'Shown when /raidmode off is used while raid mode is off. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Raid mode is not on', body: '⚠️ Raid mode is not on.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Raid mode is not on.' }] },
  { key: 'cmd.raidOn', area: 'Command replies', label: 'Raid mode started', desc: 'Shown after /raidmode on. When it ends is added under it. Only the text is shown, the title is not.', vars: ['mode'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Raid mode started', body: '🔴 **Raid mode is on.** {mode}.' },
      { id: 'short', label: 'Short', title: 'Short', body: '🔴 Raid mode on. {mode}.' }] },
  { key: 'cmd.raidOff', area: 'Command replies', label: 'Raid mode ended', desc: 'Shown after /raidmode off. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Raid mode ended', body: '✅ **Raid mode is off.**' },
      { id: 'short', label: 'Short', title: 'Short', body: '✅ Raid mode off.' }] },
  { key: 'cmd.pollSame', area: 'Command replies', label: 'Poll choices repeat', desc: 'Shown when /poll gets two choices that are the same. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Poll choices repeat', body: '⚠️ Each choice has to be different.' },
      { id: 'short', label: 'Short', title: 'Short', body: 'Every choice must be different.' }] },
  { key: 'cmd.pollCannotPost', area: 'Command replies', label: 'Cannot post the poll', desc: 'Shown when the bot cannot post in the channel for /poll. Only the text is shown, the title is not.', vars: [], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Cannot post the poll', body: '⚠️ I can\'t post in this channel. Give me **View Channel** and **Send Messages** here.' },
      { id: 'short', label: 'Short', title: 'Short', body: '⚠️ I can\'t post here.' }] },
  { key: 'cmd.pollFailed', area: 'Command replies', label: 'Poll would not post', desc: 'Shown when Discord refuses the poll. Only the text is shown, the title is not.', vars: ['error'], colour: 0x5865F2, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Poll would not post', body: '⚠️ Discord would not post the poll: {error}' },
      { id: 'short', label: 'Short', title: 'Short', body: '⚠️ Poll failed: {error}' }] },
  { key: 'birthday.saved', area: 'Birthdays', label: 'Your birthday is saved', desc: 'Sent to a member who saves their own birthday. Only the text is shown, the title is not.', vars: ['server','date'], colour: 0xF5B642, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'Your birthday is saved', body: "Saved: your birthday is **{date}**. You can change or remove it any time with `/birthday`." },
      { id: 'short', label: 'Short', title: 'Short', body: "Saved: **{date}**." }] },
  { key: 'birthday.addedFor', area: 'Birthdays', label: 'You added a birthday for a friend', desc: 'Sent to someone who adds a birthday for a friend. Only the text is shown, the title is not.', vars: ['server','user','date'], colour: 0xF5B642, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'You added a birthday for a friend', body: "Saved: **{user}** has the birthday **{date}**. They have been told, and they can remove it or lock it." },
      { id: 'short', label: 'Short', title: 'Short', body: "Saved **{user}**: {date}." }] },
  { key: 'birthday.notice', area: 'Birthdays', label: 'A friend added your birthday', desc: 'Sent privately to a member when someone else adds their birthday. Only the text is shown, the title is not.', vars: ['server','by','date'], colour: 0xF5B642, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'A friend added your birthday', body: "**{by}** added your birthday in **{server}** as **{date}**. If that is wrong, fix it with `/birthday`. You can also remove it there, and **Lock mine** stops anyone else from changing it." },
      { id: 'short', label: 'Short', title: 'Short', body: "**{by}** added your birthday in **{server}**: {date}. Change or remove it with `/birthday`." }] },
  { key: 'birthday.removed', area: 'Birthdays', label: 'A birthday is removed', desc: 'Sent when a birthday is removed. Only the text is shown, the title is not.', vars: ['server','user'], colour: 0xF5B642, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'A birthday is removed', body: "Removed. The bot no longer has that birthday." },
      { id: 'short', label: 'Short', title: 'Short', body: "Removed." }] },
  { key: 'birthday.locked', area: 'Birthdays', label: 'A birthday is locked', desc: 'Sent when someone cannot change a birthday that its owner locked. Only the text is shown, the title is not.', vars: ['server','user'], colour: 0xF5B642, plain: true,
    presets: [{ id: 'standard', label: 'Standard', title: 'A birthday is locked', body: "**{user}** has locked their birthday, so only they can change it." },
      { id: 'short', label: 'Short', title: 'Short', body: "**{user}** locked their birthday." }] },
  {
    key: 'welcome.dm', area: 'Welcome', label: 'Welcome message to a new member', desc: 'The private message a new member gets when the server has it switched on, unless the server wrote its own in /setup > Welcome.',
    vars: ['server', 'user'], colour: 0x5865F2,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Welcome to {server}', body: 'Welcome to **{server}**, {user}! Have a look around and say hello.' },
      { id: 'short',    label: 'Short',    title: 'Welcome',             body: 'Welcome to **{server}**, {user}!' },
      { id: 'warm',     label: 'Warm',     title: 'Glad you are here',   body: 'Hi {user}, welcome to **{server}**. Take your time to look around, and say hello when you are ready.' },
    ],
  },
  {
    key: 'checkpoint.warning', area: 'Security Check Point', label: 'The warning in the trap channel', desc: 'The message pinned in the do-not-post channel.',
    vars: ['server', 'action'], colour: 0xED4245, serverColour: true,   // servers may also pick the colour (red unless they do)
    presets: [
      { id: 'standard', label: 'Standard', title: '⛔ Do not post in this channel', body: 'This channel is a trap for spam bots and hacked accounts.\nAnyone who sends a message here is **{action}** automatically.\n\nNothing happens in this channel, so there is no reason to type in it. If you can read this, you are fine: just do not post.' },
      { id: 'short',    label: 'Short',    title: 'Do not post here',          body: 'Posting in this channel gets you **{action}**. It is here to catch spam bots and hacked accounts.\n\nIf you can read this, you are fine. Just do not post.' },
      { id: 'strict',   label: 'Strict',   title: '⛔ Stop. Do not post here.', body: 'Anyone who sends a message in this channel is **{action}** straight away, with no warning.\n\nIt is a trap for spam bots. Reading it is fine. Posting is not.' },
    ],
  },
  ...[['softban', 'softbanned'], ['kick', 'kicked']].map(([a]) => ({
    key: `checkpoint.dm.${a}`, area: 'Security Check Point', label: `Message to someone ${a === 'kick' ? 'kicked' : 'softbanned'} by the trap`, desc: 'Sent to the person before they are removed.',
    vars: ['server', 'action'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Security check in {server}', body: `You were removed ${CP_REASON}. ${FREE_AGAIN}` },
      { id: 'short',    label: 'Short',    title: 'Removed from {server}',     body: 'You posted in the trap channel, which is only there to catch spam bots and hacked accounts. If it was really you, you can rejoin. If your account was hacked, change your password first.' },
    ],
  })),
  {
    key: 'checkpoint.dm.ban', area: 'Security Check Point', label: 'Message to someone banned by the trap', desc: 'Sent to the person before they are banned.',
    vars: ['server', 'action'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Security check in {server}', body: `You were banned ${CP_REASON}. If this was a mistake, contact the server staff.` },
      { id: 'short',    label: 'Short',    title: 'Banned from {server}',       body: 'You posted in the trap channel and were banned. If this was a mistake, contact the server staff.' },
    ],
  },
  {
    key: 'checkpoint.dm.timeout', area: 'Security Check Point', label: 'Message to someone timed out by the trap', desc: 'Sent to the person before they are timed out.',
    vars: ['server', 'action', 'duration'], colour: 0xED4245,
    presets: [
      { id: 'standard', label: 'Standard', title: 'Security check in {server}', body: `You were timed out for {duration} ${CP_REASON}. If your account was hacked, change your password and turn on two factor authentication.` },
      { id: 'short',    label: 'Short',    title: 'Timed out in {server}',      body: 'You posted in the trap channel and were timed out for {duration}. If your account was hacked, change your password.' },
    ],
  },
  mod('warn', 'Warning', MOD_VARS, 'You received a warning in **{server}**.\n\n**Reason:** {reason}', 'Warning in **{server}**.\n**Reason:** {reason}'),
  mod('timeout', 'Timeout', MOD_VARS, 'You were timed out in **{server}** for {duration}.\n\n**Reason:** {reason}', 'Timed out in **{server}** for {duration}.\n**Reason:** {reason}'),
  mod('untimeout', 'Timeout removed', MOD_VARS, 'Your timeout in **{server}** was removed.\n\n**Reason:** {reason}', 'Your timeout in **{server}** is over.'),
  mod('kick', 'Kick', MOD_VARS, 'You were kicked from **{server}**. You can rejoin if you have an invite.\n\n**Reason:** {reason}', 'Kicked from **{server}**. You can rejoin with an invite.\n**Reason:** {reason}'),
  mod('softban', 'Softban', MOD_VARS, 'You were removed from **{server}** and your recent messages were deleted. You can rejoin if you have an invite.\n\n**Reason:** {reason}', 'Removed from **{server}**, and your recent messages were deleted. You can rejoin with an invite.\n**Reason:** {reason}'),
  mod('ban', 'Ban', MOD_VARS, 'You were banned from **{server}**.\n\n**Reason:** {reason}\n\nIf you think this is a mistake, contact the server staff.', 'Banned from **{server}**.\n**Reason:** {reason}\nIf this is a mistake, contact the server staff.'),
  mod('unban', 'Unban', MOD_VARS, 'You were unbanned from **{server}**.\n\n**Reason:** {reason}', 'Unbanned from **{server}**.'),
];

/** Which messages are on the engine, and which are still worded in the code (shown in /owner > Messages). */
const COVERAGE = {
  on: ['Giveaways (posts, announcements, replies)', 'Suggestions (post, decision message, replies)', 'Anti-nuke alert, lockdown and snapshot replies', 'Digest and health report headers', 'Staff log posts for raids and verification', 'The verification message, Why? answer and code screen', 'Onboarding steps', 'Event reminders and /event, /reply replies', 'The thank-you posted in a new server', 'The new server notice to the bot owner', 'Birthday command replies', 'Moderation messages to members', 'Security Check Point (warning, removal messages)', 'Verification replies to members', 'Welcome message to a new member', 'Command replies for /lock, /unlock, /slowmode, /raidmode and /poll', 'Switched off, blocked and waiting for approval', 'Message from the bot owner to a server owner'],
  still: ['Welcome and leave posts (their own card designer in /setup)', 'The layout of log entries (who, what, when fields), because they are built from live Discord data', 'Technical error and restart alerts to the owner, because they carry live error details', 'Button and menu labels'],
};
const BY_KEY = new Map(REGISTRY.map(m => [m.key, m]));
const get = (key) => BY_KEY.get(key) || null;
/** Just the text of a message, for replies that have no title. */
const plain = (key, guildId, vars = {}) => render(key, guildId, vars).description;
const preset = (m, id) => m.presets.find(p => p.id === id) || m.presets[0];

// ── What the owner chose ──────────────────────────────────────────────────────

const store = () => globalConfig.get().messages || {};
/** The only messages servers may change until the owner unlocks more: the verification message, the Do not post post and the giveaway posts. Welcome and leave posts have their own designer, and temp voice names their own setting. Everything else starts locked. */
const OPEN_FOR_SERVERS = new Set([
  'verify.prompt',                                   // the verification message
  'checkpoint.warning',                              // the "Do not post in this channel" post (the DMs stay locked)
  'giveaway.post', 'giveaway.ended', 'giveaway.endedNone', 'giveaway.won', 'giveaway.nobody', 'giveaway.reroll',
  'giveaway.in', 'giveaway.left', 'giveaway.over', 'giveaway.needRole', 'giveaway.needAge', 'giveaway.needVoice',
  'giveaway.needServer', 'giveaway.needMessages', 'giveaway.denied', 'giveaway.wonClaim', 'giveaway.redraw', 'giveaway.nobodyLeft', 'giveaway.cancelled', 'giveaway.extended', 'giveaway.claimed', 'giveaway.claimLate', 'giveaway.claimNot',
]);
const openByDefault = (key) => OPEN_FOR_SERVERS.has(key);
/** { preset, custom, edited, serversMayChange } with defaults filled in. */
function setting(key) {
  const m = get(key), s = store()[key] || {};
  return { preset: s.preset && (s.preset === 'custom' || m?.presets.some(p => p.id === s.preset)) ? s.preset : m?.presets[0].id, custom: s.custom || null, edited: s.edited || {}, serversMayChange: s.serversMayChange === undefined ? openByDefault(key) : s.serversMayChange !== false };
}
function save(key, fn) {
  globalConfig.update(c => { c.messages = c.messages || {}; const cur = c.messages[key] || {}; c.messages[key] = { ...cur, edited: { ...(cur.edited || {}) } }; fn(c.messages[key]); });
}

/** The text in force for the owner's choice (ignoring any server): { title, body, source }. */
function ownerText(key) {
  const m = get(key), s = setting(key);
  if (s.preset === 'custom' && s.custom && (s.custom.title || s.custom.body)) return { title: s.custom.title, body: s.custom.body, source: 'custom' };
  const p = preset(m, s.preset === 'custom' ? m.presets[0].id : s.preset), e = s.edited[p.id];
  return e ? { title: e.title, body: e.body, source: 'edited', presetId: p.id } : { title: p.title, body: p.body, source: 'preset', presetId: p.id };
}

function pickPreset(key, id) { save(key, s => { s.preset = id; }); }
/** Change the text of what is selected: a copy of the preset, or the custom text. */
function setText(key, title, body) {
  const s = setting(key), t = { title: clip(title, TITLE_MAX).trim(), body: clip(body, BODY_MAX).trim() };
  save(key, x => { if (s.preset === 'custom') x.custom = t; else x.edited = { ...x.edited, [s.preset]: t }; });
}
/** Write from scratch: switches the message to "my own". */
function setCustom(key, title, body) { save(key, s => { s.preset = 'custom'; s.custom = { title: clip(title, TITLE_MAX).trim(), body: clip(body, BODY_MAX).trim() }; }); }
/** Back to the first preset, with every edit forgotten. */
function reset(key) { globalConfig.update(c => { if (c.messages) delete c.messages[key]; }); }
function setServersMayChange(key, on) { save(key, s => { s.serversMayChange = !!on; }); }
const isChanged = (key) => !!store()[key] && (store()[key].preset && store()[key].preset !== get(key)?.presets[0].id || Object.keys(store()[key].edited || {}).length > 0 || !!store()[key].custom || (store()[key].serversMayChange !== undefined && store()[key].serversMayChange !== openByDefault(key)));

// ── What a server chose ───────────────────────────────────────────────────────

const overrides = (guildId) => getGuildConfig(guildId).messageOverrides || {};
const serverText = (guildId, key) => guildId && setting(key).serversMayChange ? overrides(guildId)[key] || null : null;
/** How many servers have their own wording for a message (kept even while it is locked, but not shown). */
const serversWithOwn = (key) => { try { return listGuildIds().filter(id => overrides(id)[key]).length; } catch { return 0; } };
/**
 * Set a server's own wording. `colour` (a number like 0xED4245) only applies to messages that allow one (serverColour):
 * leave it out to keep the colour the server already chose, pass null to go back to the message's own colour.
 * Passing null for both title and body clears everything the server changed.
 */
function setServerText(guildId, key, title, body, colour) {
  if (!get(key) || !setting(key).serversMayChange) return { ok: false, error: 'The bot owner has locked this message.' };
  const o = { ...overrides(guildId) };
  if (title == null && body == null) delete o[key];
  else {
    o[key] = { title: clip(title, TITLE_MAX).trim(), body: clip(body, BODY_MAX).trim() };
    const keep = colour === undefined ? o[key].colour ?? overrides(guildId)[key]?.colour : colour;
    if (get(key).serverColour && Number.isInteger(keep) && keep >= 0 && keep <= 0xFFFFFF) o[key].colour = keep;
  }
  setGuildConfig(guildId, { messageOverrides: o });
  return { ok: true };
}

// ── Putting it together ───────────────────────────────────────────────────────

/** Fill in {placeholders}. Unknown ones become empty rather than showing braces to members. */
const fill = (text, vars) => String(text ?? '').split('\n')
  .filter(line => { const m = line.match(/^\s*\{(\w+)\}\s*$/); return !m || (vars[m[1]] != null && String(vars[m[1]]).trim() !== ''); })   // a line that is only an empty placeholder is left out
  .join('\n').replace(/\{(\w+)\}/g, (_, n) => vars[n] == null ? '' : String(vars[n]));

/** Which placeholders does this text use that this message does not offer? */
function unknownVars(key, ...texts) {
  const ok = new Set(get(key)?.vars || []);
  return [...new Set(texts.flatMap(t => [...String(t || '').matchAll(/\{(\w+)\}/g)].map(x => x[1])))].filter(n => !ok.has(n));
}

/** { title, description, colour } for a server: its own wording if it has some, else the owner's choice. Never empty. */
function render(key, guildId, vars = {}) {
  const m = get(key); if (!m) throw new Error(`Unknown message "${key}"`);
  const std = preset(m, m.presets[0].id);
  const pick = serverText(guildId, key) || ownerText(key);
  const title = fill(pick.title, vars).trim() || fill(std.title, vars), description = fill(pick.body, vars).trim() || fill(std.body, vars);
  const own = serverText(guildId, key)?.colour;
  return { title: clip(title, TITLE_MAX), description: clip(description, 4000), colour: m.serverColour && Number.isInteger(own) ? own : m.colour };
}
/** An embed built from a message: the title, the text and the colour the owner or server chose. */
const embedOf = (key, guildId, vars = {}) => { const v = render(key, guildId, vars), { EmbedBuilder } = require('discord.js'); return new EmbedBuilder().setColor(v.colour ?? 0x5865F2).setTitle(v.title).setDescription(v.description); };
const sampleVars = (key) => Object.fromEntries((get(key)?.vars || []).map(n => [n, VARS[n]?.sample ?? n]));

module.exports = { COVERAGE, plain, embedOf, REGISTRY, VARS, get, preset, setting, ownerText, pickPreset, setText, setCustom, reset, setServersMayChange, isChanged, serversWithOwn, setServerText, serverText, unknownVars, render, sampleVars, fill, TITLE_MAX, BODY_MAX };
