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
const expiry = require('./expiry');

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
  const cap = require('./limits').of(guild.id, 'statChannels');
  if (list(guild.id).length >= cap) throw new Error(`A server can have ${cap} stat channels.`);
  let ch = existingChannel;
  if (!ch) {
    if (!guild.members.me.permissions.has(P.ManageChannels)) throw new Error('I need the **Manage Channels** permission to make the channel.');
    ch = await guild.channels.create({ name: 'stats', type: ChannelType.GuildVoice, reason: 'Stat channel', permissionOverwrites: [{ id: guild.id, deny: [P.Connect], allow: [P.ViewChannel] }, { id: guild.members.me.id, allow: [P.ViewChannel, P.Connect, P.ManageChannels] }] });
  }
  const row = { id: ch.id, stat, template: template || null, at: 0 };
  save(guild.id, [...list(guild.id), row]); await refresh(guild, row, true); return ch;
}
const remove = (guildId, channelId) => save(guildId, list(guildId).filter(r => r.id !== channelId));

// Discord lets a channel be renamed twice every 10 minutes. Past that, the request is held in a queue for minutes, which used to
// freeze the /setup page. We count our own renames and leave the rest for the next check (every 5 minutes).
const renames = new Map();   // channelId → [timestamps]
expiry.track('statChannels.renames', renames, { stale: expiry.olderThan(60 * 60_000) });
const recent = (id, now) => { const l = (renames.get(id) || []).filter(t => now - t < EVERY_MS); renames.set(id, l); return l; };
const canRename = (id, now = Date.now()) => recent(id, now).length < 2;

/** Rename one channel if its text changed and 10 minutes passed.
 *  Returns 'renamed', 'same' (already right or not due yet), 'waiting' (Discord's limit, tried again by itself), 'gone' (the channel was deleted, so it is dropped from the list) or 'failed'. */
async function refresh(guild, row, force = false, now = Date.now()) {
  const ch = guild.channels.cache.get(row.id); if (!ch) return 'failed';
  const was = ch.name, want = nameFor(row, guild); if (ch.name === want || (!force && now - (row.at || 0) < EVERY_MS)) return 'same';
  if (!canRename(row.id, now)) return 'waiting';
  recent(row.id, now).push(now);
  try {
    await Promise.race([ch.setName(want, 'Stat channel'), new Promise((_, no) => setTimeout(() => no(new Error('Discord took too long to answer')), 8000))]);
    row.at = now; save(guild.id, list(guild.id).map(r => r.id === row.id ? { ...r, at: now } : r));
    require('./botLog').note(guild, 'autoStat', { title: 'Stat channel renamed', fields: [{ name: 'Channel', value: `<#${ch.id}>` }, { name: 'Was', value: was }, { name: 'Now', value: want }] });
    return 'renamed';
  } catch (err) {
    if (err?.code === 10003) { remove(guild.id, row.id); log('INFO', 'Stat channel was deleted in Discord, dropped from the list', { guild: guild.name }); return 'gone'; }
    log('WARN', 'Stat channel rename failed', { guild: guild.name, err }); return 'failed';
  }
}
async function tick(client, now = Date.now()) {
  let n = 0;   // a server Discord reports as down (guild.available false) is skipped: it has no channel list to compare against
  for (const guild of client.guilds.cache.values()) { if (guild.available === false || !require('./features').on('statChannels', guild.id)) continue; for (const row of list(guild.id)) { if (!guild.channels.cache.has(row.id)) { remove(guild.id, row.id); continue; } if ((await refresh(guild, { ...row }, false, now)) === 'renamed') n++; } }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = require('./jobs').every('statChannels', 5 * 60_000, () => tick(client)); };

module.exports = { canRename, MAX, EVERY_MS, STATS, STYLES, templateOf, list, add, remove, nameFor, refresh, tick, start };
