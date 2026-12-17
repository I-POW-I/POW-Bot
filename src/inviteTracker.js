/**
 * Invite tracking: who invited whom.
 *
 * How it works: the bot keeps a copy of each server's invite links and how often each was used. When someone joins, it looks at the
 * links again and sees which one went up by one. A link that ran out of uses and vanished, and the server's vanity link, are
 * recognised too. A join it cannot place is recorded as "unknown" and counted for nobody.
 */

const { EmbedBuilder, ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const database = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const { log } = require('./logger');
const expiry = require('./expiry');

const DAY = 86_400_000, MIN = 60_000;
const BLUE = 0x5865F2, GREEN = 0x57F287, AMBER = 0xFEE75C, GREY = 0x95A5A6;
const MAX_TIERS = 8, TOP = 10;
const PERIODS = { all: { label: 'All time', ms: null }, week: { label: 'Last 7 days', ms: 7 * DAY }, month: { label: 'Last 30 days', ms: 30 * DAY } };
const AGE_CHOICES = [0, 1, 3, 7, 14, 30], QUICK_CHOICES = [0, 1, 5, 10, 30, 60];
const FARM_JOINS = [3, 5, 8, 10, 15], FARM_MINUTES = [5, 10, 30, 60];
const KINDS = { invite: 'a link', vanity: 'the server\'s custom link', unknown: 'a link I could not tell' };
const eph = MessageFlags.Ephemeral;

const DEFAULTS = {
  on: false, logChannelId: null, logJoins: true, logLeaves: false,
  minAgeDays: 3, quickLeaveMin: 5, rejoin: true, rejoinAny: false, leaversCount: false,
  burst: { on: false, joins: 5, minutes: 10 },
  rewards: { on: false, remove: true, tiers: [] }, links: { on: true, channelId: null },
};

function settings(guildId) {
  const s = getGuildConfig(guildId).invites || {}, r = s.rewards || {}, l = s.links || {}, b = s.burst || {};
  const num = (v, list, d) => (list.includes(Number(v)) ? Number(v) : d);
  return {
    on: !!s.on, logChannelId: s.logChannelId || null, logJoins: s.logJoins !== false, logLeaves: !!s.logLeaves,
    minAgeDays: s.minAgeDays === undefined ? DEFAULTS.minAgeDays : num(s.minAgeDays, AGE_CHOICES, DEFAULTS.minAgeDays),
    quickLeaveMin: s.quickLeaveMin === undefined ? DEFAULTS.quickLeaveMin : num(s.quickLeaveMin, QUICK_CHOICES, DEFAULTS.quickLeaveMin),
    rejoin: s.rejoin !== false, rejoinAny: !!s.rejoinAny, leaversCount: !!s.leaversCount,
    burst: { on: !!b.on, joins: num(b.joins, FARM_JOINS, DEFAULTS.burst.joins), minutes: num(b.minutes, FARM_MINUTES, DEFAULTS.burst.minutes) },
    rewards: { on: !!r.on, remove: r.remove !== false, tiers: (Array.isArray(r.tiers) ? r.tiers : []).filter(t => t && Number.isInteger(t.count) && t.count > 0 && t.roleId).sort((a, b) => a.count - b.count).slice(0, MAX_TIERS) },
    links: { on: l.on !== false, channelId: l.channelId || null },
  };
}
const save = (guildId, patch) => {
  const cur = settings(guildId);
  setGuildConfig(guildId, { invites: { ...cur, ...patch, rewards: { ...cur.rewards, ...(patch.rewards || {}) }, burst: { ...cur.burst, ...(patch.burst || {}) }, links: { ...cur.links, ...(patch.links || {}) } } });
};
const active = (guild) => require('./features').on('invites', guild.id) && settings(guild.id).on;

const cache = new Map();        // guild id → Map(code → { uses, inviterId, maxUses, maxAge, temporary, channelId })
const exhausted = new Map();    // guild id → [{ code, inviterId, at }]: links that vanished on their last use
const vanityUses = new Map();   // guild id → uses of the custom link
const recent = new Map();       // `${guild}:${user}` → who invited them, kept a minute for the welcome message
const bursts = new Map();       // guild id → join times, to spot a raid
const queues = new Map();
const owners = new Map();        // guild id → Map(code → member id): personal links the bot made (Discord lists the bot as their creator)
const warned = new Set();
expiry.track('invites.recent', recent, { stale: expiry.olderThan(5 * MIN) });

const entry = (inv) => ({ uses: inv.uses ?? 0, inviterId: inv.inviterId || inv.inviter?.id || null, maxUses: inv.maxUses ?? 0, maxAge: inv.maxAge ?? 0, temporary: !!inv.temporary, channelId: inv.channelId || inv.channel?.id || null });

/** The server's links now, or null when the bot is not allowed to see them. */
async function snapshot(guild) {
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    if (!warned.has(guild.id)) { warned.add(guild.id); log('INFO', 'Invite tracking needs Manage Server', { guild: guild.name }); }
    return null;
  }
  try {
    const list = await guild.invites.fetch(), mine = owners.get(guild.id);
    return new Map([...list.values()].map(i => [i.code, mine?.has(i.code) ? { ...entry(i), inviterId: mine.get(i.code) } : entry(i)]));
  } catch (err) { log('WARN', 'Could not read the invites', { guild: guild.name, err }); return null; }
}

