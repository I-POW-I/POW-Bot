/**
 * Levels: xp from chatting and from time in voice, a level for every member, and roles handed out at the levels a server picks.
 *
 * Stored per member in `member_levels` (xp, messages sent, voice time). Only numbers: what someone wrote is never kept.
 * A server's choices live in its settings under `levels`:
 *   on · xpMin · xpMax · cooldown (seconds between xp from messages) · voiceXp (xp per minute in voice, 0 = off)
 *   announce (here | channel | dm | off) · channelId · text · stack (keep earlier level roles) · ignoreChannels · ignoreRoles
 *   rewards: [{ level, roleId }]   as many as the server likes (the most Discord allows is 250 roles)
 *
 * The maths is the familiar one: getting from level n to n + 1 takes 5n² + 50n + 100 xp.
 */

const { run, selectOne, selectAll } = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const expiry = require('./expiry');
const guard = require('./roleGuard');
const { log } = require('./logger');

const DEFAULTS = { on: false, xpMin: 15, xpMax: 25, cooldown: 60, voiceXp: 5, announce: 'here', channelId: null, cardStyle: 'graphite', cardAccent: null, text: '🎉 {user} reached **level {level}**!', stack: true, ignoreChannels: [], ignoreRoles: [], rewards: [] };
const LIMITS = { xp: [1, 100], cooldown: [5, 3600], voiceXp: [0, 60], text: 300, rewards: 250, ignore: 25, maxLevel: 500, voiceSession: 8 * 3_600_000 };
const ANNOUNCE = {
  here:    { label: 'In the channel they were chatting in', desc: 'A short line right under their message' },
  channel: { label: 'In one channel I pick', desc: 'Every level-up goes to the same channel' },
  dm:      { label: 'In a private message', desc: 'Only they see it (not possible if their messages are closed)' },
  off:     { label: 'Nowhere', desc: 'Levels still count and roles are still given' },
};

const clampInt = (v, [lo, hi], fallback) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; };
const idList = (v, max) => Array.isArray(v) ? [...new Set(v.map(String).filter(x => /^\d{5,25}$/.test(x)))].slice(0, max) : [];

/** A server's level settings, always complete and inside the limits. */
function settings(guildId) {
  const c = getGuildConfig(guildId).levels || {};
  const xpMin = clampInt(c.xpMin, LIMITS.xp, DEFAULTS.xpMin);
  const xpMax = Math.max(xpMin, clampInt(c.xpMax, LIMITS.xp, DEFAULTS.xpMax));
  const rewards = (Array.isArray(c.rewards) ? c.rewards : []).map(r => ({ level: clampInt(r?.level, [1, LIMITS.maxLevel], 0), roleId: String(r?.roleId || '') }))
    .filter(r => r.level && /^\d{5,25}$/.test(r.roleId)).sort((a, b) => a.level - b.level || a.roleId.localeCompare(b.roleId)).slice(0, LIMITS.rewards);
  return {
    on: c.on === true, xpMin, xpMax, cooldown: clampInt(c.cooldown, LIMITS.cooldown, DEFAULTS.cooldown), voiceXp: clampInt(c.voiceXp, LIMITS.voiceXp, DEFAULTS.voiceXp),
    announce: ANNOUNCE[c.announce] ? c.announce : DEFAULTS.announce, channelId: /^\d{5,25}$/.test(String(c.channelId || '')) ? String(c.channelId) : null,
    text: String(c.text || '').trim().slice(0, LIMITS.text) || DEFAULTS.text, stack: c.stack !== false,
    cardStyle: ['graphite', 'midnight', 'aurora', 'sunset'].includes(c.cardStyle) ? c.cardStyle : DEFAULTS.cardStyle, cardAccent: /^#[0-9a-f]{6}$/i.test(String(c.cardAccent || '')) ? String(c.cardAccent).toUpperCase() : null,
    ignoreChannels: idList(c.ignoreChannels, LIMITS.ignore), ignoreRoles: idList(c.ignoreRoles, LIMITS.ignore), rewards,
  };
}
function save(guildId, patch) { setGuildConfig(guildId, { levels: { ...(getGuildConfig(guildId).levels || {}), ...patch } }); }

// ── the maths ────────────────────────────────────────────────────────────────────────────────────────

/** xp needed to go from `level` to the next one */
const stepXp = (level) => 5 * level * level + 50 * level + 100;
/** total xp a member needs to be at the start of `level` */
function xpAt(level) { let t = 0; for (let n = 0; n < level; n++) t += stepXp(n); return t; }
/** the level, and how far into it, for an amount of xp */
function levelOf(xp) {
  let level = 0, left = Math.max(0, Math.floor(xp));
  while (left >= stepXp(level) && level < LIMITS.maxLevel) { left -= stepXp(level); level++; }
  return { level, into: left, need: stepXp(level), total: Math.max(0, Math.floor(xp)) };
}

// ── members ──────────────────────────────────────────────────────────────────────────────────────────

