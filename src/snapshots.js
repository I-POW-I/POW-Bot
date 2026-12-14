/**
 * Snapshots: a saved copy of a server's roles, channels and permission overwrites.
 * Taken on a schedule while anti-nuke is on, by hand with /snapshot take, and before a restore or lockdown.
 * Restoring adds back what is missing (roles and channels by name); it never deletes or edits what is there.
 * Eight are kept per server, the oldest is dropped. Snapshots taken "Before" something risky (an attack, a lockdown) are
 * protected: the newest three of them and the newest ordinary one are never the ones dropped.
 * While an attack is going on, scheduled snapshots pause (hold) so a good snapshot is not pushed out by a damaged one.
 */

const { ChannelType } = require('discord.js');
const database = require('./database');
const { log } = require('./logger');

const KEEP = 8;
const THREADS = new Set([ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread]);

/** The part of a server worth saving. */
function capture(guild) {
  const roles = [...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id)
    .map(r => ({ id: r.id, name: r.name, colour: r.color ?? r.colour ?? 0, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: String(r.permissions?.bitfield ?? 0n), position: r.position }));
  const channels = [...guild.channels.cache.values()].filter(c => !THREADS.has(c.type))
    .map(c => ({ id: c.id, name: c.name, type: c.type, parent: c.parentId || null, position: c.rawPosition ?? c.position ?? 0, topic: c.topic || null, nsfw: !!c.nsfw, slow: c.rateLimitPerUser || 0, bitrate: c.bitrate || null, limit: c.userLimit || null, tags: c.type === ChannelType.GuildForum ? [...(c.availableTags || [])].map(t => ({ name: t.name, emoji: t.emoji?.name || null, moderated: !!t.moderated })) : undefined,
      overwrites: [...(c.permissionOverwrites?.cache?.values() || [])].map(o => ({ id: o.id, type: o.type, allow: String(o.allow.bitfield), deny: String(o.deny.bitfield) })) }));
  return { roles, channels };
}

async function take(guild, reason = 'Scheduled') {
  const data = capture(guild), now = Date.now();
  await database.run('INSERT INTO snapshots (guild_id, taken_at, reason, data) VALUES (?, ?, ?, ?)', [guild.id, now, reason, JSON.stringify(data)]);
  const rows = await database.selectAll('SELECT id, reason FROM snapshots WHERE guild_id = ? ORDER BY taken_at DESC, id DESC', [guild.id]);
  const keep = new Set(), before = (r) => /^Before/.test(r.reason || '');
  rows.filter(before).slice(0, 3).forEach(r => keep.add(r.id));
  const ordinary = rows.find(r => !before(r)); if (ordinary) keep.add(ordinary.id);
  let over = rows.length - KEEP;
  for (const r of [...rows].reverse()) { if (over <= 0) break; if (keep.has(r.id)) continue; await database.run('DELETE FROM snapshots WHERE id = ?', [r.id]); over--; }
  return { at: now, reason, roles: data.roles.length, channels: data.channels.length };
}
/** Saved snapshots of a server, newest first. Reading a snapshot's contents is slow, so the role and channel counts are only worked out when asked for. */
async function list(guildId, { counts = true } = {}) {
  const rows = await database.selectAll(`SELECT id, taken_at, reason${counts ? ', data' : ''} FROM snapshots WHERE guild_id = ? ORDER BY taken_at DESC, id DESC`, [String(guildId)]);
  return rows.map(r => {
    let d = { roles: [], channels: [] };
    if (counts) { try { d = JSON.parse(r.data); } catch { /* a damaged copy still shows in the list, with no counts */ } }
    return { id: r.id, at: Number(r.taken_at), reason: r.reason, roles: d.roles?.length || 0, channels: d.channels?.length || 0 };
  });
}
/** When the newest snapshot was taken, or null. A single small query: the schedule asks this for every server every 30 minutes. */
async function latestAt(guildId) {
  const row = await database.selectOne('SELECT MAX(taken_at) AS at FROM snapshots WHERE guild_id = ?', [String(guildId)]);
  return row?.at == null ? null : Number(row.at);
}
async function get(guildId, id = null) {
  const row = id ? await database.selectOne('SELECT * FROM snapshots WHERE id = ? AND guild_id = ?', [id, String(guildId)])
    : await database.selectOne('SELECT * FROM snapshots WHERE guild_id = ? ORDER BY taken_at DESC, id DESC LIMIT 1', [String(guildId)]);
  return row ? { id: row.id, at: Number(row.taken_at), reason: row.reason, ...JSON.parse(row.data) } : null;
}

