/**
 * Member history — a timeline of what happened to every member of every server:
 * joins, leaves, verification results, staff actions, raids.
 *
 * Table: member_events (guild_id, user_id, event, at, data JSON)
 * Events: join · leave · verify_ok · verify_fail · verify_blocked · approved · kicked_unverified · raid
 *
 * Only information Discord itself provides about the account is ever recorded
 * (account age, flags, join/leave times, verification outcome) — no emails, no IP addresses.
 */

const { run, selectAll, selectOne } = require('./database');

async function record(guildId, userId, event, data = {}) {
  await run('INSERT INTO member_events (guild_id, user_id, event, at, data) VALUES (?, ?, ?, ?, ?)',
    [String(guildId), String(userId), event, Date.now(), JSON.stringify(data)]);
}

const parse = (row) => row && { ...row, data: (() => { try { return JSON.parse(row.data || '{}'); } catch { return {}; } })() };

/** Everything that happened to one member in one server, newest first. */
async function history(guildId, userId, limit = 25) {
  return (await selectAll('SELECT * FROM member_events WHERE guild_id = ? AND user_id = ? ORDER BY at DESC LIMIT ?', [String(guildId), String(userId), limit])).map(parse);
}

/** Latest events for a server (optionally only certain event types). */
async function recent(guildId, limit = 10, events = null) {
  const filter = events?.length ? ` AND event IN (${events.map(() => '?').join(',')})` : '';
  return (await selectAll(`SELECT * FROM member_events WHERE guild_id = ?${filter} ORDER BY at DESC LIMIT ?`, [String(guildId), ...(events || []), limit])).map(parse);
}

/** How many of an event happened since a time. */
async function count(guildId, event, sinceMs = 0) {
  return (await selectOne('SELECT COUNT(*) AS n FROM member_events WHERE guild_id = ? AND event = ? AND at >= ?', [String(guildId), event, sinceMs]))?.n || 0;
}

/** Number of times this user has joined / left before. */
async function priorCounts(guildId, userId) {
  const row = async (event) => await selectOne('SELECT COUNT(*) AS n, MAX(at) AS last FROM member_events WHERE guild_id = ? AND user_id = ? AND event = ?', [String(guildId), String(userId), event]) || {};
  const j = await row('join'), l = await row('leave');
  return { joins: j.n || 0, leaves: l.n || 0, lastLeft: l.last || null, everVerified: ((await row('verify_ok')).n || 0) + ((await row('approved')).n || 0) > 0 };
}

/** Funnel for a period: joined → verified (+ failed / blocked / kicked). */
async function funnel(guildId, sinceMs) {
  const n = async (e) => await count(guildId, e, sinceMs);
  return { joined: await n('join'), left: await n('leave'), verified: await n('verify_ok') + await n('approved'), failed: await n('verify_fail'), blocked: await n('verify_blocked'), kicked: await n('kicked_unverified'), raids: await n('raid') };
}

module.exports = { record, history, recent, count, priorCounts, funnel };
