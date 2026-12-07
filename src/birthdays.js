/**
 * Birthdays: who has one, who may add one, and the post on the day.
 *
 * A birthday is a day and month (a year only if the member or their friend adds one, and it is only shown if the server allows it).
 * Everything is per server. The post uses the same card, embed and wording tools as welcome posts (src/cards.js, type 'birthday'),
 * so the whole look can be changed in /setup > Birthdays.
 */

const { EmbedBuilder, AttachmentBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const database = require('./database');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const cards = require('./cards');
const messages = require('./messages');
const { generateCard } = require('./imageGenerator');
const { log } = require('./logger');
const expiry = require('./expiry');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const ROLE_MS = 24 * 3_600_000;
const DEFAULT_TZ = 'Europe/London';
const WHO = { anyone: 'Anyone can add one for a friend', staff: 'Only staff (Manage Server) can add for others', self: 'Members only add their own' };
const colourOf = (hex, fallback) => (/^#[0-9a-f]{6}$/i.test(hex || '') ? parseInt(hex.slice(1), 16) : fallback);

// ── Settings ──────────────────────────────────────────────────────────────────

function settings(guildId) {
  const c = getGuildConfig(guildId);
  return {
    enabled: c.birthdayEnabled !== false,
    channelId: c.birthdayChannelId || null,
    hour: Number.isInteger(c.birthdayHour) && c.birthdayHour >= 0 && c.birthdayHour <= 23 ? c.birthdayHour : 9,
    tz: validZone(c.birthdayTz) ? c.birthdayTz : require('./timezone').zoneOf(guildId),   // its own zone if one was set here, otherwise the server time zone (/setup > Display)
    ownTz: validZone(c.birthdayTz),
    who: WHO[c.birthdayWho] ? c.birthdayWho : 'anyone',
    showAge: c.birthdayShowAge === true,
    roleId: c.birthdayRoleId || null,
    roleOn: c.birthdayRoleOn === true && !!c.birthdayRoleId,
  };
}
const save = (guildId, patch) => setGuildConfig(guildId, patch);
const SETTING_KEYS = ['birthdayEnabled', 'birthdayChannelId', 'birthdayHour', 'birthdayTz', 'birthdayWho', 'birthdayShowAge', 'birthdayRoleId', 'birthdayRoleOn'];

// ── Dates and time zones ──────────────────────────────────────────────────────

function validZone(tz) { if (!tz || typeof tz !== 'string') return false; try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; } }
const validDate = (month, day) => Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN[month - 1];
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dateText = (month, day) => `${day} ${MONTHS[month - 1]}`;
const validYear = (y) => Number.isInteger(y) && y >= 1900 && y <= new Date().getFullYear();

/** The local calendar date and hour in a zone: { y, m, d, h }. */
function localParts(ts, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour };
}
/** Does this row's birthday fall on that local date? 29 February is celebrated on 28 February in years that have no 29th. */
const fallsOn = (row, l) => (row.month === l.m && row.day === l.d) || (row.month === 2 && row.day === 29 && l.m === 2 && l.d === 28 && !isLeap(l.y));
const ordinalOf = (n) => cards.ordinal(n);

// ── Data ──────────────────────────────────────────────────────────────────────

