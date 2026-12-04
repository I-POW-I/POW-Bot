/**
 * Server health report and the weekly staff digest.
 *
 *   report(guild)      what needs a look: inactive members, unused roles, powerful roles, permission problems, log gaps, staff activity
 *   digest(guild, ...) the last seven days in numbers: joins, leaves, moderation, busy hours
 *   tick(client)       posts the digest once a week to the staff channel a server chose
 * Numbers only. The digest reads existing history (joins and leaves, cases, voice sessions), it stores nothing new.
 */

const { EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const database = require('./database');
const memberLog = require('./memberLog');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const timezone = require('./timezone');
const logs = require('./logs');
const messages = require('./messages');
const { log } = require('./logger');

const DAY = 86_400_000;
const POWER = [[P.Administrator, 'Administrator'], [P.ManageGuild, 'Manage Server'], [P.ManageRoles, 'Manage Roles'], [P.ManageChannels, 'Manage Channels'], [P.BanMembers, 'Ban Members'], [P.KickMembers, 'Kick Members'], [P.MentionEveryone, 'Mention Everyone']];
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

async function report(guild, now = Date.now()) {
  const members = [...guild.members.cache.values()], humans = members.filter(m => !m.user.bot);
  const since = now - 30 * DAY, id = String(guild.id);
  const voiceActive = new Set((await database.selectAll('SELECT DISTINCT user_id FROM vc_sessions WHERE guild_id = ? AND joined_at >= ?', [id, since])).map(r => r.user_id));
  const chatActive = new Set((await database.selectAll('SELECT DISTINCT user_id FROM activity WHERE guild_id = ? AND day >= ?', [id, dayOf(since)])).map(r => r.user_id));
  const inactive = humans.filter(m => !voiceActive.has(m.id) && !chatActive.has(m.id) && (m.joinedTimestamp || now) < since);
  const roles = [...guild.roles.cache.values()].filter(r => r.id !== guild.id && !r.managed);
  const unusedRoles = roles.filter(r => r.members.size === 0);
  const powerful = roles.map(r => ({ role: r, powers: POWER.filter(([p]) => r.permissions.has(p)).map(([, n]) => n) })).filter(x => x.powers.length).sort((a, b) => b.role.members.size - a.role.members.size);
  const problems = require('./botPermissions').missingServerWide(guild).map(p => `The bot is missing **${p}**.`);
  const c = getGuildConfig(guild.id);
  for (const [type, chId] of Object.entries(c.logChannels || {})) if (chId && !guild.channels.cache.has(chId)) problems.push(`The ${type} log points at a channel that no longer exists.`);
  const noLogs = logs.LOG_TYPES.filter(t => !c.logChannels?.[t.key] && !(t.key === 'protect' && c.logChannels?.modlog)).map(t => t.label);   // Bot protection uses the Moderation log until it has its own
  const cases = await database.selectAll('SELECT mod_tag, mod_id, COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND created_at >= ? GROUP BY mod_tag, mod_id ORDER BY n DESC', [id, since]);
  return { total: members.length, humans: humans.length, bots: members.length - humans.length, inactive: inactive.length, inactiveDays: 30, chatCounted: chatActive.size > 0,
    unusedRoles: unusedRoles.map(r => r.name), powerful: powerful.map(x => ({ name: x.role.name, members: x.role.members.size, powers: x.powers })), problems, noLogs, staff: cases.map(r => ({ tag: r.mod_tag, n: Number(r.n) })) };
}

function reportEmbed(guild, r) {
  const list = (a, n = 8) => a.length ? a.slice(0, n).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '') : 'None';
  const look = messages.render('health.report', guild.id, { server: guild.name, members: r.total, humans: r.humans, bots: r.bots });
  return new EmbedBuilder().setColor(r.problems.length ? 0xFEE75C : 0x57F287).setTitle(look.title)
    .setDescription(look.description)
    .addFields(
      { name: 'Problems', value: r.problems.length ? r.problems.slice(0, 8).join('\n') : 'None found.' },
      { name: `Inactive for ${r.inactiveDays} days`, value: `${r.inactive} member${r.inactive === 1 ? '' : 's'}${r.chatCounted ? '' : ' (judged by voice time only: message counting is off)'}`, inline: true },
      { name: 'Unused roles', value: list(r.unusedRoles).slice(0, 1000), inline: true },
      { name: 'Roles with powerful permissions', value: r.powerful.length ? r.powerful.slice(0, 8).map(p => `**${p.name}** (${p.members}): ${p.powers.join(', ')}`).join('\n').slice(0, 1000) : 'None' },
      { name: 'Logs not set up', value: list(r.noLogs).slice(0, 1000) },
      { name: 'Staff actions, last 30 days', value: r.staff.length ? r.staff.slice(0, 8).map(s => `${s.tag}: ${s.n}`).join('\n') : 'No moderation actions' })
    .setFooter({ text: 'Numbers only. Nothing here is changed for you.' });
}