/** What a snapshot has that the server no longer does. */
function missing(guild, snap) {
  const have = new Set([...guild.roles.cache.values()].map(r => r.name)), haveCh = new Set([...guild.channels.cache.values()].map(c => `${c.type}:${c.name}`));
  return { roles: snap.roles.filter(r => !guild.roles.cache.has(r.id) && !have.has(r.name)), channels: snap.channels.filter(c => !guild.channels.cache.has(c.id) && !haveCh.has(`${c.type}:${c.name}`)) };
}

/** Add back what is missing. Returns { roles, channels, failed }. */
async function restore(guild, snap, { roles = true, channels = true, reason = 'Restored from a snapshot' } = {}) {
  const gone = missing(guild, snap), made = { roles: 0, channels: 0, failed: 0 }, map = new Map();
  if (roles) for (const r of gone.roles.sort((a, b) => a.position - b.position)) {
    try { const n = await guild.roles.create({ name: r.name, colors: { primaryColor: r.colour }, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions), reason }); map.set(r.id, n.id); made.roles++; }
    catch (err) { made.failed++; log('WARN', 'Snapshot: could not restore a role', { guild: guild.name, err }); }
  }
  const idOf = (id) => map.get(id) || id;
  const order = [...gone.channels].sort((a, b) => (a.type === ChannelType.GuildCategory ? 0 : 1) - (b.type === ChannelType.GuildCategory ? 0 : 1) || a.position - b.position);
  if (channels) for (const c of order) {
    try {
      const parent = c.parent ? (guild.channels.cache.has(c.parent) ? c.parent : map.get(c.parent) || null) : null;
      const overwrites = c.overwrites.filter(o => o.type !== 0 || guild.roles.cache.has(idOf(o.id)) || o.id === guild.id).map(o => ({ id: idOf(o.id), type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
      const n = await guild.channels.create({ name: c.name, type: c.type, parent, topic: c.topic || undefined, nsfw: c.nsfw, rateLimitPerUser: c.slow || undefined, bitrate: c.bitrate || undefined, userLimit: c.limit || undefined, availableTags: c.type === ChannelType.GuildForum && c.tags?.length ? c.tags.map(t => ({ name: t.name, moderated: !!t.moderated, emoji: t.emoji ? { id: null, name: t.emoji } : null })) : undefined, permissionOverwrites: overwrites, reason });
      map.set(c.id, n.id); made.channels++;
    } catch (err) { made.failed++; log('WARN', 'Snapshot: could not restore a channel', { guild: guild.name, err }); }
  }
  made.map = map;
  return made;
}

/** Pause scheduled snapshots until a time (used while an attack is going on). */
const hold = (guildId, untilMs) => require('./guildConfig').setGuildConfig(guildId, { snapshotHoldUntil: untilMs });
const isHeld = (guildId, now = Date.now()) => (require('./guildConfig').getGuildConfig(guildId).snapshotHoldUntil || 0) > now;

/** The snapshots to put back from after an attack that began at `at`: the "first sign" one, then the newest from before it. */
async function forIncident(guildId, at) {
  const all = await list(guildId, { counts: false }); if (!all.length) return [];
  if (!at) return [await get(guildId, all[0].id)];
  const first = all.filter(r => /^Before incident/.test(r.reason) && r.at >= at - 1000).sort((a, b) => a.at - b.at)[0];
  const earlier = all.find(r => r.at < at - 1000 && !/^Before incident/.test(r.reason));
  const ids = [first, earlier].filter(Boolean).map(r => r.id);
  return Promise.all((ids.length ? ids : [all[0].id]).map(id => get(guildId, id)));
}

const MS_DAY = 86_400_000;
/** Scheduled snapshots for servers that turned them on. */
async function tick(client, now = Date.now()) {
  const { getGuildConfig } = require('./guildConfig'); let n = 0;
  for (const guild of client.guilds.cache.values()) {
    const c = getGuildConfig(guild.id); if (!c.snapshotsOn || isHeld(guild.id, now)) continue;
    const last = await latestAt(guild.id);
    if (last == null || now - last >= (c.snapshotHours || 24) * 3_600_000) { await take(guild, 'Scheduled').catch(err => log('WARN', 'Snapshot failed', { guild: guild.name, err })); n++; }
  }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 30 * 60_000); timer.unref?.(); setTimeout(() => tick(client).catch(() => {}), 60_000).unref?.(); };

module.exports = { KEEP, MS_DAY, hold, isHeld, forIncident, capture, take, list, latestAt, get, missing, restore, tick, start };
