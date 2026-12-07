/**
 * Anti-nuke: stop someone with powerful permissions from wrecking a server in a hurry.
 *
 *   Basic   counts deletions: channels, roles, bans, kicks
 *   Full    also counts creations, webhooks, bot adds and mass role changes
 * Each action has a limit per minute. Going over it triggers the chosen response against that person (take away their
 * powerful roles, kick, ban, or only alert), then optionally puts back what was deleted from the latest snapshot.
 * Trusted people and the server owner are never acted on. A panic lockdown stops everyone from talking in every channel.
 * Settings live in the server config: nuke* keys.
 *
 * Snapshots around an attack: the first time someone deletes a channel or role, a snapshot is taken straight away (the server
 * is still almost whole), scheduled snapshots pause for a while so a good one is never pushed out, and the put-back uses the
 * snapshots from before the attack began.
 */

const { AuditLogEvent: A, PermissionFlagsBits: P, ChannelType } = require('discord.js');
const { getGuildConfig, setGuildConfig, getLogChannel } = require('./guildConfig');
const snapshots = require('./snapshots');
const { log } = require('./logger');
const messages = require('./messages');
const expiry = require('./expiry');

const WINDOW_MS = 60_000;
const BUCKETS = {
  channelDelete: { label: 'Channels deleted',  level: 'basic', limit: 3, actions: [A.ChannelDelete] },
  roleDelete:    { label: 'Roles deleted',     level: 'basic', limit: 3, actions: [A.RoleDelete] },
  ban:           { label: 'Members banned',    level: 'basic', limit: 4, actions: [A.MemberBanAdd] },
  kick:          { label: 'Members kicked',    level: 'basic', limit: 4, actions: [A.MemberKick] },
  channelCreate: { label: 'Channels created',  level: 'full',  limit: 6, actions: [A.ChannelCreate] },
  roleCreate:    { label: 'Roles created',     level: 'full',  limit: 6, actions: [A.RoleCreate] },
  webhook:       { label: 'Webhooks made',     level: 'full',  limit: 3, actions: [A.WebhookCreate] },
  botAdd:        { label: 'Bots added',        level: 'full',  limit: 2, actions: [A.BotAdd] },
  roleGrant:     { label: 'Role changes on members', level: 'full', limit: 12, actions: [A.MemberRoleUpdate] },
};
const RESPONSES = {
  strip: { label: 'Take away their powerful roles', desc: 'Removes roles that have dangerous permissions from that person' },
  kick:  { label: 'Kick them',                      desc: 'Removes them from the server' },
  ban:   { label: 'Ban them',                       desc: 'Removes them for good' },
  alert: { label: 'Only alert',                     desc: 'Tells staff and the server owner, does nothing else' },
};
const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageWebhooks, P.MentionEveryone];

function settings(guildId) {
  const c = getGuildConfig(guildId);
  return {
    enabled: c.nukeEnabled === true, level: c.nukeLevel === 'full' ? 'full' : 'basic', response: RESPONSES[c.nukeResponse] ? c.nukeResponse : 'strip',
    restore: c.nukeRestore !== false, trusted: Array.isArray(c.nukeTrusted) ? c.nukeTrusted : [], limits: { ...Object.fromEntries(Object.entries(BUCKETS).map(([k, b]) => [k, b.limit])), ...(c.nukeLimits || {}) },
    snapshots: c.snapshotsOn === true, snapshotHours: c.snapshotHours || 24, snapFirst: c.nukeSnapFirst !== false,
  };
}
const save = (guildId, patch) => setGuildConfig(guildId, patch);
const bucketOf = (action) => Object.entries(BUCKETS).find(([, b]) => b.actions.includes(action))?.[0] || null;

const FIRST_SIGN = ['channelDelete', 'roleDelete'];   // the actions a snapshot can put back
const HOLD_MS = 45 * 60_000, INCIDENT_MS = 60 * 60_000;
const incidents = new Map();                          // guild id → { at }: when the current attack began

/** The first sign of an attack: save the server as it is now and keep scheduled snapshots from pushing good ones out. */
async function firstSign(guild, now) {
  const cur = incidents.get(guild.id);
  if (cur && now - cur.at < INCIDENT_MS) return false;
  incidents.set(guild.id, { at: now });
  snapshots.hold(guild.id, now + HOLD_MS);
  await snapshots.take(guild, 'Before incident (first sign)').catch(err => log('WARN', 'Anti-nuke: first-sign snapshot failed', { guild: guild.name, err }));
  return true;
}

const hits = new Map();   // guild:user:bucket → timestamps
const alerted = new Map();
expiry.track('antinuke.alerted', alerted, { stale: expiry.olderThan(10 * 60_000) });
expiry.track('antinuke.incidents', incidents, { stale: expiry.olderThan(24 * 3_600_000) });
function count(guildId, userId, bucket, now = Date.now()) {
  const key = `${guildId}:${userId}:${bucket}`, list = (hits.get(key) || []).filter(t => now - t < WINDOW_MS); list.push(now); hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(t => now - t < WINDOW_MS)) hits.delete(k);
  return list.length;
}

/** Called for every audit log entry. Returns what it did, or null. */
async function onEntry(entry, guild, now = Date.now()) {
  const s = settings(guild.id); if (!s.enabled) return null;
  const bucket = bucketOf(entry.action); if (!bucket) return null;
  if (BUCKETS[bucket].level === 'full' && s.level !== 'full') return null;
  const id = entry.executorId || entry.executor?.id; if (!id || id === guild.client.user.id || id === guild.ownerId || s.trusted.includes(id)) return null;
  const n = count(guild.id, id, bucket, now);
  if (n === 1 && s.snapFirst && FIRST_SIGN.includes(bucket)) await firstSign(guild, now);
  if (n < s.limits[bucket]) return null;
  if (now - (alerted.get(`${guild.id}:${id}`) || 0) < WINDOW_MS) return null;   // one response per person per minute
  alerted.set(`${guild.id}:${id}`, now);
  return respond(guild, id, bucket, n, s);
}

