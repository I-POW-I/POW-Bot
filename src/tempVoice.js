/**
 * Join to create: members who join the "hub" voice channel get a voice channel of their own, and are moved into it.
 * The room is deleted as soon as it is empty.
 *
 * The creator runs the room from a card posted in its chat: rename it, set a limit, lock it, switch its chat on or off. When
 * the creator has left and others are still inside, one of them can take the room over. (src/tempVoiceRoom.js handles the buttons.)
 *
 * Saved per server as
 *   tempVoice: { hubId, name, limit, chat, blocked, useAutomod, cooldown, rooms: { <channelId>: <ownerId> } }
 *     name        a ready-made pattern or the server's own, with {user} for the creator and {n} for a running number
 *     chat        'creator' (the creator chooses, starts on) · 'on' (always) · 'off' (never)
 *     blocked     words a room name may not contain (* is a wildcard), on top of the server's AutoMod list when useAutomod is on
 *     cooldown    seconds before the same member can make another room
 * The list of rooms is kept so rooms are still cleaned up after a restart.
 */

const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');
const expiry = require('./expiry');

const MAX_ROOMS = 25;
const NAMES = [["{user}'s room", "{user}'s room"], ["{user}'s lounge", "{user}'s lounge"], ['Room {n}', 'Room 1, Room 2…'], ['🔊 {user}', '🔊 name']];
const LIMITS = [0, 2, 3, 4, 5, 8, 10];
const COOLDOWNS = [0, 8, 15, 30, 60];
const CHAT = { creator: 'The creator decides', on: 'Always on', off: 'Always off' };
const NEEDS = ['ManageChannels', 'MoveMembers', 'ViewChannel', 'Connect'];
const NAME_MAX = 60, WORDS_MAX = 50;
const DEFAULT_COOLDOWN = 8;

const clean = (t) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

/** A pattern the server wrote itself: some text, with {user} and {n} if wanted. */
const validPattern = (name) => typeof name === 'string' && clean(name).length > 0 && clean(name).length <= NAME_MAX && /[^\s{}]/.test(name.replace(/\{(user|n)\}/g, ''));

const settings = (guildId) => {
  const t = getGuildConfig(guildId).tempVoice || {};
  return {
    hubId: t.hubId || null,
    name: NAMES.some(n => n[0] === t.name) || validPattern(t.name) ? clean(t.name) : NAMES[0][0],
    limit: LIMITS.includes(t.limit) ? t.limit : 0,
    chat: CHAT[t.chat] ? t.chat : 'creator',
    blocked: Array.isArray(t.blocked) ? t.blocked.map(clean).filter(Boolean).slice(0, WORDS_MAX) : [],
    useAutomod: t.useAutomod !== false,
    cooldown: COOLDOWNS.includes(t.cooldown) ? t.cooldown : DEFAULT_COOLDOWN,
    rooms: t.rooms || {},
  };
};
const save = (guildId, s) => setGuildConfig(guildId, { tempVoice: { hubId: s.hubId, name: s.name, limit: s.limit, chat: s.chat, blocked: s.blocked, useAutomod: s.useAutomod, cooldown: s.cooldown, rooms: s.rooms } });

/** Put the look settings back to how they start. The hub and the rooms that are open are left alone. */
const reset = (guildId) => { const s = settings(guildId); save(guildId, { hubId: s.hubId, rooms: s.rooms, name: NAMES[0][0], limit: 0, chat: 'creator', blocked: [], useAutomod: true, cooldown: DEFAULT_COOLDOWN }); };
const isDefault = (s) => s.name === NAMES[0][0] && !s.limit && s.chat === 'creator' && !s.blocked.length && s.useAutomod && s.cooldown === DEFAULT_COOLDOWN;

// ── Blocked words ─────────────────────────────────────────────────────────────

const LOOKS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
/** The name with the usual letter swaps undone and everything but letters and numbers removed: "b4d w0rd" becomes "badword". */
const squash = (text) => String(text).toLowerCase().replace(/[013457@$!]/g, c => LOOKS[c]).replace(/[^\p{L}\p{N}]/gu, '');

/** The first blocked word the name contains, or null. Whole words are matched as written; longer words are also found with spaces or symbols between the letters. */
function blockedBy(name, guildId) {
  const s = settings(guildId);
  const words = [...s.blocked];
  if (s.useAutomod) { try { words.push(...(require('./automod').settings(guildId).filters.words.list || [])); } catch { /* no AutoMod list */ } }
  if (!words.length) return null;
  const { hasWord } = require('./automod');
  const flat = squash(name);
  for (const w of words) {
    if (hasWord(name, w) || hasWord(squash(name), w)) return w;
    const plain = squash(w.replace(/\*/g, ''));
    if (plain.length >= 5 && flat.includes(plain)) return w;
  }
  return null;
}

// ── Names ─────────────────────────────────────────────────────────────────────

const recent = new Map();   // user → last creation time, so mashing the hub cannot spam channels
expiry.track('tempVoice.recent', recent, { stale: expiry.olderThan(60 * 60_000) });

function roomName(s, member, guild) {
  const used = new Set(guild.channels.cache.map(c => c.name));
  const safe = (pattern) => {
    const base = clean(pattern.replace(/\{user\}/g, member.displayName)).slice(0, 90);
    return base || 'Room {n}';
  };
  let pattern = s.name;
  // a member whose display name has a blocked word in it does not get it put on a channel
  if (blockedBy(safe(pattern).replace(/\{n\}/g, ''), guild.id)) pattern = 'Room {n}';
  const base = safe(pattern);
  if (!base.includes('{n}')) return base;
  for (let n = 1; n < 100; n++) { const name = base.replace('{n}', n); if (!used.has(name)) return name; }
  return base.replace('{n}', Date.now() % 1000);
}

