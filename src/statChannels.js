/**
 * Stat channels: voice channels whose names show a number, like "Members: 1,204".
 * The admin picks the stat and the wording. The channel is locked (nobody can join it). Names are changed at most
 * every 10 minutes per channel to stay inside Discord's rate limit.
 * Stored in the server config: statChannels: [{ id, stat, template, at }]  (up to 6)
 * "People online" uses the presence intent (privileged: it has to be switched on in the Developer Portal, and a public bot
 * over 100 servers has to be approved for it). Without it the number shows 0.
 * Looks: a ready-made style (plain, with an emoji, in words), or the admin's own wording. Reset goes back to the style.
 */

const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');

const MAX = 6, EVERY_MS = 10 * 60_000;
const online = (g, humansOnly) => g.presences.cache.filter(p => p.status && p.status !== 'offline' && (!humansOnly || !g.members.cache.get(p.userId)?.user.bot)).size;
const STATS = {
  members: { label: 'Members',         emoji: '👥', word: 'members',   template: 'Members: {count}',   value: g => g.memberCount },
  humans:  { label: 'People',          emoji: '🧑', word: 'people',    template: 'People: {count}',    value: g => g.members.cache.filter(m => !m.user.bot).size },
  bots:    { label: 'Bots',            emoji: '🤖', word: 'bots',      template: 'Bots: {count}',      value: g => g.members.cache.filter(m => m.user.bot).size },
  online:  { label: 'People online',   emoji: '🟢', word: 'online',    template: 'Online: {count}',    value: g => online(g, true) },
  voice:   { label: 'In voice now',    emoji: '🔊', word: 'in voice',  template: 'In voice: {count}',  value: g => g.voiceStates.cache.filter(v => v.channelId).size },
  boosts:  { label: 'Boosts',          emoji: '🚀', word: 'boosts',    template: 'Boosts: {count}',    value: g => g.premiumSubscriptionCount || 0 },
  channels:{ label: 'Channels',        emoji: '💬', word: 'channels',  template: 'Channels: {count}',  value: g => g.channels.cache.size },
  roles:   { label: 'Roles',           emoji: '🏷️', word: 'roles',     template: 'Roles: {count}',     value: g => g.roles.cache.size - 1 },
};
/** Ready-made looks for the name. */
const STYLES = { plain: { label: 'Plain', make: (s) => s.template }, emoji: { label: 'With an emoji', make: (s) => `${s.emoji} {count}` }, words: { label: 'In words', make: (s) => `{count} ${s.word}` } };
const templateOf = (row) => row.template || STYLES[row.style]?.make(STATS[row.stat]) || STATS[row.stat].template;
const list = (guildId) => (getGuildConfig(guildId).statChannels || []).filter(Boolean);
const save = (guildId, rows) => setGuildConfig(guildId, { statChannels: rows });
const nameFor = (row, guild) => String(templateOf(row)).replace(/\{count\}/gi, Number(STATS[row.stat].value(guild)).toLocaleString('en-GB')).slice(0, 100);

async function add(guild, stat, existingChannel = null, template = null) {
  if (!STATS[stat]) throw new Error('Pick a stat.');
  if (list(guild.id).length >= MAX) throw new Error(`A server can have ${MAX} stat channels.`);
  let ch = existingChannel;
  if (!ch) {
    if (!guild.members.me.permissions.has(P.ManageChannels)) throw new Error('I need the **Manage Channels** permission to make the channel.');
    ch = await guild.channels.create({ name: 'stats', type: ChannelType.GuildVoice, reason: 'Stat channel', permissionOverwrites: [{ id: guild.id, deny: [P.Connect], allow: [P.ViewChannel] }, { id: guild.members.me.id, allow: [P.ViewChannel, P.Connect, P.ManageChannels] }] });
  }
  const row = { id: ch.id, stat, template: template || null, at: 0 };
  save(guild.id, [...list(guild.id), row]); await refresh(guild, row, true); return ch;
}
const remove = (guildId, channelId) => save(guildId, list(guildId).filter(r => r.id !== channelId));

/** Rename one channel if its text changed and 10 minutes passed. Returns true when it renamed. */
async function refresh(guild, row, force = false, now = Date.now()) {
  const ch = guild.channels.cache.get(row.id); if (!ch) return false;
  const want = nameFor(row, guild); if (ch.name === want || (!force && now - (row.at || 0) < EVERY_MS)) return false;
  try { await ch.setName(want, 'Stat channel'); row.at = now; save(guild.id, list(guild.id).map(r => r.id === row.id ? { ...r, at: now } : r)); return true; }
  catch (err) { log('WARN', 'Stat channel rename failed', { guild: guild.name, err }); return false; }
}
async function tick(client, now = Date.now()) {
  let n = 0;
  for (const guild of client.guilds.cache.values()) { if (!require('./features').on('statChannels', guild.id)) continue; for (const row of list(guild.id)) { if (!guild.channels.cache.has(row.id)) { remove(guild.id, row.id); continue; } if (await refresh(guild, { ...row }, false, now)) n++; } }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 5 * 60_000); timer.unref?.(); };

module.exports = { MAX, EVERY_MS, STATS, STYLES, templateOf, list, add, remove, nameFor, refresh, tick, start };