const get = (guildId, userId) => database.selectOne('SELECT * FROM birthdays WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]);

/** Save or replace one. Returns the row. */
async function upsert({ guildId, userId, month, day, year = null, tz = null, setBy, keepLock = true }) {
  const old = await get(guildId, userId);
  const row = { guild_id: String(guildId), user_id: String(userId), month, day, year: year ?? (old && old.set_by === setBy ? old.year : null), tz: tz ?? old?.tz ?? null, set_by: String(setBy), locked: keepLock ? (old?.locked || 0) : 0, last_year: old && old.month === month && old.day === day ? old.last_year : null, role_until: old?.role_until ?? null, created_at: Date.now() };
  await database.run(`INSERT INTO birthdays (guild_id, user_id, month, day, year, tz, set_by, locked, last_year, role_until, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET month = excluded.month, day = excluded.day, year = excluded.year, tz = excluded.tz, set_by = excluded.set_by, locked = excluded.locked, last_year = excluded.last_year, role_until = excluded.role_until, created_at = excluded.created_at`,
  [row.guild_id, row.user_id, row.month, row.day, row.year, row.tz, row.set_by, row.locked, row.last_year, row.role_until, row.created_at]);
  return row;
}
const remove = (guildId, userId) => database.run('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?', [String(guildId), String(userId)]);
const setLocked = (guildId, userId, locked) => database.run('UPDATE birthdays SET locked = ? WHERE guild_id = ? AND user_id = ?', [locked ? 1 : 0, String(guildId), String(userId)]);
const setZone = (guildId, userId, tz) => database.run('UPDATE birthdays SET tz = ? WHERE guild_id = ? AND user_id = ?', [tz, String(guildId), String(userId)]);
const count = async (guildId) => Number((await database.selectOne('SELECT COUNT(*) AS n FROM birthdays WHERE guild_id = ?', [String(guildId)]))?.n || 0);

/** The next birthdays in a server, soonest first, counted from today in the server's zone. */
async function upcoming(guildId, limit = 10, now = Date.now()) {
  const s = settings(guildId), l = localParts(now, s.tz), rows = await database.selectAll('SELECT * FROM birthdays WHERE guild_id = ?', [String(guildId)]);
  const todayIndex = (m, d) => { const date = Date.UTC(2001, m - 1, Math.min(d, DAYS_IN[m - 1] === 29 ? 28 : d)); return Math.round((date - Date.UTC(2001, l.m - 1, l.d)) / 86_400_000); };
  return rows.map(r => { const idx = todayIndex(r.month, r.day); return { ...r, in: idx < 0 ? idx + 365 : idx }; }).sort((a, b) => a.in - b.in || a.user_id.localeCompare(b.user_id)).slice(0, limit);
}

// ── Who may change what ───────────────────────────────────────────────────────

const isStaff = (member) => !!member?.permissions?.has(PermissionFlagsBits.ManageGuild);
const adds = new Map();   // adder → timestamps, to stop a flood of adds
expiry.track('birthdays.adds', adds, { stale: expiry.olderThan(2 * 3_600_000) });

/** May `by` save a birthday for `target`? → { ok } or { ok: false, why: 'locked'|'off'|'staff'|'own'|'rate' } */
async function mayChange({ guild, by, target }) {
  if (by.id === target.id) return { ok: true };
  const s = settings(guild.id);
  if (s.who === 'self') return { ok: false, why: 'self' };
  const staff = isStaff(by);
  if (s.who === 'staff' && !staff) return { ok: false, why: 'staff' };
  const row = await get(guild.id, target.id);
  if (row?.locked) return { ok: false, why: 'locked' };
  if (row && row.set_by === row.user_id && !staff) return { ok: false, why: 'own' };   // a friend cannot overwrite what the member set themselves
  const now = Date.now(), recent = (adds.get(by.id) || []).filter(t => now - t < 3_600_000);
  if (recent.length >= 15) return { ok: false, why: 'rate' };
  recent.push(now); adds.set(by.id, recent);
  return { ok: true };
}
const WHY = {
  self: 'This server only lets members add their own birthday.', staff: 'In this server only staff can add a birthday for someone else.',
  own: 'They set their own birthday, so only they (or staff) can change it.', rate: 'That is a lot of birthdays in an hour. Try again later.',
};

// ── The post ──────────────────────────────────────────────────────────────────

const joinNames = (list) => list.length <= 1 ? (list[0] || '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** The message for one or more people sharing a day. `people` = [{ member, row }]. */
async function buildPost(guild, people, { mention = true } = {}) {
  const s = settings(guild.id), first = people[0], row = first.row, year = new Date().getFullYear();
  const age = people.length === 1 && s.showAge && row.year ? year - row.year : null;
  const names = people.map(p => p.member.displayName || p.member.user.username);
  const ctx = {
    user: joinNames(names), username: first.member.user.username, mention: joinNames(people.map(p => `${p.member}`)), server: guild.name,
    count: people.length, ordinal: ordinalOf(people.length), accountage: '', joined: '', rules: '',
    age: age != null ? String(age) : '', agenth: age != null ? ordinalOf(age) : '', date: dateText(row.month, row.day),
  };
  const post = cards.compose(guild.id, 'birthday', ctx);
  const avatar = first.member.user.displayAvatarURL({ extension: 'png', size: 512 });
  const payload = { allowedMentions: mention ? { users: people.map(p => p.member.id) } : { parse: [] } };
  if (post.text) payload.content = post.text;
  if (post.card) {
    const buffer = await generateCard('birthday', ctx.user, avatar, ctx.count, post.image);
    payload.files = [new AttachmentBuilder(buffer, { name: 'birthday.png' })];
  }
  if (post.embed) {
    const e = post.embed, embed = new EmbedBuilder().setColor(colourOf(e.colour, 0xF5B642));
    if (e.title) embed.setTitle(e.title);
    if (e.description) embed.setDescription(e.description);
    if (e.footer) embed.setFooter({ text: e.footer });
    if (post.format === 'both' && post.card) embed.setImage('attachment://birthday.png'); else if (e.avatar) embed.setThumbnail(avatar);
    payload.embeds = [embed];
  }
  return payload;
}

// ── A channel the bot makes ───────────────────────────────────────────────────

const NEEDS = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'];
const CHANNEL_TOPIC = 'Birthdays of the people here. Add yours with /birthday.';
/** A read-only birthdays channel: everyone can read it, only the bot posts. */
const channelOverwrites = (guild) => [
  { id: guild.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
  { id: guild.members.me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.MentionEveryone] },
];
/** Make a read-only #birthdays channel (everyone can read, only the bot posts). Returns the channel or throws a readable Error. */
async function createChannel(guild, by) {
  const me = guild.members.me;
  if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) throw new Error('I need the **Manage Channels** permission to make the channel. Give it to my role, or pick an existing channel instead.');
  const existing = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === 'birthdays');
  if (existing) return existing;
  return guild.channels.create({
    name: 'birthdays', type: ChannelType.GuildText, topic: CHANNEL_TOPIC, reason: `Birthdays channel${by ? `: ${by.tag || by.username}` : ''}`,
    permissionOverwrites: channelOverwrites(guild),
  });
}