async function vanityNow(guild) {
  if (!guild.vanityURLCode) return null;
  try { return (await guild.fetchVanityData()).uses ?? null; } catch { return null; }
}

/** Read the links and remember them (when the bot starts, joins a server, or tracking is switched on). */
async function warm(guild) {
  if (!owners.has(guild.id)) {
    const rows = await database.selectAll('SELECT code, user_id FROM invite_links WHERE guild_id = ?', [guild.id]).catch(() => []);
    owners.set(guild.id, new Map(rows.map(r => [r.code, r.user_id])));
  }
  const now = await snapshot(guild);
  if (now) cache.set(guild.id, now);
  const v = await vanityNow(guild);
  if (v !== null) vanityUses.set(guild.id, v);
  return !!now;
}

async function warmAll(client) {
  for (const guild of client.guilds.cache.values()) if (active(guild)) await warm(guild).catch(() => {});
}

function onInviteCreate(invite) {
  if (!invite.guild || !active(invite.guild)) return;
  const map = cache.get(invite.guild.id); if (map) map.set(invite.code, entry(invite));
}

function onInviteDelete(invite) {
  const guild = invite.guild; if (!guild?.id) return;
  const map = cache.get(guild.id), old = map?.get(invite.code);
  if (!old) return;
  map.delete(invite.code);
  // A link with a use limit disappears the moment its last use is taken. If the next join cannot be placed, this is the likely one.
  if (old.maxUses && old.uses + 1 >= old.maxUses) {
    const list = (exhausted.get(guild.id) || []).filter(e => Date.now() - e.at < 30_000);
    list.push({ code: invite.code, inviterId: old.inviterId, at: Date.now() });
    exhausted.set(guild.id, list);
  }
}

const SUMS = "SUM(CASE WHEN fake = 0 AND left_at IS NULL THEN 1 ELSE 0 END) AS here, SUM(CASE WHEN fake = 0 AND left_at IS NOT NULL THEN 1 ELSE 0 END) AS gone, SUM(CASE WHEN fake = 1 THEN 1 ELSE 0 END) AS fake";
const totalOf = (c, s) => c.here + c.bonus + (s.leaversCount ? c.left : 0);

