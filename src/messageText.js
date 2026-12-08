/**
 * More messages for the messages engine (src/messages.js): giveaways, suggestions, anti-nuke and lockdown, snapshots,
 * the digest and health report, staff log posts, the verification prompt, onboarding, event reminders and owner notices.
 * Each one has presets. The owner can pick one, edit it, write their own, reset it, and lock it so servers cannot change it.
 */

const BLUE = 0x5865F2, GOLD = 0xF5B642, RED = 0xED4245, GREEN = 0x57F287, AMBER = 0xFAA61A;

/** A short reply or post where only the text is shown (the title is just the name in the lists). */
const say = (key, area, label, desc, vars, standard, short, o = {}) => ({
  key, area, label, desc: `${desc} Only the text is shown, the title is not.`, vars, colour: o.colour ?? BLUE, plain: true, serverEditable: o.serverEditable,
  presets: [{ id: 'standard', label: 'Standard', title: label, body: standard }, { id: 'short', label: 'Short', title: 'Short', body: short }],
});
/** A post with a title and text. Presets are [id, label, title, body]. */
const post = (key, area, label, desc, vars, presets, o = {}) => ({
  key, area, label, desc, vars, colour: o.colour ?? BLUE, serverEditable: o.serverEditable,
  presets: presets.map(([id, name, title, body]) => ({ id, label: name, title, body })),
});

const AR = 'Auto roles', G = 'Giveaways', S = 'Suggestions', P = 'Anti-nuke and lockdown', SN = 'Snapshots', D = 'Digest and health', L = 'Staff log posts', V = 'Verification posts', O = 'Onboarding', E = 'Events', OW = 'Owner notices', SV = 'Server messages', TV = 'Join to create', FD = 'Feeds';

