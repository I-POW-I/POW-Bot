/**
 * AFK: /afk sets a note ("back in an hour"). While it is set, anyone who mentions that member gets a short reply with the note, and
 * the note is removed the next time the member writes in the server. Off until a server switches it on (/setup > AFK).
 * Stored in `afk_status` (server, member, reason, since). The names of who is AFK are also held in memory so a normal message costs no database read.
 */

const { run, selectAll } = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { duration } = require('./duration');
const expiry = require('./expiry');

const MAX_REASON = 100, REPLY_GAP_MS = 60_000, MAX_NAMES = 3;
const known = expiry.track('afk.known', new Map(), { stale: expiry.olderThan(6 * 3_600_000) });   // guild id → { at, set: Map(user id → { reason, since }) }
const lastReply = expiry.track('afk.lastReply', new Map(), { stale: expiry.olderThan(10 * 60_000) });

const isOn = (guildId) => getGuildConfig(guildId).afk?.on === true && require('./features').on('afk', guildId);
const setOn = (guildId, on) => setGuildConfig(guildId, { afk: { ...(getGuildConfig(guildId).afk || {}), on: !!on } });
const clean = (t) => String(t || '').replace(/[\r\n]+/g, ' ').replace(/@(everyone|here)/gi, '@​$1').replace(/<@[!&]?\d+>/g, '').trim().slice(0, MAX_REASON);

async function table(guildId) {
  let t = known.get(guildId);
  if (!t) {
    const rows = await selectAll('SELECT user_id, reason, since FROM afk_status WHERE guild_id = ?', [String(guildId)]);
    t = { at: Date.now(), set: new Map(rows.map(r => [r.user_id, { reason: r.reason || '', since: Number(r.since) }])) };
    known.set(guildId, t);
  }
  t.at = Date.now();
  return t.set;
}

async function setAfk(guildId, userId, reason) {
  const text = clean(reason), since = Date.now();
  await run('INSERT INTO afk_status (guild_id, user_id, reason, since) VALUES (?, ?, ?, ?) ON CONFLICT (guild_id, user_id) DO UPDATE SET reason = excluded.reason, since = excluded.since', [String(guildId), String(userId), text, since]);
  (await table(guildId)).set(String(userId), { reason: text, since });
  return { reason: text, since };
}
async function clearAfk(guildId, userId) {
  await run('DELETE FROM afk_status WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]);
  (await table(guildId)).delete(String(userId));
}
/** Take every note off in one server. Returns how many there were. */
async function clearAll(guildId) {
  const t = await table(guildId), n = t.size;
  await run('DELETE FROM afk_status WHERE guild_id = ?', [String(guildId)]);
  t.clear();
  return n;
}
async function count(guildId) { return (await table(guildId)).size; }

/** A message was sent: welcome back whoever was AFK, and tell people who mention someone AFK. */
async function onMessage(message) {
  if (!message.guild || message.author.bot || !isOn(message.guild.id)) return;
  const t = await table(message.guild.id);
  if (!t.size) return;
  const mine = t.get(message.author.id);
  if (mine) {
    await clearAfk(message.guild.id, message.author.id);
    const note = await message.channel.send({ content: `👋 Welcome back <@${message.author.id}>, I took off your AFK note. You were away for ${duration(Date.now() - mine.since)}.`, allowedMentions: { users: [message.author.id] } }).catch(() => null);
    if (note) setTimeout(() => note.delete().catch(() => {}), 15_000).unref?.();
    return;
  }
  const lines = [];
  for (const user of message.mentions.users.values()) {
    const a = t.get(user.id);
    if (!a || user.bot || user.id === message.author.id) continue;
    const key = `${message.channelId}:${user.id}`;
    if (Date.now() - (lastReply.get(key)?.at || 0) < REPLY_GAP_MS) continue;
    lastReply.set(key, { at: Date.now() });
    lines.push(`💤 **${message.guild.members.cache.get(user.id)?.displayName || user.username}** is AFK${a.reason ? `: ${a.reason}` : ''} · since <t:${Math.floor(a.since / 1000)}:R>`);
    if (lines.length >= MAX_NAMES) break;
  }
  if (lines.length) await message.reply({ content: lines.join('\n'), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
}

module.exports = { MAX_REASON, isOn, setOn, setAfk, clearAfk, clearAll, count, onMessage, clean };