async function counts(guildId, userId) {
  const r = await database.selectOne(`SELECT ${SUMS} FROM invite_joins WHERE guild_id = ? AND inviter_id = ?`, [guildId, userId]);
  const b = await database.selectOne('SELECT amount FROM invite_bonus WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  const c = { here: Number(r?.here || 0), left: Number(r?.gone || 0), fake: Number(r?.fake || 0), bonus: Number(b?.amount || 0) };
  return { ...c, total: totalOf(c, settings(guildId)) };
}

/** Everyone who has invited anyone, best first. `ms` limits it to joins inside that many milliseconds (bonus is only counted for all time). */
async function ranking(guildId, ms = null) {
  const s = settings(guildId);
  const rows = await database.selectAll(`SELECT inviter_id, ${SUMS} FROM invite_joins WHERE guild_id = ? AND inviter_id IS NOT NULL${ms ? ' AND joined_at > ?' : ''} GROUP BY inviter_id`, ms ? [guildId, Date.now() - ms] : [guildId]);
  const map = new Map(rows.map(r => [r.inviter_id, { id: r.inviter_id, here: Number(r.here || 0), left: Number(r.gone || 0), fake: Number(r.fake || 0), bonus: 0 }]));
  if (!ms) for (const b of await database.selectAll('SELECT user_id, amount FROM invite_bonus WHERE guild_id = ?', [guildId])) {
    const e = map.get(b.user_id) || { id: b.user_id, here: 0, left: 0, fake: 0, bonus: 0 }; e.bonus = Number(b.amount || 0); map.set(b.user_id, e);
  }
  return [...map.values()].map(e => ({ ...e, total: totalOf(e, s) })).filter(e => e.total > 0).sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
}

const whoInvited = (guildId, userId) => database.selectOne('SELECT * FROM invite_joins WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', [guildId, userId]);

function inBurst(guildId) {
  const list = (bursts.get(guildId) || []).filter(t => Date.now() - t < 10_000); list.push(Date.now()); bursts.set(guildId, list);
  return list.length > 8;
}

/** Which link did this person use? Returns { kind, code, inviterId } and updates the copy. */
async function attribute(guild) {
  const before = cache.get(guild.id), now = await snapshot(guild), vNow = await vanityNow(guild);
  const vBefore = vanityUses.get(guild.id);
  if (vNow !== null) vanityUses.set(guild.id, vNow);
  if (!now) return { kind: 'unknown' };
  cache.set(guild.id, now);
  if (!before) return { kind: 'unknown' };
  const found = [];
  for (const [code, inv] of now) { const prev = before.get(code)?.uses ?? 0; if (inv.uses > prev) found.push({ code, inv, prev }); }
  if (found.length === 1) {
    const { code, inv, prev } = found[0];
    now.set(code, { ...inv, uses: prev + 1 });   // a second person who joined at the same moment still shows up next time
    return { kind: 'invite', code, inviterId: inv.inviterId };
  }
  if (found.length > 1) return { kind: 'unknown' };
  const missing = [...before].filter(([code, e]) => !now.has(code) && e.maxUses && e.uses + 1 >= e.maxUses);
  if (missing.length === 1) return { kind: 'invite', code: missing[0][0], inviterId: missing[0][1].inviterId };
  const gone = (exhausted.get(guild.id) || []).filter(e => Date.now() - e.at < 30_000);
  if (gone.length === 1) { exhausted.set(guild.id, []); return { kind: 'invite', code: gone[0].code, inviterId: gone[0].inviterId }; }
  if (vNow !== null && vBefore !== undefined && vNow > vBefore) return { kind: 'vanity', code: guild.vanityURLCode };
  return { kind: 'unknown' };
}

function queue(guildId, fn) {
  const run = (queues.get(guildId) || Promise.resolve()).then(fn).catch(err => log('WARN', 'Invite tracking failed', { err }));
  queues.set(guildId, run.finally(() => { if (queues.get(guildId) === run) queues.delete(guildId); }));
  return run;
}

/** Why a join would not count, or null. */
async function fakeReason(guild, member, s, inviterId) {
  if (!inviterId) return null;
  if (inviterId === member.id) return 'it was their own link';
  const ageDays = (Date.now() - (member.user.createdTimestamp || Date.now())) / DAY;
  if (s.minAgeDays && ageDays < s.minAgeDays) return `the account is under ${s.minAgeDays} day${s.minAgeDays === 1 ? '' : 's'} old`;
  if (s.rejoin && await database.selectOne('SELECT 1 AS x FROM invite_joins WHERE guild_id = ? AND user_id = ? AND inviter_id = ? LIMIT 1', [guild.id, member.id, inviterId])) return 'they were invited by the same person before';
  if (s.rejoinAny && await database.selectOne('SELECT 1 AS x FROM invite_joins WHERE guild_id = ? AND user_id = ? AND inviter_id IS NOT NULL LIMIT 1', [guild.id, member.id])) return 'they joined this server through an invite before';
  return null;
}

const farmAlerts = new Map();   // `${guild}:${inviter}` → when staff were last told, so a burst is reported once
expiry.track('invites.farmAlerts', farmAlerts, { stale: expiry.olderThan(2 * 60 * MIN) });

/** How old an account is, worked out from its id. */
function accountAge(id) {
  const days = (Date.now() - (Number(BigInt(id) >> 22n) + 1420070400000)) / DAY;
  if (days < 1) { const h = Math.max(1, Math.floor(days * 24)); return `${h} hour${h === 1 ? '' : 's'}`; }
  const d = Math.floor(days); return `${d} day${d === 1 ? '' : 's'}`;
}

/** The alert staff get when one inviter brings in many members in a short time. `rows` are that inviter's joins in the window. */
function farmEmbed(inviterId, rows, s) {
  const shown = rows.slice(0, 10).map(r => `<@${r.user_id}> · account ${accountAge(r.user_id)} old${r.left_at ? ' · left' : ''}${Number(r.fake) ? ' · not counted' : ''}`);
  if (rows.length > shown.length) shown.push(`…and ${rows.length - shown.length} more`);
  return new EmbedBuilder().setColor(AMBER).setAuthor({ name: 'Invites · Possible farming' })
    .setDescription(`${who(inviterId)} brought in **${rows.length}** members in ${s.burst.minutes} minutes. The limit you set is ${s.burst.joins}.\nThis can be a link that took off, or accounts made to boost invites. Nothing was changed: the joins count unless another rule marks them.`)
    .addFields({ name: 'Joined', value: shown.join('\n').slice(0, 1024) }).setTimestamp();
}

/** After a join: tell staff when the inviter went over the limit. Once for each burst. */
async function checkFarming(guild, s, inviterId) {
  if (!s.burst.on || !s.logChannelId || !inviterId) return;
  const key = `${guild.id}:${inviterId}`, window = s.burst.minutes * MIN;
  if (Date.now() - (farmAlerts.get(key) || 0) < window) return;
  const rows = await database.selectAll('SELECT user_id, joined_at, left_at, fake FROM invite_joins WHERE guild_id = ? AND inviter_id = ? AND joined_at > ? ORDER BY joined_at', [guild.id, inviterId, Date.now() - window]);
  if (rows.length <= s.burst.joins) return;
  farmAlerts.set(key, Date.now());
  await logTo(guild, s, farmEmbed(inviterId, rows, s));
}

function onJoin(member) {
  const guild = member.guild;
  if (member.user.bot || !active(guild)) return Promise.resolve();
  return queue(guild.id, async () => {
    const s = settings(guild.id), burst = inBurst(guild.id);
    let hit = { kind: 'unknown' };
    if (burst) setTimeout(() => warm(guild).catch(() => {}), 8_000).unref?.();
    else hit = await attribute(guild);
    const reason = await fakeReason(guild, member, s, hit.inviterId || null);
    await database.run('INSERT INTO invite_joins (guild_id, user_id, inviter_id, code, kind, joined_at, fake, fake_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [guild.id, member.id, hit.inviterId || null, hit.code || null, hit.kind, Date.now(), reason ? 1 : 0, reason]);
    const total = hit.inviterId ? (await counts(guild.id, hit.inviterId)).total : 0;
    recent.set(`${guild.id}:${member.id}`, { at: Date.now(), inviterId: hit.inviterId || null, total, kind: hit.kind, fake: !!reason });
    if (hit.inviterId && !reason) applyRewards(guild, hit.inviterId).catch(() => {});
    if (s.logChannelId && s.logJoins) await logJoin(guild, s, member, hit, reason, total);
    await checkFarming(guild, s, hit.inviterId || null).catch(err => log('WARN', 'Invite farming check failed', { err }));
  });
}

function onLeave(member) {
  const guild = member.guild;
  if (member.user.bot || !active(guild)) return Promise.resolve();
  return queue(guild.id, async () => {
    const s = settings(guild.id);
    const row = await database.selectOne('SELECT * FROM invite_joins WHERE guild_id = ? AND user_id = ? AND left_at IS NULL ORDER BY id DESC LIMIT 1', [guild.id, member.id]);
    if (!row) return;
    const now = Date.now();
    const quick = s.quickLeaveMin && !row.fake && row.inviter_id && now - Number(row.joined_at) < s.quickLeaveMin * MIN;
    await database.run('UPDATE invite_joins SET left_at = ?, fake = ?, fake_reason = ? WHERE id = ?', [now, quick ? 1 : row.fake, quick ? `they left within ${s.quickLeaveMin} minute${s.quickLeaveMin === 1 ? '' : 's'}` : row.fake_reason, row.id]);
    if (row.inviter_id) applyRewards(guild, row.inviter_id).catch(() => {});
    if (s.logChannelId && s.logLeaves) await logLeave(guild, s, member, row, quick);
  });
}

const who = (id) => (id ? `<@${id}>` : 'nobody');
const quiet = { parse: [] };

async function logTo(guild, s, embed) {
  if (!require('./logs').enabled(guild.id, 'useInvites')) return;   // the same on/off switch as every other log (/setup > Logs > Bot activity)
  const ch = s.logChannelId && guild.channels.cache.get(s.logChannelId);
  if (!ch?.isTextBased?.()) return;
  await ch.send({ embeds: [embed], allowedMentions: quiet }).catch(err => log('WARN', 'Invite log not sent', { guild: guild.name, err }));
}

const joinEmbed = (member, hit, reason, total, inviter) => {
  const link = hit.kind === 'invite' ? `${who(hit.inviterId)}'s link \`${hit.code}\`` : hit.kind === 'vanity' ? 'the server\'s custom link' : 'a link I could not tell';
  const e = new EmbedBuilder().setColor(reason ? AMBER : hit.kind === 'unknown' ? GREY : GREEN).setAuthor({ name: 'Invites · Joined' })
    .setDescription(`${member} joined using ${link}.${hit.inviterId && !reason ? `\n${who(hit.inviterId)} now has **${total}** invite${total === 1 ? '' : 's'}.` : ''}${reason ? `\n**Not counted:** ${reason}.` : ''}`)
    .setTimestamp();
  if (inviter?.displayAvatarURL) e.setThumbnail(inviter.displayAvatarURL());
  return e;
};
async function logJoin(guild, s, member, hit, reason, total) { await logTo(guild, s, joinEmbed(member, hit, reason, total, null)); }

async function logLeave(guild, s, member, row, quick) {
  const d = `${member.user?.tag || `<@${member.id}>`} left.${row.inviter_id ? ` They were invited by ${who(row.inviter_id)}.` : ''}${quick ? '\n**Not counted:** they left within minutes.' : ''}`;
  await logTo(guild, s, new EmbedBuilder().setColor(GREY).setAuthor({ name: 'Invites · Left' }).setDescription(d).setTimestamp());
}

const rewardLocks = new Set();
/** Give or take the reward roles for this person's current total. Quiet when nothing needs to change. */
async function applyRewards(guild, userId) {
  const s = settings(guild.id);
  if (!s.rewards.on || !s.rewards.tiers.length || rewardLocks.has(`${guild.id}:${userId}`)) return;
  rewardLocks.add(`${guild.id}:${userId}`);
  try {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return;
    const { total } = await counts(guild.id, userId), roleGuard = require('./roleGuard');
    for (const t of s.rewards.tiers) {
      const role = guild.roles.cache.get(t.roleId); if (!role) continue;
      const has = member.roles.cache.has(role.id);
      if (total >= t.count && !has) { if (!roleGuard.refusal(guild, role)) await member.roles.add(role, `Invites: ${total} (reward for ${t.count})`).catch(err => log('WARN', 'Invite reward not given', { guild: guild.name, err })); }
      else if (total < t.count && has && s.rewards.remove) { if (!roleGuard.refusal(guild, role)) await member.roles.remove(role, `Invites: ${total} (below ${t.count})`).catch(() => {}); }
    }
  } finally { rewardLocks.delete(`${guild.id}:${userId}`); }
}

async function adjust(guild, userId, delta) {
  const row = await database.selectOne('SELECT amount FROM invite_bonus WHERE guild_id = ? AND user_id = ?', [guild.id, userId]);
  const next = Math.max(-100000, Math.min(100000, Number(row?.amount || 0) + delta));
  if (!row && next !== 0) await database.run('INSERT INTO invite_bonus (guild_id, user_id, amount) VALUES (?, ?, ?)', [guild.id, userId, next]);
  else if (row && next === 0) await database.run('DELETE FROM invite_bonus WHERE guild_id = ? AND user_id = ?', [guild.id, userId]);
  else if (row) await database.run('UPDATE invite_bonus SET amount = ? WHERE guild_id = ? AND user_id = ?', [next, guild.id, userId]);
  applyRewards(guild, userId).catch(() => {});
  return next;
}

/** Forget everyone this person invited and any bonus. */
async function reset(guild, userId) {
  const n = await database.run('DELETE FROM invite_joins WHERE guild_id = ? AND inviter_id = ?', [guild.id, userId]);
  await database.run('DELETE FROM invite_bonus WHERE guild_id = ? AND user_id = ?', [guild.id, userId]);
  applyRewards(guild, userId).catch(() => {});
  return n;
}

function linkChannel(guild, s) {
  const me = guild.members.me, ok = (c) => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice].includes(c.type) && c.permissionsFor(me)?.has(PermissionFlagsBits.CreateInstantInvite);
  const picked = s.links.channelId && guild.channels.cache.get(s.links.channelId);
  if (ok(picked)) return picked;
  return [guild.rulesChannel, guild.systemChannel].find(ok) || guild.channels.cache.filter(ok).sort((a, b) => a.rawPosition - b.rawPosition).first() || null;
}

/** The member's own permanent link: the one they already have, or a new one. */
async function personalLink(guild, user) {
  const s = settings(guild.id);
  if (!s.on) return { ok: false, text: 'Invite tracking is switched off here.' };
  if (!s.links.on) return { ok: false, text: 'This server does not hand out personal links. Use any invite link you already have; if tracking can tell it is yours, it counts for you.' };
  let map = cache.get(guild.id);
  if (!map) { await warm(guild); map = cache.get(guild.id); }
  if (!map) return { ok: false, text: 'I cannot read this server\'s invite links. A server admin needs to give me the **Manage Server** permission.' };
  for (const [code, e] of map) if (e.inviterId === user.id && !e.maxAge && !e.maxUses && !e.temporary) return { ok: true, url: `https://discord.gg/${code}`, made: false };
  const channel = linkChannel(guild, s);
  if (!channel) return { ok: false, text: 'I cannot make a link here. I need **Create Invite** in at least one channel.' };
  const inv = await channel.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: `Personal invite link for ${user.tag}` }).catch(() => null);
  if (!inv) return { ok: false, text: 'Discord would not let me make a link. Check that I have **Create Invite**.' };
  // Discord reports the bot as the creator, so the link is tied to this person here instead.
  map.set(inv.code, { ...entry(inv), inviterId: user.id });
  if (!owners.has(guild.id)) owners.set(guild.id, new Map());
  owners.get(guild.id).set(inv.code, user.id);
  await database.run('INSERT INTO invite_links (guild_id, code, user_id, created_at) VALUES (?, ?, ?, ?)', [guild.id, inv.code, user.id, Date.now()]).catch(() => {});
  return { ok: true, url: inv.url, made: true };
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

