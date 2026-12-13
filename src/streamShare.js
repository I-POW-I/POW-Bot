/**
 * Screen share time with someone else in the call.
 *
 * Discord's Streaming badge counts the time a person shares their screen while at least one other person is in the call
 * (Discord help centre: "Discord Profile Badges: What Each Badge Means"). A bot cannot see the badge or who is watching,
 * so this counts the same rule from what the bot can see: the member is streaming, and another member (not a bot) is in
 * the same voice channel. It runs from when this version started tracking, so it will not match the badge exactly. Discord's news says the badge needs someone actually watching; Discord does not tell bots who watches a stream, so this counts the time someone else was in the call and is the most the badge could be.
 *
 * The running totals live in memory while a stream is on and are written to the stream session (stream_sessions.shared_ms)
 * when it ends.
 */

const running = new Map();   // guildId_userId → { acc: ms already counted, since: when someone else was last in the call, or null }
const keyOf = (guildId, userId) => `${guildId}_${userId}`;
const othersIn = (channel, userId) => channel.members.filter(m => !m.user.bot && m.id !== userId).size;

/** A member is streaming in this channel: start counting, or move the counter on if the call has changed. */
function sync(member, channel, now = Date.now()) {
  if (!member || !channel?.members) return;
  const key = keyOf(member.guild.id, member.id);
  let s = running.get(key);
  if (!s) { s = { acc: 0, since: null }; running.set(key, s); }
  const others = othersIn(channel, member.id);
  if (others > 0 && s.since === null) s.since = now;
  else if (others === 0 && s.since !== null) { s.acc += now - s.since; s.since = null; }
}

/** Someone joined or left this channel: update everyone who is streaming in it. */
function syncChannel(channel, now = Date.now()) {
  if (!channel?.members) return;
  for (const m of channel.members.values()) if (!m.user.bot && m.voice?.streaming) sync(m, channel, now);
}

/** The stream is over: how long it was shared with someone else, and forget it. */
function finish(guildId, userId, now = Date.now()) {
  const key = keyOf(guildId, userId), s = running.get(key);
  running.delete(key);
  return s ? s.acc + (s.since !== null ? now - s.since : 0) : 0;
}

module.exports = { sync, syncChannel, finish, _running: running };