async function get(guildId, userId) {
  const r = await selectOne('SELECT xp, msgs, voice_ms FROM member_levels WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]);
  return { xp: Number(r?.xp || 0), msgs: Number(r?.msgs || 0), voiceMs: Number(r?.voice_ms || 0) };
}

/** 1 for the member with the most xp. Null if they have none. */
async function rankOf(guildId, userId) {
  const me = await get(guildId, userId);
  if (me.xp <= 0) return null;
  const ahead = await selectOne('SELECT COUNT(*) AS n FROM member_levels WHERE guild_id = ? AND xp > ?', [String(guildId), me.xp]);
  return Number(ahead?.n || 0) + 1;
}

async function top(guildId, limit = 10, offset = 0) {
  return (await selectAll('SELECT user_id, xp, msgs, voice_ms FROM member_levels WHERE guild_id = ? AND xp > 0 ORDER BY xp DESC, user_id LIMIT ? OFFSET ?', [String(guildId), limit, offset]))
    .map(r => ({ id: r.user_id, xp: Number(r.xp), msgs: Number(r.msgs), voiceMs: Number(r.voice_ms) }));
}
async function count(guildId) { return Number((await selectOne('SELECT COUNT(*) AS n FROM member_levels WHERE guild_id = ? AND xp > 0', [String(guildId)]))?.n || 0); }

async function add(guildId, userId, { xp = 0, msgs = 0, voiceMs = 0, at = 0 }) {
  await run('INSERT INTO member_levels (guild_id, user_id, xp, msgs, voice_ms, last_xp_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (guild_id, user_id) DO UPDATE SET xp = member_levels.xp + excluded.xp, msgs = member_levels.msgs + excluded.msgs, voice_ms = member_levels.voice_ms + excluded.voice_ms, last_xp_at = excluded.last_xp_at',
    [String(guildId), String(userId), xp, msgs, voiceMs, at]);
}
/** Set a member's xp to an exact number (staff). Returns the new level. */
async function setXp(guildId, userId, xp) {
  const value = Math.max(0, Math.min(Math.floor(xp), xpAt(LIMITS.maxLevel)));
  await run('INSERT INTO member_levels (guild_id, user_id, xp, msgs, voice_ms, last_xp_at) VALUES (?, ?, ?, 0, 0, 0) ON CONFLICT (guild_id, user_id) DO UPDATE SET xp = excluded.xp', [String(guildId), String(userId), value]);
  return levelOf(value);
}
async function resetMember(guildId, userId) { await run('DELETE FROM member_levels WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]); }
async function resetAll(guildId) { await run('DELETE FROM member_levels WHERE guild_id = ?', [String(guildId)]); }

// ── level roles ──────────────────────────────────────────────────────────────────────────────────────

/** The roles a member at this level should have: every reward up to the level, or only the highest when earlier ones are not kept. */
function rolesFor(s, level) {
  const earned = s.rewards.filter(r => r.level <= level);
  if (!earned.length) return [];
  if (s.stack) return [...new Set(earned.map(r => r.roleId))];
  const best = earned[earned.length - 1].level;
  return [...new Set(earned.filter(r => r.level === best).map(r => r.roleId))];
}

/** Give a member the roles their level earns (and, when earlier roles are not kept, take the lower ones away). */
async function syncMember(guild, member, level, s = settings(guild.id)) {
  if (!s.rewards.length || !guild.members.me?.permissions.has('ManageRoles')) return { added: [], removed: [] };
  const want = new Set(rolesFor(s, level)), all = new Set(s.rewards.map(r => r.roleId)), added = [], removed = [];
  for (const id of want) {
    const role = guild.roles.cache.get(id);
    if (!role || member.roles.cache.has(id) || guard.refusal(guild, role)) continue;
    try { await member.roles.add(role, `Level ${level}`); added.push(role); require('./botLog').note(guild, 'useRoles', { user: member.user, member, title: 'Level role given', fields: [{ name: 'Role', value: `<@&${role.id}>` }, { name: 'Level', value: String(level) }] }); } catch (err) { log('WARN', 'Could not give a level role', { guild: guild.name, role: role.name, err }); }
  }
  if (!s.stack) for (const id of all) {
    const role = guild.roles.cache.get(id);
    if (!want.has(id) && role && member.roles.cache.has(id) && role.editable) { try { await member.roles.remove(role, `Level ${level}: a higher level role replaces it`); removed.push(role); } catch { /* left as it is */ } }
  }
  return { added, removed };
}

/** Give every member who has xp the roles their level earns. Returns how many got something. */
async function syncAll(guild) {
  const s = settings(guild.id); let changed = 0;
  if (!s.rewards.length) return changed;
  const rows = await selectAll('SELECT user_id, xp FROM member_levels WHERE guild_id = ? AND xp > 0', [guild.id]);
  for (const r of rows) {
    const member = guild.members.cache.get(r.user_id) || await guild.members.fetch(r.user_id).catch(() => null);
    if (!member || member.user.bot) continue;
    const res = await syncMember(guild, member, levelOf(Number(r.xp)).level, s);
    if (res.added.length || res.removed.length) changed++;
  }
  return changed;
}

/** Problems with the level roles that stop the bot giving them, as plain sentences. */
function rewardProblems(guild, s = settings(guild.id)) {
  const out = [];
  if (s.rewards.length && !guild.members.me?.permissions.has('ManageRoles')) out.push('I need the **Manage Roles** permission to give level roles.');
  for (const r of s.rewards) {
    const role = guild.roles.cache.get(r.roleId);
    if (!role) { out.push(`The role for level ${r.level} was deleted. Remove it from the list.`); continue; }
    const why = guard.refusal(guild, role); if (why) out.push(`Level ${r.level}: ${why}`);
  }
  return out;
}

// ── earning xp ───────────────────────────────────────────────────────────────────────────────────────

const lastAward = expiry.track('levels.lastAward', new Map(), { stale: expiry.olderThan(3_600_000) });
const text = (s, vars) => s.text.replace(/\{(user|mention|level|server)\}/g, (_, k) => vars[k]);

async function levelUp(guild, member, level, s, channel = null) {
  try { await syncMember(guild, member, level, s); } catch (err) { log('WARN', 'Level roles failed', { guild: guild.name, err }); }
  if (s.announce === 'off') return;
  const vars = { user: member.displayName, mention: `<@${member.id}>`, level: String(level), server: guild.name };
  const body = text(s, vars), allowed = { users: [member.id] };
  try {
    if (s.announce === 'dm') await member.send({ content: `${body}\n-# ${guild.name}` });
    else {
      const target = s.announce === 'channel' || !channel ? guild.channels.cache.get(s.channelId) : channel;   // a level reached in voice goes to the channel picked, if there is one
      if (target?.isTextBased?.() && target.permissionsFor(guild.members.me)?.has(['ViewChannel', 'SendMessages'])) await target.send({ content: body, allowedMentions: allowed });
    }
  } catch { /* closed messages or a missing permission: the level still counts */ }
}

/** A message was sent. Gives xp when the server uses levels and the member is out of cooldown. */
async function onMessage(message) {
  const guild = message.guild, member = message.member;
  if (!guild || !member || message.author.bot || message.webhookId || message.system) return;
  const s = settings(guild.id);
  if (!s.on || !require('./features').on('levels', guild.id)) return;
  if (s.ignoreChannels.includes(message.channelId) || (message.channel.parentId && s.ignoreChannels.includes(message.channel.parentId))) return;
  if (s.ignoreRoles.some(id => member.roles.cache.has(id))) return;
  if (!/\S/.test(message.content || '') && !message.attachments.size) return;
  const key = `${guild.id}:${message.author.id}`, now = Date.now();
  if (now - (lastAward.get(key)?.at || 0) < s.cooldown * 1000) return;
  lastAward.set(key, { at: now });
  const gain = s.xpMin + Math.floor(Math.random() * (s.xpMax - s.xpMin + 1));
  const before = await get(guild.id, message.author.id);
  await add(guild.id, message.author.id, { xp: gain, msgs: 1, at: now });
  const was = levelOf(before.xp).level, is = levelOf(before.xp + gain).level;
  if (is > was) await levelUp(guild, member, is, s, message.channel);
  else if (s.rewards.length && Math.random() < 0.05) await syncMember(guild, member, is, s).catch(() => {});   // now and then, put back a level role that was taken away
}

/** A voice session ended (see database.endSession). */
async function onVoice(guildId, userId, ms, channelId) {
  if (!(ms > 0)) return;
  const s = settings(guildId);
  if (!s.on || !require('./features').on('levels', guildId)) return;
  const client = require('./client'), guild = client.guilds?.cache.get(String(guildId));
  if (!guild) return;
  if (channelId && (channelId === guild.afkChannelId || s.ignoreChannels.includes(channelId))) return;
  const member = guild.members.cache.get(String(userId)) || await guild.members.fetch(String(userId)).catch(() => null);
  if (!member || member.user.bot || s.ignoreRoles.some(id => member.roles.cache.has(id))) return;
  const counted = Math.min(ms, LIMITS.voiceSession), gain = Math.floor(counted / 60_000 * s.voiceXp);
  const before = await get(guildId, userId);
  await add(guildId, userId, { xp: gain, voiceMs: counted });
  const was = levelOf(before.xp).level, is = levelOf(before.xp + gain).level;
  if (is > was) await levelUp(guild, member, is, s, null);
}

module.exports = {
  DEFAULTS, LIMITS, ANNOUNCE, settings, save, stepXp, xpAt, levelOf, get, rankOf, top, count, add, setXp, resetMember, resetAll,
  rolesFor, syncMember, syncAll, rewardProblems, onMessage, onVoice, levelUp,
};
