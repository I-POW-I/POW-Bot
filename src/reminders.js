/**
 * /remind: a note to yourself that the bot sends back later, in a private message or in the channel you asked from.
 * Stored in `reminders` (who, where, what, when). A reminder is removed once it has been sent.
 */

const { run, selectOne, selectAll } = require('./database');
const { log } = require('./logger');

const MAX_PER_USER = 25, MAX_TEXT = 500, MIN_MS = 10_000, MAX_MS = 365 * 86_400_000, EVERY_MS = 15_000;
const UNITS = { s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000, m: 60_000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000, h: 3_600_000, hr: 3_600_000, hrs: 3_600_000, hour: 3_600_000, hours: 3_600_000,
  d: 86_400_000, day: 86_400_000, days: 86_400_000, w: 7 * 86_400_000, wk: 7 * 86_400_000, week: 7 * 86_400_000, weeks: 7 * 86_400_000,
  y: 365 * 86_400_000, yr: 365 * 86_400_000, year: 365 * 86_400_000, years: 365 * 86_400_000 };

/** "90m", "2h 30m", "1 day 4 hours" → milliseconds. Null when it is not a length of time. */
function parseSpan(input) {
  const t = String(input || '').toLowerCase().replace(/[,]/g, ' ').replace(/\band\b/g, ' ').trim();
  if (!/^(\s*\d+(\.\d+)?\s*[a-z]+)+$/.test(t)) return null;
  let ms = 0;
  for (const [, n, unit] of t.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/g)) { if (!UNITS[unit]) return null; ms += Number(n) * UNITS[unit]; }
  return ms > 0 ? Math.round(ms) : null;
}

async function add({ userId, guildId = null, channelId = null, text, dueAt }) {
  const n = Number((await selectOne('SELECT COUNT(*) AS n FROM reminders WHERE user_id = ?', [String(userId)]))?.n || 0);
  if (n >= MAX_PER_USER) return { ok: false, error: `You already have ${MAX_PER_USER} reminders waiting. Cancel one with **/remind cancel** first.` };
  await run('INSERT INTO reminders (user_id, guild_id, channel_id, text, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', [String(userId), guildId, channelId, String(text).slice(0, MAX_TEXT), dueAt, Date.now()]);
  const row = await selectOne('SELECT id FROM reminders WHERE user_id = ? ORDER BY id DESC LIMIT 1', [String(userId)]);
  return { ok: true, id: Number(row?.id) };
}
const list = async (userId) => (await selectAll('SELECT id, guild_id, channel_id, text, due_at FROM reminders WHERE user_id = ? ORDER BY due_at', [String(userId)])).map(r => ({ id: Number(r.id), guildId: r.guild_id, channelId: r.channel_id, text: r.text, dueAt: Number(r.due_at) }));
async function cancel(userId, id) {
  const row = await selectOne('SELECT id FROM reminders WHERE user_id = ? AND id = ?', [String(userId), Number(id)]);
  if (!row) return false;
  await run('DELETE FROM reminders WHERE id = ?', [Number(id)]); return true;
}

/** Send what is due. Public ones go where they were asked (falling back to a private message), the rest to a private message. */
async function sendDue(client, now = Date.now()) {
  const due = await selectAll('SELECT id, user_id, guild_id, channel_id, text, due_at FROM reminders WHERE due_at <= ? ORDER BY due_at LIMIT 50', [now]);
  let sent = 0;
  for (const r of due) {
    await run('DELETE FROM reminders WHERE id = ?', [Number(r.id)]);   // first, so a slow send can never be sent twice
    const late = now - Number(r.due_at) > 120_000 ? ` *(set for <t:${Math.floor(Number(r.due_at) / 1000)}:R>)*` : '';
    const body = `⏰ Reminder${late}: ${r.text}`;
    let done = false;
    try {
      if (r.channel_id) {
        const ch = await client.channels.fetch(r.channel_id).catch(() => null);
        if (ch?.isTextBased?.() && (!ch.guild || ch.permissionsFor(ch.guild.members.me)?.has(['ViewChannel', 'SendMessages']))) { await ch.send({ content: `<@${r.user_id}> ${body}`, allowedMentions: { users: [r.user_id] } }); done = true; }
      }
      if (!done) { const user = await client.users.fetch(r.user_id); await user.send({ content: body, allowedMentions: { parse: [] } }); done = true; }
    } catch (err) { log('INFO', 'A reminder could not be delivered', { user: r.user_id, err: err.message }); }
    if (done) sent++;
  }
  return sent;
}

function start(client) {
  const timer = setInterval(() => sendDue(client).catch(err => log('WARN', 'Reminders failed', { err })), EVERY_MS);
  timer.unref?.();
  return timer;
}

module.exports = { MAX_PER_USER, MAX_TEXT, MIN_MS, MAX_MS, parseSpan, add, list, cancel, sendDue, start };