// ── The weekly digest ─────────────────────────────────────────────────────────

async function digest(guild, now = Date.now(), days = 7) {
  const since = now - days * DAY, id = String(guild.id);
  const joins = await memberLog.count(id, 'join', since), leaves = await memberLog.count(id, 'leave', since);
  const verified = await memberLog.count(id, 'verify_ok', since);
  const cases = await database.selectAll('SELECT action, COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND created_at >= ? GROUP BY action ORDER BY n DESC', [id, since]);
  const sessions = await database.selectAll('SELECT joined_at FROM vc_sessions WHERE guild_id = ? AND joined_at >= ?', [id, since]);
  const zone = timezone.zoneOf(guild.id), byHour = new Array(24).fill(0);
  for (const s of sessions) byHour[new Date(timezone.local(zone, Number(s.joined_at))).getUTCHours()]++;
  const best = byHour.indexOf(Math.max(...byHour));
  return { days, joins, leaves, verified, cases: cases.map(c => ({ action: c.action, n: Number(c.n) })), voiceSessions: sessions.length, busiest: sessions.length ? timezone.hourLabel(best, timezone.clockOf(guild.id)) : null, members: guild.memberCount };
}
function digestEmbed(guild, d) {
  const mod = d.cases.reduce((a, c) => a + c.n, 0);
  const look = messages.render('digest.post', guild.id, { server: guild.name, days: d.days });
  return new EmbedBuilder().setColor(0x5865F2).setTitle(look.title).setDescription(look.description)
    .addFields({ name: 'Members', value: `${d.joins} joined · ${d.leaves} left · now ${d.members}`, inline: true }, { name: 'Verified', value: String(d.verified), inline: true },
      { name: 'Moderation', value: mod ? d.cases.map(c => `${c.action}: ${c.n}`).join(' · ') : 'Nothing', inline: false },
      { name: 'Voice', value: d.voiceSessions ? `${d.voiceSessions} sessions, busiest around ${d.busiest}` : 'Quiet', inline: false }).setTimestamp();
}

const settings = (guildId) => { const c = getGuildConfig(guildId); return { on: c.digestOn === true, channelId: c.digestChannelId || null, day: Number.isInteger(c.digestDay) ? c.digestDay : 1, hour: Number.isInteger(c.digestHour) ? c.digestHour : 9, last: c.digestLast || null }; };
/** Post the digest if it is the chosen day and hour in the server's time zone and this week's has not gone out. */
async function runGuild(guild, now = Date.now()) {
  const s = settings(guild.id); if (!s.on || !s.channelId) return false;
  const zone = timezone.zoneOf(guild.id), l = new Date(timezone.local(zone, now)), key = dayOf(timezone.local(zone, now));
  if (l.getUTCDay() !== s.day || l.getUTCHours() < s.hour || s.last === key) return false;
  const ch = await guild.channels.fetch(s.channelId).catch(() => null); if (!ch?.isTextBased()) return false;
  await ch.send({ embeds: [digestEmbed(guild, await digest(guild, now))] }).catch(err => log('WARN', 'Staff digest failed', { guild: guild.name, err }));
  setGuildConfig(guild.id, { digestLast: key }); return true;
}
async function tick(client, now = Date.now()) { let n = 0; for (const g of client.guilds.cache.values()) if (await runGuild(g, now).catch(() => false)) n++; return n; }
let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 10 * 60_000); timer.unref?.(); };

module.exports = { report, reportEmbed, digest, digestEmbed, settings, runGuild, tick, start };