async function showCard(guild, user, name = user.username) {
  const c = await counts(guild.id, user.id), s = settings(guild.id), rank = (await ranking(guild.id)).findIndex(r => r.id === user.id);
  const e = new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Invites · Yours' }).setTitle(`${name} has ${plural(c.total, 'invite')}`)
    .setDescription([`**${c.here}** still here · **${c.left}** left · **${c.fake}** not counted${c.bonus ? ` · **${c.bonus > 0 ? '+' : ''}${c.bonus}** bonus` : ''}`, rank >= 0 ? `Place **${rank + 1}** in this server.` : null, s.leaversCount ? 'People who left still count here.' : 'People who left do not count.'].filter(Boolean).join('\n'));
  return { embeds: [e], allowedMentions: quiet };
}

async function board(guild, period = 'all') {
  const p = PERIODS[period] || PERIODS.all, list = (await ranking(guild.id, p.ms)).slice(0, TOP), medals = ['🥇', '🥈', '🥉'];
  const e = new EmbedBuilder().setColor(BLUE).setAuthor({ name: `Invites · ${p.label}` }).setTitle('Who brought the most people')
    .setDescription(list.length ? list.map((r, i) => `${medals[i] || `**${i + 1}.**`} <@${r.id}>\n${plural(r.total, 'invite')}`).join('\n\n') : 'Nobody has invited anyone yet.');
  return { embeds: [e], allowedMentions: quiet };
}

