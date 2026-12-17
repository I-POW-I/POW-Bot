/**
 * Admin announcements on a schedule (for server admins, not the bot owner's announcements).
 * A post has a message and/or an embed, a channel, and a schedule: once, daily, weekly or monthly at a time in the server's time zone.
 * Preview, post now, pause, and a limit of 10 per server. A post that was due while the bot was off goes out within 6 hours of its time.
 */

const { EmbedBuilder } = require('discord.js');
const database = require('./database');
const timezone = require('./timezone');
const { log } = require('./logger');

const MAX = 10, GRACE_MS = 6 * 3_600_000, KINDS = { once: 'Once', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Next run after `from`, as a moment. Local clock = the server's time zone. Returns null when a one-off is in the past. */
function nextRun(p, from = Date.now()) {
  const zone = timezone.zoneOf(p.guild_id), off = (ms) => timezone.offsetMs(zone, ms);
  const atLocal = (y, m, d, minutes) => { const guess = Date.UTC(y, m, d, 0, minutes); return guess - off(guess - off(guess)); };
  if (p.kind === 'once') return Number(p.once_at) > from ? Number(p.once_at) : null;
  const l = new Date(timezone.local(zone, from)), y = l.getUTCFullYear(), m = l.getUTCMonth(), d = l.getUTCDate(), t = Number(p.time_min) || 0;
  if (p.kind === 'daily') { let n = atLocal(y, m, d, t); if (n <= from) n = atLocal(y, m, d + 1, t); return n; }
  if (p.kind === 'weekly') { const diff = (Number(p.weekday) - l.getUTCDay() + 7) % 7; let n = atLocal(y, m, d + diff, t); if (n <= from) n = atLocal(y, m, d + diff + 7, t); return n; }
  const day = Math.min(28, Math.max(1, Number(p.monthday) || 1)); let n = atLocal(y, m, day, t); if (n <= from) n = atLocal(y, m + 1, day, t); return n;
}
const all = (guildId) => database.selectAll('SELECT * FROM autoposts WHERE guild_id = ? ORDER BY id', [String(guildId)]);
const get = (id) => database.selectOne('SELECT * FROM autoposts WHERE id = ?', [id]);

async function create(p) {
  const cap = require('./limits').of(p.guildId, 'scheduledPosts');
  if ((await all(p.guildId)).length >= cap) throw new Error(`A server can have ${cap} scheduled posts.`);
  if (!KINDS[p.kind]) throw new Error('Pick once, daily, weekly or monthly.');
  if (!String(p.content || '').trim() && !String(p.embedText || '').trim()) throw new Error('Write a message or an embed text.');
  const row = { guild_id: String(p.guildId), kind: p.kind, time_min: p.timeMin ?? 540, weekday: p.weekday ?? 1, monthday: p.monthday ?? 1, once_at: p.onceAt ?? null };
  const next = nextRun(row);
  if (next == null) throw new Error('That time is in the past.');
  await database.run('INSERT INTO autoposts (guild_id, channel_id, name, content, embed_title, embed_text, colour, kind, time_min, weekday, monthday, once_at, next_at, paused, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
    [row.guild_id, p.channelId, String(p.name).slice(0, 60), p.content || null, p.embedTitle || null, p.embedText || null, p.colour || null, p.kind, row.time_min, row.weekday, row.monthday, row.once_at, next, p.by]);
  return database.selectOne('SELECT * FROM autoposts WHERE guild_id = ? ORDER BY id DESC LIMIT 1', [row.guild_id]);
}
const remove = (guildId, id) => database.run('DELETE FROM autoposts WHERE guild_id = ? AND id = ?', [String(guildId), id]);
const setPaused = (guildId, id, paused) => database.run('UPDATE autoposts SET paused = ? WHERE guild_id = ? AND id = ?', [paused ? 1 : 0, String(guildId), id]);

function payload(p, guild) {
  const fill = (t) => String(t || '').replace(/\{server\}/gi, guild.name).replace(/\{members\}/gi, String(guild.memberCount));
  const out = { allowedMentions: { parse: ['roles', 'users', 'everyone'] } };
  if (p.content) out.content = fill(p.content).slice(0, 2000);
  if (p.embed_text || p.embed_title) { const hex = /^#?[0-9a-f]{6}$/i.test(p.colour || '') ? parseInt(p.colour.replace('#', ''), 16) : 0x5865F2; out.embeds = [new EmbedBuilder().setColor(hex).setTitle(fill(p.embed_title).slice(0, 256) || null).setDescription(fill(p.embed_text).slice(0, 4000) || null)]; }
  return out;
}
async function send(guild, p) {
  const ch = await guild.channels.fetch(p.channel_id).catch(() => null);
  if (!ch?.isTextBased()) throw new Error('the channel is gone');
  const out = payload(p, guild);
  await ch.send(out);
  require('./botLog').note(guild, 'autoPost', { channelId: ch.id, title: 'Auto post sent', message: out, fields: [{ name: 'Channel', value: `<#${ch.id}>` }] });
  return ch;
}

async function runDue(client, now = Date.now()) {
  let n = 0;
  for (const p of await database.selectAll('SELECT * FROM autoposts WHERE paused = 0 AND next_at IS NOT NULL AND next_at <= ?', [now])) {
    const guild = client.guilds.cache.get(p.guild_id); if (!guild || !require('./features').on('autoPosts', guild.id)) continue;
    const late = now - Number(p.next_at) > GRACE_MS;
    if (!late) { try { await send(guild, p); n++; } catch (err) { log('WARN', 'Scheduled post failed', { guild: guild.name, err }); } }
    const next = p.kind === 'once' ? null : nextRun(p, now);
    if (p.kind === 'once') await database.run('DELETE FROM autoposts WHERE id = ?', [p.id]);
    else await database.run('UPDATE autoposts SET last_at = ?, next_at = ? WHERE id = ?', [late ? p.last_at : now, next, p.id]);
  }
  return n;
}
let timer = null;
const start = (client) => { if (timer) return; timer = require('./jobs').every('autoposts', 60_000, () => runDue(client)); };

module.exports = { MAX, KINDS, DAYS, nextRun, all, get, create, remove, setPaused, payload, send, runDue, start };