module.exports = [
  post('giveaway.post', G, 'The giveaway post', 'The post members press Enter on. {rules} is the list of entry rules, if there are any.', ['prize', 'time', 'host', 'count', 'rules'], [
    ['standard', 'Standard', '🎁 {prize}', 'Press **Enter** to join. Ends {time}.\nHosted by {host} · {count}\n{rules}'],
    ['short', 'Short', '🎁 {prize}', 'Press **Enter**. Ends {time}.\n{rules}'],
    ['loud', 'Loud', '🎉 GIVEAWAY: {prize} 🎉', 'Think you can win? Press **Enter** below!\nEnds {time} · {count} · hosted by {host}\n{rules}'],
  ], { colour: GOLD }),
  post('giveaway.ended', G, 'The giveaway post when it ends', 'What the giveaway post turns into once it has ended and has winners.', ['prize', 'winners', 'host', 'count'], [
    ['standard', 'Standard', '🎁 {prize}', '**Winner(s):** {winners}\nHosted by {host} · {count}'],
    ['short', 'Short', '🎁 {prize}', '{winners} won.\nHosted by {host}'],
  ], { colour: 0x747F8D }),
  say('giveaway.endedNone', G, 'The giveaway post when nobody entered', 'What the giveaway post says when it ends with no entries.', ['prize'], 'Nobody entered, so there is no winner.', 'No entries, no winner.', { colour: GOLD }),
  say('giveaway.won', G, 'Winner announcement', 'Posted under the giveaway when it ends.', ['winners', 'prize'], '🎉 Congratulations {winners}! You won **{prize}**.', '🎉 {winners} won **{prize}**!', { colour: GOLD }),
  say('giveaway.nobody', G, 'Announcement when nobody entered', 'Posted when a giveaway ends and nobody had entered.', ['prize'], 'Nobody entered the **{prize}** giveaway.', 'No entries for **{prize}**.', { colour: GOLD }),
  say('giveaway.reroll', G, 'Announcement of a new winner', 'Posted when staff pick another winner.', ['winners', 'prize'], '🎉 New winner: {winners}. You won **{prize}**.', '🎉 {winners} won **{prize}** this time.', { colour: GOLD }),
  say('giveaway.in', G, 'You entered', 'Sent to a member who presses Enter.', [], 'You are in. Good luck!', 'You are in.', { colour: GOLD }),
  say('giveaway.left', G, 'You left', 'Sent to a member who presses Enter again to leave.', [], 'You left the giveaway.', 'Left.', { colour: GOLD }),
  say('giveaway.over', G, 'The giveaway is over', 'Sent when someone presses Enter on a giveaway that has ended.', [], 'This giveaway is over.', 'Too late, it is over.', { colour: GOLD }),
  say('giveaway.needRole', G, 'A role is needed to enter', 'Sent to someone without the role the giveaway asks for.', ['role'], 'You need the {role} role to enter.', 'Needs the {role} role.', { colour: GOLD }),
  say('giveaway.needAge', G, 'The account is too new to enter', 'Sent to someone whose account is younger than the giveaway allows.', ['days'], 'Your account has to be at least {days} old to enter.', 'Account too new ({days} needed).', { colour: GOLD }),
  say('giveaway.needVoice', G, 'More voice time is needed to enter', 'Sent to someone with too little voice time on this server.', ['minutes', 'have'], 'You need {minutes} in voice here to enter (you have {have}).', 'Needs {minutes} in voice (you have {have}).', { colour: GOLD }),
  say('giveaway.needServer', G, 'Not in the server long enough to enter', 'Sent to someone who joined the server more recently than the giveaway allows.', ['days'], 'You have to be in this server for at least {days} to enter.', 'In the server for {days} first.', { colour: GOLD }),
  say('giveaway.needMessages', G, 'More messages are needed to enter', 'Sent to someone who has sent fewer messages than the giveaway asks for.', ['needed', 'have'], 'You need to have sent {needed} here to enter (you have sent {have}).', 'Needs {needed} (you have {have}).', { colour: GOLD }),
  say('giveaway.denied', G, 'Their role cannot enter', 'Sent to someone whose role is not allowed to enter this giveaway.', [], 'Your role is not allowed to enter this giveaway.', 'Not open to your role.', { colour: GOLD }),
  say('giveaway.wonClaim', G, 'Winner announcement (winners must claim)', 'Posted under the giveaway when it ends and winners have to press Claim in time.', ['winners', 'prize', 'claim'], '🎉 Congratulations {winners}! You won **{prize}**. Press **Claim prize** within {claim}, or I will pick someone else.', '🎉 {winners} won **{prize}**. Claim within {claim}.', { colour: GOLD }),
  say('giveaway.redraw', G, 'A new winner after a prize was not claimed', 'Posted when a winner did not claim in time and someone else was picked.', ['winners', 'prize', 'claim'], '⏰ A prize was not claimed in time. New winner: {winners}. You won **{prize}**. Press **Claim prize** within {claim}.', '⏰ New winner: {winners}. Claim within {claim}.', { colour: GOLD }),
  say('giveaway.nobodyLeft', G, 'Nobody left to pick', 'Posted when a prize was not claimed and there is nobody else who can win.', ['prize'], 'The **{prize}** prize was not claimed and nobody else could be picked.', 'Not claimed, nobody left.', { colour: GOLD }),
  say('giveaway.cancelled', G, 'Cancelled: too few entrants', 'Posted when a giveaway did not get the minimum number of entrants.', ['prize', 'needed'], 'The **{prize}** giveaway was cancelled. It needed {needed} and did not get them.', 'Cancelled: not enough entrants ({needed} needed).', { colour: GOLD }),
  say('giveaway.extended', G, 'Extended: too few entrants', 'Posted once when a giveaway did not get the minimum number of entrants and is given more time.', ['prize', 'time', 'needed'], 'Not enough entrants yet for **{prize}** ({needed} needed). It now ends {time}.', 'More time for **{prize}**: ends {time}.', { colour: GOLD }),
  say('giveaway.claimed', G, 'You claimed the prize', 'Sent to a winner who presses Claim prize.', [], 'Claimed. The people running the giveaway will be in touch.', 'Claimed.', { colour: GOLD }),
  say('giveaway.claimLate', G, 'Nothing to claim', 'Sent when someone presses Claim prize after the time ran out or when nothing is waiting to be claimed.', [], 'There is nothing to claim here, or the time to claim has passed.', 'Nothing to claim.', { colour: GOLD }),
  say('giveaway.claimNot', G, 'Not a winner', 'Sent when someone who did not win presses Claim prize.', [], 'This prize is not yours to claim.', 'Not your prize.', { colour: GOLD }),
  say('giveaway.winDm', G, 'Direct message to a winner', 'Sent privately to each winner when the giveaway asks for it. A link to the giveaway is added.', ['prize', 'server', 'claim'], 'You won **{prize}** in {server}! If the giveaway asks you to claim it, you have {claim}.', 'You won **{prize}** in {server}.', { colour: GOLD }),
  say('giveaway.cmdEnded', G, '/giveaway end: done', 'Shown to staff after they end a giveaway.', ['winners'], '✅ Ended. Winner(s): {winners}', '✅ Ended: {winners}', { colour: GOLD }),
  say('giveaway.cmdEndedNone', G, '/giveaway end: nobody had entered', 'Shown to staff after they end a giveaway with no entries.', [], '✅ Ended. Nobody had entered.', '✅ Ended, no entries.', { colour: GOLD }),
  say('giveaway.cmdNotFound', G, '/giveaway end: no such giveaway', 'Shown to staff when the number does not match a running giveaway.', [], '⚠️ I could not find a running giveaway with that number.', '⚠️ No running giveaway with that number.', { colour: GOLD }),
  say('giveaway.cmdRerolled', G, '/giveaway reroll: done', 'Shown to staff after a reroll.', ['winners'], '✅ New winner(s): {winners}', '✅ {winners}', { colour: GOLD }),
  say('giveaway.cmdNobodyElse', G, '/giveaway reroll: nobody else', 'Shown to staff when nobody else can win.', [], '⚠️ There is nobody else who can win.', '⚠️ Nobody else can win.', { colour: GOLD }),
  say('giveaway.cmdRerollNotFound', G, '/giveaway reroll: no such giveaway', 'Shown to staff when the number does not match an ended giveaway.', [], '⚠️ I could not find an ended giveaway with that number.', '⚠️ No ended giveaway with that number.', { colour: GOLD }),
  say('giveaway.cmdBadLength', G, '/giveaway start: length not understood', 'Shown to staff when the length cannot be used.', [], '⚠️ Use a length like `1h`, `2d` or `1w` (10 seconds to 60 days).', '⚠️ Use a length like `1h` or `2d`.', { colour: GOLD }),
  say('giveaway.cmdBadStart', G, '/giveaway start: start time not understood', 'Shown to staff when the start time cannot be used.', [], '⚠️ I could not read when it should start. Try `30m` or `1d`.', '⚠️ Start time not understood. Try `30m`.', { colour: GOLD }),
  say('giveaway.cmdCannotPost', G, '/giveaway start: cannot post there', 'Shown to staff when the bot cannot post in the chosen channel.', ['channel'], "⚠️ I can't post in {channel}. Give me **View Channel**, **Send Messages** and **Embed Links** there.", "⚠️ I can't post in {channel}.", { colour: GOLD }),
  say('giveaway.cmdTooMany', G, '/giveaway start: too many running', 'Shown to staff when the server already has the most giveaways it can have.', ['limit'], '⚠️ There are already {limit} giveaways running or waiting. End one first.', '⚠️ {limit} giveaways already. End one first.', { colour: GOLD }),
  say('giveaway.cmdLive', G, '/giveaway start: it is live', 'Shown to staff when a giveaway starts straight away.', ['id', 'channel'], '✅ Giveaway **{id}** is live in {channel}.', '✅ **{id}** is live in {channel}.', { colour: GOLD }),
  say('giveaway.cmdScheduled', G, '/giveaway start: it will start later', 'Shown to staff when a giveaway is set to start later.', ['id', 'time', 'channel'], '✅ Giveaway **{id}** will start {time} in {channel}.', '✅ **{id}** starts {time} in {channel}.', { colour: GOLD }),

  post('suggest.post', S, 'The suggestion post', 'The top of every suggestion. The status, votes and author are added under it.', ['id', 'text', 'status'], [
    ['standard', 'Standard', 'Suggestion #{id}', '{text}'],
    ['short', 'Short', '💡 #{id}', '{text}'],
  ]),
  post('suggest.dm', S, 'Message to the author about the decision', 'Sent privately to the person who made the suggestion when staff decide on it, if the server has that switched on. {reason} is empty when staff gave none.', ['server', 'id', 'status', 'reason'], [
    ['standard', 'Standard', 'Your suggestion #{id}', 'Your suggestion #{id} in **{server}** was marked **{status}**.\n{reason}'],
    ['short', 'Short', 'Suggestion #{id}', '**{status}**: your suggestion in **{server}**.\n{reason}'],
  ]),
  say('suggest.closed', S, 'Voting is closed', 'Sent when someone votes on a suggestion that has been decided.', [], 'Voting on this one is closed.', 'Voting is closed.'),
  say('suggest.notSetUp', S, 'Suggestions are not set up', 'Sent when someone uses /suggest in a server that has not set it up.', [], 'Suggestions are not set up here yet. A server admin can do it in `/setup` > Community & voice > Suggestions.', 'Suggestions are not set up here yet.'),
  say('suggest.gone', S, 'The suggestions channel is gone', 'Sent when the chosen suggestions channel was deleted.', [], 'The suggestions channel is gone. A server admin has to pick one again.', 'The suggestions channel is gone.'),
  say('suggest.posted', S, '/suggest: posted', 'Shown to the member after their suggestion is posted.', ['id', 'channel'], '✅ Posted as #{id} in {channel}.', '✅ Posted: #{id}.'),
  say('suggest.cmdNotFound', S, '/suggestion: no such suggestion', 'Shown to staff when the number does not match.', [], 'I could not find that suggestion.', 'No such suggestion.'),
  say('suggest.cmdBadStatus', S, '/suggestion: status not known', 'Shown to staff when the status is not one the bot knows.', [], 'That is not a status I know.', 'Unknown status.'),
  say('suggest.cmdDone', S, '/suggestion: decision saved', 'Shown to staff after a decision.', ['id', 'status'], '✅ Suggestion {id} is now {status}.', '✅ {id}: {status}.'),
  say('suggest.needRole', S, 'A role is needed to suggest', 'Sent to someone without the role the server asks for before posting a suggestion.', ['role'], 'You need the {role} role to post suggestions here.', 'Needs the {role} role.'),
  say('suggest.voteNeedRole', S, 'A role is needed to vote', 'Sent to someone without the role the server asks for before voting on suggestions.', ['role'], 'You need the {role} role to vote on suggestions.', 'Needs the {role} role to vote.'),
  say('suggest.anonOff', S, 'Anonymous suggestions are off', 'Sent when someone tries to post anonymously and the server has not allowed it.', [], 'This server does not allow anonymous suggestions.', 'No anonymous suggestions here.'),
  say('suggest.cooldown', S, 'Wait before the next suggestion', 'Sent when a member posts another suggestion before the waiting time is over.', ['minutes'], 'Please wait about {minutes} more minute(s) before your next suggestion.', 'Wait {minutes} min.'),
  say('suggest.tooMany', S, 'Too many suggestions waiting', 'Sent when a member already has the most suggestions the server allows waiting for a decision.', ['limit'], 'You already have {limit} suggestion(s) waiting. Wait for a decision, or withdraw one with its Manage button.', 'You have {limit} waiting already.'),
  say('suggest.sentToReview', S, '/suggest: sent to staff first', 'Shown to the member when the server has staff look at each suggestion before it is posted.', ['id'], '✅ Thanks! Suggestion #{id} was sent to the staff. It will be posted once they have looked at it.', '✅ #{id} sent to the staff.'),
  say('suggest.noManage', S, 'Only staff or the author can manage it', 'Sent when someone else presses Manage on a suggestion.', [], 'Only the staff, or the person who wrote this suggestion, can change it.', 'Only staff or the author can do that.'),
  say('suggest.notOpen', S, 'The suggestion can no longer be changed', 'Sent when someone tries to change or withdraw a suggestion that has been decided.', [], 'This suggestion is not open any more, so it cannot be changed.', 'It is not open any more.'),
  say('suggest.edited', S, 'The author edited their suggestion', 'Shown to the author after they save a change.', ['id'], '✅ Suggestion #{id} was updated.', '✅ #{id} updated.'),
  say('suggest.withdrawn', S, 'The author withdrew their suggestion', 'Shown to the author after they withdraw a suggestion.', ['id'], '✅ Suggestion #{id} was withdrawn.', '✅ #{id} withdrawn.'),
  say('suggest.deleted', S, 'Staff deleted a suggestion', 'Shown to staff after they delete a suggestion.', ['id'], '✅ Suggestion #{id} was deleted.', '✅ #{id} deleted.'),
  say('suggest.badDuplicate', S, 'Duplicate: no such suggestion', 'Shown to staff when the number they gave for a duplicate is not another suggestion from this server.', [], 'Write the number of a different suggestion from this server, like 12.', 'Not a suggestion number.'),
  say('suggest.dmPosted', S, 'Message to the author: it was posted', 'Sent privately when staff approve a suggestion for posting (only in servers where staff look first), if the server has that switched on.', ['id', 'server'], 'Your suggestion #{id} in **{server}** was looked at by the staff and is now posted.', 'Your suggestion #{id} in **{server}** is now posted.'),
  post('suggest.decided', S, 'The decision, posted in the decisions channel', 'Posted in the decisions channel (if the server set one) when staff decide on a suggestion. {reason} is empty when staff gave none.', ['id', 'status', 'text', 'reason', 'by', 'user'], [
    ['standard', 'Standard', 'Suggestion #{id}: {status}', '{text}\n\n**From:** {user} · **Decided by:** {by}\n{reason}'],
    ['short', 'Short', '#{id}: {status}', '{text}\n{reason}'],
  ]),
  post('suggest.review', S, 'The suggestion in the staff review channel', 'Posted for staff when the server has them look at each suggestion before it is posted. The Post and Reject buttons are added under it.', ['id', 'text', 'user'], [
    ['standard', 'Standard', 'Suggestion #{id} to look at', '{text}'],
    ['short', 'Short', '#{id} to review', '{text}'],
  ]),

  post('antinuke.alert', P, 'Anti-nuke alert', 'Posted to staff and sent to the server owner when someone passes a limit. {restored} is empty when nothing was put back.', ['user', 'count', 'what', 'limit', 'did', 'restored'], [
    ['standard', 'Standard', 'Anti-nuke: limit passed', '{user} did **{count}** of "{what}" in a minute (limit {limit}).\nI {did}.\n{restored}\nIf this is a mistake, add them to the trusted list in /setup > Anti-nuke. In a real attack, use `/lockdown on`.'],
    ['short', 'Short', 'Anti-nuke', '{user}: {count} x "{what}" in a minute (limit {limit}). I {did}.\n{restored}'],
  ], { colour: RED }),
  say('lockdown.on', P, '/lockdown on: done', 'Shown to staff when lockdown starts. {failed} is empty when every channel worked.', ['count', 'failed'], '🔒 Lockdown is on: {count} changed{failed}. Run `/lockdown off` when it is safe.', '🔒 Lockdown on: {count} changed{failed}.', { colour: RED }),
  say('lockdown.off', P, '/lockdown off: done', 'Shown to staff when lockdown ends.', ['count', 'failed'], '🔓 Lockdown is off: {count} changed{failed}.', '🔓 Lockdown off: {count} changed{failed}.', { colour: RED }),
  say('lockdown.already', P, '/lockdown on: already on', 'Shown to staff when lockdown is already on.', [], 'The server is already in lockdown.', 'Already in lockdown.', { colour: RED }),
  say('lockdown.notOn', P, '/lockdown off: not on', 'Shown to staff when lockdown is not on.', [], 'The server is not in lockdown.', 'Not in lockdown.', { colour: RED }),

  say('snapshot.saved', SN, '/snapshot take: saved', 'Shown to staff after a snapshot is saved.', ['roles', 'channels', 'keep'], '✅ Saved: {roles} roles and {channels} channels. I keep the newest {keep}.', '✅ Saved: {roles} roles, {channels} channels.'),
  say('snapshot.none', SN, 'No such snapshot', 'Shown to staff when the snapshot number does not match.', [], '⚠️ I could not find that snapshot.', '⚠️ No such snapshot.'),
  say('snapshot.preview', SN, '/snapshot preview', 'Shown to staff to say what a restore would add back. {roles} and {channels} already include the count and names.', ['id', 'time', 'roles', 'channels'], 'Snapshot {id} ({time}) would add back {roles} and {channels}.', 'Snapshot {id}: {roles}, {channels}.'),
  say('snapshot.needPerms', SN, '/snapshot restore: missing permissions', 'Shown to staff when the bot cannot restore.', [], '⚠️ I need **Manage Channels** and **Manage Roles** to restore.', '⚠️ Missing Manage Channels or Manage Roles.'),
  say('snapshot.restored', SN, '/snapshot restore: done', 'Shown to staff after a restore. {failed} is empty when everything worked.', ['roles', 'channels', 'failed'], '✅ Added back {roles} and {channels}.{failed}', '✅ Added back {roles}, {channels}.{failed}'),

  post('digest.post', D, 'The weekly staff digest', 'The top of the weekly digest. The numbers are added under it.', ['server', 'days'], [
    ['standard', 'Standard', '{server}: the last {days} days', 'Joins, leaves, moderation and voice for the last {days} days.'],
    ['short', 'Short', '{server}: {days} days', 'The numbers for the last {days} days.'],
  ]),
  post('health.report', D, 'The server health report', 'The top of the /serverhealth report. The findings are added under it.', ['server', 'members', 'humans', 'bots'], [
    ['standard', 'Standard', 'Server health: {server}', '{members} members ({humans} people, {bots} bots).'],
    ['short', 'Short', 'Health: {server}', '{members} members.'],
  ]),

  post('staff.raidOn', L, 'Staff log: raid mode started', 'Posted to staff when raid mode starts. Empty lines are left out.', ['reason', 'mode', 'ends', 'invites', 'note'], [
    ['standard', 'Standard', '🚨 Raid mode is ON', '**Why:** {reason}\n**What I am doing:** {mode}\n**Ends:** {ends}\n{invites}\n{note}'],
    ['short', 'Short', '🚨 Raid mode on', '{reason}. {mode}.\nEnds: {ends}\n{note}'],
  ], { colour: RED }),
  post('staff.raidOff', L, 'Staff log: raid mode ended', 'Posted to staff when raid mode ends.', ['why', 'lasted', 'count', 'invites'], [
    ['standard', 'Standard', '✅ Raid mode is OFF', '**Why:** {why}\nIt was on for {lasted} and dealt with **{count}** in total so far.\n{invites}'],
    ['short', 'Short', '✅ Raid mode off', '{why}. On for {lasted}, {count} dealt with.\n{invites}'],
  ], { colour: GREEN }),
  post('staff.raidMaybe', L, 'Staff log: possible raid', 'Posted to staff when joins pass the limit and the server chose to be alerted only.', ['why'], [
    ['standard', 'Standard', '🚨 Possible raid', '**{why}.**\nRaid mode was not started because you chose to be alerted only. Use `/raidmode on` to start it.'],
    ['short', 'Short', '🚨 Possible raid', '{why}. Use `/raidmode on` if it is real.'],
  ], { colour: RED }),
  post('staff.verifyFailed', L, 'Staff log: wrong code too many times', 'Posted to staff when a member is locked out of verification.', ['user', 'count'], [
    ['standard', 'Standard', '❌ Verification failed', '{user} entered the wrong code **{count}** times and is locked out for 10 minutes.'],
    ['short', 'Short', '❌ Verification failed', '{user}: {count} wrong codes, locked out for 10 minutes.'],
  ], { colour: RED }),
  post('staff.verifyRemoved', L, 'Staff log: unverified member removed', 'Posted to staff when a member is removed for not verifying in time.', ['user', 'id', 'minutes'], [
    ['standard', 'Standard', '👢 Unverified member removed', '**{user}** (`{id}`) did not verify within **{minutes}** minutes.'],
    ['short', 'Short', '👢 Removed', '{user} did not verify in {minutes} minutes.'],
  ], { colour: AMBER }),
  post('staff.verifyRaid', L, 'Staff log: many joins in a minute', 'Posted to staff when many people join in one minute.', ['count', 'limit'], [
    ['standard', 'Standard', '🚨 Possible raid', '**{count}** members joined in the last minute (alert threshold: {limit}). Consider turning on a higher Discord verification level or pausing invites.'],
    ['short', 'Short', '🚨 Possible raid', '{count} joins in a minute (limit {limit}).'],
  ], { colour: RED }),
  post('staff.verifyAge', L, 'Staff log: account too new, needs approval', 'Posted to staff when a member with a very new account tries to verify.', ['user', 'age', 'days'], [
    ['standard', 'Standard', '⏳ Staff approval needed', '{user} tried to verify but their account is **{age}** old (the minimum is **{days}** day(s)).'],
    ['short', 'Short', '⏳ Needs approval', '{user}: account {age} old (minimum {days} day(s)).'],
  ], { colour: AMBER }),

  post('verify.prompt', V, 'The verification message', 'The message with the Verify button. Servers can also change the button text and colour in /setup > Verification.', ['server'], [
    ['standard', 'Standard', 'Verify to join', 'Press **Verify** to get access to **{server}**. It only takes a few seconds.'],
    ['short', 'Short', 'Verify', 'Press the button to get into **{server}**.'],
    ['friendly', 'Friendly', 'One quick step', 'Welcome to **{server}**! Press the button below to prove you are a real person and get in.'],
  ]),
  post('verify.why', V, 'The "Why?" answer', 'Shown to someone who presses Why? on the verification message.', ['server'], [
    ['standard', 'Standard', 'Why verify?', '**{server}** verifies new members to keep out spam accounts and raids.\n\n**Checked:** your account age and public profile, as Discord shows them.\n**Not collected:** your email, IP address or location.\n**Recorded:** when you joined and whether you verified. Server staff can see this.\n\nIf you are stuck, ask a moderator to approve you.'],
    ['short', 'Short', 'Why verify?', '**{server}** checks new accounts to keep spam and raids out. Only what Discord shows about your account is looked at. Stuck? Ask a moderator.'],
  ]),
  post('verify.codeAsk', V, 'The code screen', 'Shown with the picture when a member does the human check.', [], [
    ['standard', 'Standard', 'Enter the code', 'Type the **5 characters** shown in the image. Capital letters do not matter.'],
    ['short', 'Short', 'Enter the code', 'Type the 5 characters in the picture.'],
  ]),

  post('onboarding.prompt', O, 'The onboarding message', 'The message with the Get started button. Every step after it is optional and switched on in /setup > Onboarding.', ['server'], [
    ['standard', 'Standard', 'Welcome to {server}', 'Take a minute to get set up: read the rules, pick your roles and say hello. Press **Get started**.'],
    ['short', 'Short', 'Get started', 'Press **Get started** to finish joining **{server}**.'],
    ['friendly', 'Friendly', 'Glad you are here!', 'A few quick steps and you are all set in **{server}**. Press **Get started** whenever you are ready.'],
  ]),
  post('onboarding.rules', O, 'Step: the rules', 'Shown when a member starts onboarding and the server asks them to accept the rules. {rules} is the rules text the server wrote.', ['server', 'rules'], [
    ['standard', 'Standard', 'The rules of {server}', '{rules}\n\nPress **I accept** to carry on.'],
    ['short', 'Short', 'Rules', '{rules}'],
  ]),
  post('onboarding.roles', O, 'Step: pick your roles', 'Shown when the server lets members pick roles.', ['server'], [
    ['standard', 'Standard', 'Pick your roles', 'Choose the roles you want in **{server}**. You can change them later. Pick none if you like.'],
    ['short', 'Short', 'Roles', 'Pick any roles you want.'],
  ]),
  post('onboarding.intro', O, 'Step: say hello', 'Shown when the server lets members write a short introduction.', ['server'], [
    ['standard', 'Standard', 'Say hello', 'Want to introduce yourself? Press **Write an intro**, or skip it.'],
    ['short', 'Short', 'Intro', 'Introduce yourself, or skip.'],
  ]),
  post('onboarding.introPost', O, 'The introduction post', 'What is posted in the introductions channel. {intro} is what the member wrote.', ['user', 'intro'], [
    ['standard', 'Standard', 'Meet {user}', '{intro}'],
    ['short', 'Short', '{user}', '{intro}'],
  ]),
  say('onboarding.done', O, 'All set', 'Shown when a member finishes onboarding.', ['server'], "You are all set. Welcome to **{server}**!", "All set. Welcome!"),
  say('onboarding.already', O, 'Already done', 'Shown when a member who has finished presses Get started again.', [], 'You have already finished this.', 'Already done.'),
  say('onboarding.notSetUp', O, 'Onboarding is not set up', 'Shown when Get started is pressed in a server that has switched onboarding off.', [], 'Onboarding is not switched on here.', 'Onboarding is off.'),

  say('autorole.gave', AR, 'Auto roles: given', 'A line in the auto roles log channel when roles are given. {why} is a short note in brackets, only when there is one.', ['user', 'role', 'why'], '✅ Gave {role} to {user}{why}.', '✅ {user} got {role}.'),
  say('autorole.waiting', AR, 'Auto roles: waiting', 'A line in the auto roles log channel when a member has to wait for their roles.', ['user', 'role', 'time'], '⏳ {user} gets {role} {time}.', '⏳ {user}: {role} {time}.'),
  say('autorole.skipped', AR, 'Auto roles: skipped', 'A line in the auto roles log channel when a member does not get the roles.', ['user', 'why'], '⏭️ {user} did not get the auto roles: {why}.', '⏭️ {user}: {why}.'),
  say('autorole.failed', AR, 'Auto roles: could not give', 'A line in the auto roles log channel when Discord refused to give the roles.', ['user', 'role'], '⚠️ I could not give {role} to {user}. Check that my role is above it.', '⚠️ Could not give {role} to {user}.'),

  say('event.reminder', E, 'Event reminder', 'Posted before an event starts. {people} mentions those who said Going or Maybe, or pressed Interested, and is empty if nobody did.', ['name', 'time', 'people', 'link'], '⏰ **{name}** starts {time}.\n{people}\n{link}', '⏰ **{name}** {time}.\n{link}'),

  say('event.reminderDm', E, 'Event reminder (direct message)', 'Sent to those who said Going or Maybe, when the server turned direct message reminders on for the event.', ['name', 'time', 'server'], '⏰ **{name}** in **{server}** starts {time}.', '⏰ **{name}** starts {time}.'),
  say('event.rsvpGoing', E, 'Event reply: Going', 'Sent to a member who presses Going.', ['name'], "✅ You are going to **{name}**.", '✅ You are going.'),
  say('event.rsvpMaybe', E, 'Event reply: Maybe', 'Sent to a member who presses Maybe.', ['name'], "❔ You might come to **{name}**.", '❔ Maybe noted.'),
  say('event.rsvpNo', E, "Event reply: Can't go", "Sent to a member who presses Can't go.", ['name'], "❌ Noted, you can't go to **{name}**.", "❌ Noted, you can't go."),
  say('event.rsvpWait', E, 'Event reply: on the waiting list', 'Sent when the event is full and the member is put on the waiting list. {count} is their place in the line.', ['name', 'count'], '⏳ **{name}** is full, so you are on the waiting list (place {count}). You get a place if someone drops out.', '⏳ Full. You are on the waiting list (place {count}).'),
  say('event.rsvpCleared', E, 'Event reply: taken back', 'Sent to a member who presses the same button again and takes their reply back.', ['name'], 'Your reply to **{name}** was taken back.', 'Reply taken back.'),
  say('event.rsvpFull', E, 'Event reply: the event is full', 'Sent when the event is full and there is no waiting list.', ['name', 'limit'], '**{name}** is full ({limit} places).', 'Full ({limit} places).'),
  say('event.rsvpClosed', E, 'Event reply: replies are closed', 'Sent when someone presses a button after replies closed.', ['name'], 'Replies for **{name}** are closed.', 'Replies are closed.'),
  say('event.rsvpNeedRole', E, 'Event reply: a role is needed', 'Sent to someone without the role this event asks for.', ['role'], 'Only members with the {role} role can take part in this event.', 'Needs the {role} role.'),
  say('event.rsvpGone', E, 'Event reply: the event is over', 'Sent when someone presses a button on the post of an event that has ended or was cancelled.', [], 'This event is over.', 'Over.'),
  say('event.promotedDm', E, 'Event: a place opened up (direct message)', 'Sent to the first person on the waiting list when a place opens.', ['name', 'time', 'server'], '🎉 A place opened up for **{name}** in **{server}**, so you are now going. It starts {time}.', '🎉 You are now going to **{name}**.'),
  say('event.cancelledDm', E, 'Event cancelled (direct message)', 'Sent to those who said Going or Maybe when the event is cancelled, if direct message reminders are on for it.', ['name', 'server'], '**{name}** in **{server}** was cancelled.', '**{name}** was cancelled.'),
  say('event.noManage', E, 'Event: staff only', 'Sent to a member who presses Manage on an event post without access.', [], 'Only event staff can do that.', 'Staff only.'),
  say('event.cmdNone', E, '/event list: nothing planned', 'Shown to staff when no events are planned.', [], 'No events planned.', 'Nothing planned.'),
  say('event.cmdNotFound', E, '/event cancel: no such event', 'Shown to staff when the event cannot be found.', [], '⚠️ I could not find that event.', '⚠️ No such event.'),
  say('event.cmdCancelled', E, '/event cancel: done', 'Shown to staff after an event is cancelled.', ['name'], '✅ Cancelled **{name}**.', '✅ Cancelled.'),
  say('event.cmdBadStart', E, '/event create: start not understood', 'Shown to staff when the start time cannot be used.', [], '⚠️ I could not read when it starts. Try `2h`, `1d` or `3d12h`.', '⚠️ Start time not understood.'),
  say('event.cmdNeedChannel', E, '/event create: a channel is needed', 'Shown to staff when a voice or stage event has no channel.', [], '⚠️ Pick the voice or stage channel for this event.', '⚠️ Pick a channel.'),
  say('event.cmdNeedPerm', E, '/event create: missing permission', 'Shown to staff when the bot cannot make events.', [], '⚠️ I need the **Manage Events** permission for that.', '⚠️ Missing Manage Events.'),
  say('event.cmdPlanned', E, '/event create: planned', 'Shown to staff after an event is made. {note} is a warning, only when there is one.', ['name', 'time', 'link', 'note'], '✅ Planned **{name}**, starting in {time}. {link}\n{note}', '✅ Planned **{name}**. {link}\n{note}'),
  say('event.cmdNeedRemindChannel', E, 'A reminder channel is needed', 'Added to the reply when reminders were asked for but no channel is chosen.', [], '⚠️ Reminders need a channel: pick one in `/setup` > Community & voice > Events.', '⚠️ Pick a reminder channel in `/setup` > Community & voice > Events.'),
  say('reply.off', 'Custom replies', 'Custom commands are switched off', 'Shown when someone runs /reply in a server that has custom commands off.', [], '⚠️ Custom commands are switched off here.', '⚠️ Custom commands are off.'),
  say('reply.none', 'Custom replies', 'No custom command with that name', 'Shown when /reply gets a name that does not exist.', [], '⚠️ There is no custom command with that name.', '⚠️ No such command.'),
  say('reply.notHere', 'Custom replies', 'Not allowed here', 'Shown when a custom command is limited to other roles or channels, or is cooling down.', [], '⚠️ You cannot use that here right now.', '⚠️ Not here, not now.'),

  post('tempvoice.card', TV, 'The embed in a new room', 'Posted in the chat of a room made by Join to create. The buttons under it are the creator\'s controls.', ['user'], [
    ['standard', 'Standard', '{user}\'s room', 'This room is yours. Use the buttons to name it, set a limit, lock it or switch its chat on or off.\nIt is deleted when everyone has left.'],
    ['short', 'Short', '{user}\'s room', 'Name it, limit it or lock it with the buttons. It goes when everyone leaves.'],
  ]),
  say('tempvoice.notYours', TV, 'Someone else presses the controls', 'Shown when a member who did not make the room presses its buttons. {user} is the room\'s creator.', ['user'], '⚠️ Only {user} can change this room.', '⚠️ Only {user} can do that.'),
  say('tempvoice.nameBlocked', TV, 'A room name is not allowed', 'Shown when the name a creator typed contains a word the server has blocked.', [], '⚠️ That name is not allowed here. Try another one.', '⚠️ Name not allowed.'),
  say('tempvoice.renameWait', TV, 'Renamed too often', 'Discord lets a channel be renamed twice every ten minutes. Shown when that is used up. {time} is when to try again.', ['time'], '⚠️ Discord only allows two renames every ten minutes. Try again {time}.', '⚠️ Rename again {time}.'),
  say('tempvoice.claimNo', TV, 'The creator is still in the room', 'Shown when someone tries to take over a room whose creator is still in it.', ['user'], '⚠️ {user} is still in this room, so it cannot be taken over.', '⚠️ {user} is still here.'),
  say('tempvoice.claimed', TV, 'A room was taken over', 'Shown in the room when its creator had left and someone else took it over. {user} is the new owner.', ['user'], '✅ {user} now runs this room.', '✅ {user} has it now.'),

  say('feed.video', FD, 'A new YouTube video (link style)', 'The line above the link when a followed channel uploads a video and the feed is set to plain links, so Discord shows the player.', ['label', 'title', 'url'], '**{label}** uploaded a new video:\n{url}', '{label}: {url}'),
  say('feed.short', FD, 'A new YouTube Short (link style)', 'The line above the link when a followed channel posts a Short and the feed is set to plain links.', ['label', 'title', 'url'], '**{label}** posted a new Short:\n{url}', '{label}: {url}'),
  say('feed.link', FD, 'A new Reddit or RSS post (link style)', 'The line above the link when a Reddit or RSS feed is set to plain links.', ['label', 'title', 'url'], '**{label}**: {title}\n{url}', '{label}: {url}'),

  post('join.thanks', SV, 'Thanks for adding the bot', 'Posted in a new server when the bot joins, so its admins know where to start.', ['server'], [
    ['standard', 'Standard', '👋 Thanks for adding POW-Bot!', 'A server admin can set everything up in one place:\n\n**`/setup`**: voice panel, logs, welcome messages, verification, alerts and more, with a checklist and permission checks.\n**`/help`**: what every command does.\n\nMembers need nothing. The voice panel is optional: post it if you want a live place for voice stats.\n\n**Tip:** drag my role near the top of the role list (Server Settings, Roles) and do not block it in channel settings, so I can manage roles and post everywhere I need to.'],
    ['short', 'Short', '👋 Thanks for adding POW-Bot!', 'Admins: run **`/setup`** to get started, and **`/help`** to see the commands. Keep my role near the top of the role list.'],
  ]),

  post('owner.newServer', OW, 'A new server wants the bot', 'Sent to you when a server adds the bot while approval is on.', ['server', 'id', 'members', 'owner'], [
    ['standard', 'Standard', 'A new server wants the bot', '**{server}**\n`{id}` · {members} members · owner {owner}\n\nIt can\'t use the bot until you approve it.'],
    ['short', 'Short', 'New server', '**{server}** · {members} members · owner {owner}'],
  ], { colour: AMBER, serverEditable: false }),
];