async function whoCard(guild, user) {
  const row = await whoInvited(guild.id, user.id);
  const text = !row ? `I have no record of how **${user.username}** joined. They may have come before tracking was on.`
    : row.inviter_id ? `**${user.username}** joined using ${who(row.inviter_id)}'s link${row.code ? ` \`${row.code}\`` : ''} on <t:${Math.floor(Number(row.joined_at) / 1000)}:D>.${row.fake ? `\nNot counted: ${row.fake_reason}.` : ''}`
      : `**${user.username}** joined using ${KINDS[row.kind] || 'a link I could not tell'} on <t:${Math.floor(Number(row.joined_at) / 1000)}:D>.`;
  return { embeds: [new EmbedBuilder().setColor(BLUE).setAuthor({ name: 'Invites · Who invited' }).setDescription(text)], allowedMentions: quiet };
}

/** Used by the welcome message: {inviter} and {invites}. */
function recentFor(member) { return recent.get(`${member.guild.id}:${member.id}`) || null; }

const confirmRow = (invoker, target) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`inv:rsy:${invoker}:${target}`).setLabel('Yes, reset').setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId(`inv:rsn:${invoker}`).setLabel('No, keep it').setStyle(ButtonStyle.Secondary));

async function handle(interaction) {
  const id = interaction.customId;
  if (!id?.startsWith('inv:') || !interaction.isButton()) return false;
  const [, action, invoker, target] = id.split(':');
  if (interaction.user.id !== invoker) { await interaction.reply({ content: 'Only the person who asked can answer this.', flags: eph }); return true; }
  if (action === 'rsn') { await interaction.update({ content: 'Nothing was changed.', components: [] }); return true; }
  if (!require('./featureAccess').canInteraction(interaction, 'people.invites')) { await interaction.update({ content: require('./featureAccess').why(interaction.guild.id, 'people.invites'), components: [] }); return true; }
  const n = await reset(interaction.guild, target);
  await interaction.update({ content: `Reset <@${target}>: ${plural(n, 'record')} cleared and the bonus set to 0.`, components: [], allowedMentions: quiet });
  require('./diagnostics').audit({ action: 'Invites: reset a member', actor: interaction.user, guild: interaction.guild, details: target });
  return true;
}

module.exports = {
  PERIODS, AGE_CHOICES, QUICK_CHOICES, FARM_JOINS, FARM_MINUTES, MAX_TIERS, DEFAULTS, settings, save, active, warm, warmAll, onInviteCreate, onInviteDelete, onJoin, onLeave,
  counts, ranking, whoInvited, totalOf, adjust, reset, personalLink, showCard, board, whoCard, recentFor, applyRewards, confirmRow, handle, joinEmbed, farmEmbed, cache, bursts, _farmAlerts: farmAlerts,
};
