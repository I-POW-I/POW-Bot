/**
 * Roles that arrive or leave later. One small table (role_timers) and one check every minute:
 *   action 'remove'  a role from a role menu that runs out after the time the menu was set to (source 'menu:<menu id>')
 *   action 'give'    an auto role that waits: a delay after joining, or until the account is old enough (source 'auto')
 * A row is removed once it is done, or when the member has left, the role is gone or the server no longer uses it.
 */

const database = require('./database');
const { log } = require('./logger');

const BATCH = 100;

/** Start (or restart) a timer. A second one for the same member, role and action replaces the first. */
const set = (guildId, userId, roleId, action, dueAt, source = null) =>
  database.run('INSERT INTO role_timers (guild_id, user_id, role_id, action, due_at, source) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (guild_id, user_id, role_id, action) DO UPDATE SET due_at = excluded.due_at, source = excluded.source',
    [String(guildId), String(userId), String(roleId), action, Math.floor(dueAt), source]);
const cancel = (guildId, userId, roleId, action = null) => action
  ? database.run('DELETE FROM role_timers WHERE guild_id = ? AND user_id = ? AND role_id = ? AND action = ?', [String(guildId), String(userId), String(roleId), action])
  : database.run('DELETE FROM role_timers WHERE guild_id = ? AND user_id = ? AND role_id = ?', [String(guildId), String(userId), String(roleId)]);
/** Drop every timer that came from one source, like a role menu that was removed. */
const cancelSource = (guildId, source) => database.run('DELETE FROM role_timers WHERE guild_id = ? AND source = ?', [String(guildId), source]);
const forGuild = (guildId) => database.selectAll('SELECT user_id, role_id, action, due_at, source FROM role_timers WHERE guild_id = ? ORDER BY due_at', [String(guildId)]);

/** Do what is due. Returns how many timers were finished. */
async function tick(client, now = Date.now()) {
  const due = await database.selectAll('SELECT guild_id, user_id, role_id, action, source FROM role_timers WHERE due_at <= ? ORDER BY due_at LIMIT ?', [now, BATCH]);
  let n = 0;
  const gone = (r) => database.run('DELETE FROM role_timers WHERE guild_id = ? AND user_id = ? AND role_id = ? AND action = ?', [r.guild_id, r.user_id, r.role_id, r.action]);
  for (const r of due) {
    try {
      const guild = client.guilds.cache.get(r.guild_id);
      if (!guild) { await gone(r); continue; }
      const member = await guild.members.fetch(r.user_id).catch(err => (err?.code === 10007 ? null : Promise.reject(err)));   // 10007: not a member any more. Any other failure is tried again next minute
      const role = guild.roles.cache.get(r.role_id);
      if (!member || !role) { await gone(r); continue; }
      if (r.action === 'remove') {
        if (member.roles.cache.has(role.id) && role.editable) await member.roles.remove(role, 'Role menu: the time ran out').catch(err => log('WARN', 'Could not take away a timed role', { guild: guild.name, err }));
      } else if (r.action === 'give') {
        await require('./autoRoles').due(member, role);
      }
      await gone(r); n++;
    } catch (err) { log('WARN', 'Role timer failed', { guild: r.guild_id, err }); }
  }
  return n;
}

let timer = null;
const start = (client) => { if (timer) return; timer = setInterval(() => tick(client).catch(() => {}), 60_000); timer.unref?.(); };

module.exports = { set, cancel, cancelSource, forGuild, tick, start };