// ── Renaming: Discord allows two renames of a channel every ten minutes ───────

const RENAME_WINDOW = 10 * 60_000, RENAME_MAX = 2;
const renames = new Map();   // channelId → times of its latest renames
expiry.track('tempVoice.renames', renames, { stale: expiry.olderThan(RENAME_WINDOW + 60_000) });
/** Milliseconds until the room may be renamed again, 0 if it may be renamed now. */
function renameWait(channelId, now = Date.now()) {
  const list = (renames.get(channelId) || []).filter(t => now - t < RENAME_WINDOW);
  return list.length >= RENAME_MAX ? list[0] + RENAME_WINDOW - now : 0;
}
const noteRename = (channelId, now = Date.now()) => renames.set(channelId, [...(renames.get(channelId) || []).filter(t => now - t < RENAME_WINDOW), now]);

// ── The room ──────────────────────────────────────────────────────────────────

/** What is switched for everyone in the room right now. */
function state(channel) {
  const o = channel.permissionOverwrites?.cache.get(channel.guild.id);
  return { locked: !!o?.deny.has(P.Connect), chatOff: !!o?.deny.has(P.SendMessages) };
}

const ownerAllow = [P.MoveMembers, P.Connect, P.ViewChannel, P.SendMessages];

async function postCard(channel, member) {
  const messages = require('./messages');
  const { cardRows } = require('./tempVoiceRoom');
  const embed = messages.embedOf('tempvoice.card', channel.guild.id, { user: member.displayName });
  return channel.send({ embeds: [embed], components: cardRows(channel, settings(channel.guild.id)), allowedMentions: { parse: [] } });
}

async function create(member, hub) {
  const { guild } = member, s = settings(guild.id), me = guild.members.me;
  if (Object.keys(s.rooms).length >= require('./limits').of(guild.id, 'tempRooms')) return null;
  const overwrites = hub.permissionOverwrites.cache.values().map(o => ({ id: o.id, type: o.type, allow: o.allow, deny: o.deny }));
  const channel = await guild.channels.create({
    name: roomName(s, member, guild), type: ChannelType.GuildVoice, parent: hub.parentId || undefined, userLimit: s.limit || undefined, bitrate: Math.min(hub.bitrate || 64000, guild.maximumBitrate),
    permissionOverwrites: [...overwrites,
      { id: me.id, type: 1, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ManageChannels, P.Connect] },
      { id: member.id, type: 1, allow: ownerAllow }],
    reason: `Join to create: ${member.user.tag}`,
  });
  s.rooms[channel.id] = member.id; save(guild.id, s);
  try { await member.voice.setChannel(channel, 'Join to create'); }
  catch { await remove(guild, channel.id); return null; }       // they left before the move: do not leave an empty room behind

  if (s.chat === 'off') await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: false }, { reason: 'Join to create: chat is off' }).catch(() => {});
  // the card is how the creator runs the room; if it cannot be posted they get the channel's own settings instead
  await postCard(channel, member).catch(async (err) => {
    log('WARN', 'Join to create: could not post the room card', { guild: guild.name, err });
    await channel.permissionOverwrites.edit(member.id, { ManageChannels: true }, { reason: 'Join to create: no room card' }).catch(() => {});
  });
  return channel;
}

async function remove(guild, channelId) {
  const s = settings(guild.id);
  delete s.rooms[channelId]; save(guild.id, s);
  renames.delete(channelId);
  const ch = guild.channels.cache.get(channelId);
  if (ch) await ch.delete('Join to create: room is empty').catch(err => log('WARN', 'Could not delete an empty voice room', { guild: guild.name, err }));
}

/** Called for every voice state change. */
async function onVoice(oldState, newState) {
  const guild = newState.guild || oldState.guild, s = settings(guild.id);
  if (!require('./features').on('tempVoice', guild.id)) return;   // switched off by the bot owner
  if (!s.hubId && !Object.keys(s.rooms).length) return;
  try {
    if (oldState.channelId && s.rooms[oldState.channelId] && oldState.channelId !== newState.channelId) {
      const ch = guild.channels.cache.get(oldState.channelId);
      if (!ch || !ch.members.filter(m => !m.user.bot).size) await remove(guild, oldState.channelId);
    }
    if (newState.channelId && newState.channelId === s.hubId && newState.member && !newState.member.user.bot) {
      const last = recent.get(newState.id) || 0;
      if (s.cooldown && Date.now() - last < s.cooldown * 1000) { await newState.disconnect('Join to create: too fast').catch(() => {}); return; }
      recent.set(newState.id, Date.now());
      const me = guild.members.me, hub = newState.channel;
      if (!me?.permissions.has(NEEDS.filter(n => n !== 'ViewChannel' && n !== 'Connect'))) return;
      await create(newState.member, hub);
    }
  } catch (err) { log('WARN', 'Join to create failed', { guild: guild.name, err }); }
}

/** At startup: forget rooms that no longer exist and delete any that are empty. */
async function sweep(client) {
  for (const guild of client.guilds.cache.values()) {
    const s = settings(guild.id);
    for (const id of Object.keys(s.rooms)) {
      const ch = guild.channels.cache.get(id);
      if (!ch) { delete s.rooms[id]; save(guild.id, s); }
      else if (!ch.members.filter(m => !m.user.bot).size) await remove(guild, id);
    }
  }
}

module.exports = {
  NAMES, LIMITS, COOLDOWNS, CHAT, NEEDS, MAX_ROOMS, NAME_MAX, WORDS_MAX, DEFAULT_COOLDOWN,
  settings, save, reset, isDefault, validPattern, blockedBy, squash, renameWait, noteRename, state, create, remove, onVoice, sweep, _recent: recent, _renames: renames,
};