// ── The daily check ───────────────────────────────────────────────────────────

/** Everyone whose birthday it is now in a server and who has not been posted for this year. */
async function dueNow(guildId, now = Date.now()) {
  const s = settings(guildId), seen = new Set(), pairs = [];
  for (const off of [-14, 0, 14]) { const d = new Date(now + off * 3_600_000); for (const [m, dd] of [[d.getUTCMonth() + 1, d.getUTCDate()], ...(d.getUTCMonth() === 1 && d.getUTCDate() === 28 ? [[2, 29]] : [])]) { const k = `${m}-${dd}`; if (!seen.has(k)) { seen.add(k); pairs.push([m, dd]); } } }
  const rows = [];
  for (const [m, d] of pairs) rows.push(...await database.selectAll('SELECT * FROM birthdays WHERE guild_id = ? AND month = ? AND day = ?', [String(guildId), m, d]));
  return rows.filter(r => { const l = localParts(now, validZone(r.tz) ? r.tz : s.tz); return fallsOn(r, l) && l.h >= s.hour && r.last_year !== l.y; })
    .map(r => ({ row: r, year: localParts(now, validZone(r.tz) ? r.tz : s.tz).y }));
}

const running = new Set();
/** Post today's birthdays for one server and manage the role. Returns how many people were celebrated. */
async function runGuild(guild, now = Date.now()) {
  const s = settings(guild.id);
  if (!s.enabled || !require('./features').on('birthdays', guild.id) || running.has(guild.id)) return 0;
  running.add(guild.id);
  try {
    await sweepRole(guild, now);
    if (!s.channelId) return 0;
    const due = await dueNow(guild.id, now); if (!due.length) return 0;
    const channel = await guild.channels.fetch(s.channelId).catch(() => null);
    if (!channel?.isTextBased()) return 0;
    const people = [];
    for (const d of due) { const member = await guild.members.fetch(d.row.user_id).catch(() => null); if (member && !member.user.bot) people.push({ member, row: d.row, year: d.year }); }
    for (const d of due) if (!people.some(p => p.row.user_id === d.row.user_id)) await database.run('UPDATE birthdays SET last_year = ? WHERE guild_id = ? AND user_id = ?', [d.year, guild.id, d.row.user_id]);   // left the server: skip this year
    if (!people.length) return 0;
    const payload = await buildPost(guild, people);
    await channel.send(payload);
    for (const p of people) await database.run('UPDATE birthdays SET last_year = ? WHERE guild_id = ? AND user_id = ?', [p.year, guild.id, p.row.user_id]);
    const birthdayRole = s.roleOn && guild.roles?.cache?.get?.(s.roleId);
    if (s.roleOn && !(birthdayRole && require('./roleGuard').powerful(birthdayRole).length)) for (const p of people) { try { await p.member.roles.add(s.roleId, 'Birthday role'); await database.run('UPDATE birthdays SET role_until = ? WHERE guild_id = ? AND user_id = ?', [now + ROLE_MS, guild.id, p.row.user_id]); } catch (err) { log('WARN', 'Could not give the birthday role', { guild: guild.name, err }); } }
    log('INFO', `Birthday post: ${people.length} member${people.length === 1 ? '' : 's'}`, { tag: 'BOT', guild: guild.name });
    return people.length;
  } catch (err) { log('WARN', 'Birthday post failed', { guild: guild.name, err }); return 0; }
  finally { running.delete(guild.id); }
}