/** Roles with a dangerous permission are taken away from `member`. Returns how many. */
async function strip(member) {
  const bad = member.roles.cache.filter(r => r.id !== member.guild.id && !r.managed && DANGEROUS.some(p => r.permissions.has(p)));
  if (!bad.size) return 0;
  await member.roles.remove([...bad.keys()], 'Anti-nuke: limit passed');
  return bad.size;
}

async function respond(guild, userId, bucket, n, s) {
  const result = { userId, bucket, n, response: s.response, did: '', restored: null };
  try {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (s.response === 'strip') { const k = member ? await strip(member).catch(() => 0) : 0; result.did = k ? `took away ${k} powerful role${k === 1 ? '' : 's'}` : 'could not take roles away (nothing to take, or my role is lower)'; }
    else if (s.response === 'kick') { result.did = member && member.kickable ? (await member.kick('Anti-nuke: limit passed'), 'kicked them') : 'could not kick them'; }
    else if (s.response === 'ban') { await guild.members.ban(userId, { reason: 'Anti-nuke: limit passed' }).then(() => { result.did = 'banned them'; }).catch(() => { result.did = 'could not ban them'; }); }
    else result.did = 'only alerted';
    if (s.restore && s.response !== 'alert') {
      const total = { roles: 0, channels: 0, failed: 0 }, snaps = await snapshots.forIncident(guild.id, incidents.get(guild.id)?.at || null);
      for (const snap of snaps) { const r = await snapshots.restore(guild, snap); total.roles += r.roles; total.channels += r.channels; total.failed += r.failed; }
      if (snaps.length) result.restored = total;
    }
  } catch (err) { result.did = `failed: ${err.message}`; log('WARN', 'Anti-nuke response failed', { guild: guild.name, err }); }
  await alert(guild, result);
  return result;
}

async function alert(guild, r) {
  const restored = r.restored ? `Put back from the latest snapshot: ${r.restored.roles} role${r.restored.roles === 1 ? '' : 's'}, ${r.restored.channels} channel${r.restored.channels === 1 ? '' : 's'}${r.restored.failed ? `, ${r.restored.failed} failed` : ''}.` : '';
  const embed = messages.embedOf('antinuke.alert', guild.id, { user: `<@${r.userId}>`, count: r.n, what: BUCKETS[r.bucket].label.toLowerCase(), limit: settings(guild.id).limits[r.bucket], did: r.did, restored }).setTimestamp();
  const logs = require('./logs');   // a kind in Logs > Bot protection. The server owner is still messaged below, whatever the switch says
  const chId = logs.dest(guild, 'botNuke') || (logs.enabled(guild.id, 'botNuke') ? getLogChannel(guild.id, 'server') : null), ch = chId ? guild.channels.cache.get(chId) : null;
  if (ch?.isTextBased()) await ch.send({ embeds: [embed] }).catch(() => {});
  const owner = await guild.fetchOwner().catch(() => null); if (owner) await owner.send({ embeds: [embed] }).catch(() => {});
}

// ── Panic lockdown ────────────────────────────────────────────────────────────

const TEXT = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
const isLocked = (guildId) => !!getGuildConfig(guildId).lockdown;
/** Stop @everyone from sending messages (and speaking) in every channel. Remembers what each channel had. */
async function lockdown(guild, by) {
  if (isLocked(guild.id)) return { ok: false, text: messages.plain('lockdown.already', guild.id, {}) };
  await snapshots.take(guild, 'Before lockdown').catch(() => {});
  const prev = {}; let done = 0, failed = 0;
  for (const c of guild.channels.cache.values()) {
    if (!TEXT.has(c.type) || !c.permissionOverwrites) continue;
    const cur = c.permissionOverwrites.cache.get(guild.id), was = cur?.allow.has(P.SendMessages) ? true : cur?.deny.has(P.SendMessages) ? false : null;
    try { await c.permissionOverwrites.edit(guild.id, { SendMessages: false, Speak: c.isVoiceBased?.() ? false : undefined }, { reason: `Lockdown by ${by?.tag || by?.username || 'staff'}` }); prev[c.id] = was; done++; } catch { failed++; }
  }
  setGuildConfig(guild.id, { lockdown: { at: Date.now(), by: by?.id || null, prev } });
  return { ok: true, done, failed };
}
async function unlock(guild, by) {
  const l = getGuildConfig(guild.id).lockdown; if (!l) return { ok: false, text: messages.plain('lockdown.notOn', guild.id, {}) };
  let done = 0, failed = 0;
  for (const [id, was] of Object.entries(l.prev || {})) {
    const c = guild.channels.cache.get(id); if (!c) continue;
    try { await c.permissionOverwrites.edit(guild.id, { SendMessages: was }, { reason: `Lockdown ended by ${by?.tag || by?.username || 'staff'}` }); done++; } catch { failed++; }
  }
  setGuildConfig(guild.id, { lockdown: null });
  return { ok: true, done, failed };
}

module.exports = { FIRST_SIGN, incidents, firstSign, WINDOW_MS, BUCKETS, RESPONSES, DANGEROUS, settings, save, bucketOf, count, onEntry, strip, respond, lockdown, unlock, isLocked };