/** Take the birthday role back after 24 hours. */
async function sweepRole(guild, now = Date.now()) {
  const s = settings(guild.id);
  for (const r of await database.selectAll('SELECT * FROM birthdays WHERE guild_id = ? AND role_until IS NOT NULL AND role_until <= ?', [guild.id, now])) {
    if (s.roleId) { const m = await guild.members.fetch(r.user_id).catch(() => null); if (m && m.roles.cache.has(s.roleId)) await m.roles.remove(s.roleId, 'Birthday role ended').catch(err => log('WARN', 'Could not take the birthday role back', { guild: guild.name, err })); }
    await database.run('UPDATE birthdays SET role_until = NULL WHERE guild_id = ? AND user_id = ?', [guild.id, r.user_id]);
  }
}

async function tick(client, now = Date.now()) { let n = 0; for (const guild of client.guilds.cache.values()) n += await runGuild(guild, now); return n; }
let timer = null;
function start(client) {
  if (timer) return;
  timer = setInterval(() => tick(client).catch(err => log('WARN', 'Birthday check failed', { err })), 5 * 60_000);
  timer.unref?.();
  setTimeout(() => tick(client).catch(() => {}), 30_000).unref?.();
}
const stop = () => { clearInterval(timer); timer = null; };

module.exports = { MONTHS, WHO, WHY, NEEDS, DEFAULT_TZ, settings, save, SETTING_KEYS, validZone, validDate, validYear, isLeap, dateText, localParts, fallsOn, get, upsert, remove, setLocked, setZone, count, upcoming, mayChange, isStaff, buildPost, createChannel, channelOverwrites, CHANNEL_TOPIC, dueNow, runGuild, sweepRole, tick, start, stop, plain: (key, guildId, vars) => messages.plain(key, guildId, vars) };
