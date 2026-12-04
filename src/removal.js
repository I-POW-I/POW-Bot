/**
 * Was someone removed, and by whom? Discord only says "member left"; the audit log says whether it was a kick or a ban,
 * who did it and the reason given. A softban (ban, then unban at once) shows as both. Every removal the bot makes
 * (the Do not post channel, /kick, /ban, /softban, anti-nuke, the verification timeout) puts its reason in the audit log,
 * so the same lookup explains those too.
 *
 * The audit log is written a moment after the leave, so this looks twice. Needs View Audit Log; without it the answer is { unknown: true }.
 */

const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');

const RECENT_MS = 15_000;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function lookup(guild, userId, waits = [800, 1500]) {
  try {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return { unknown: true };
    const recent = (logs) => logs.entries.find(e => (e.target?.id || e.targetId) === userId && Date.now() - e.createdTimestamp < RECENT_MS);
    for (const wait of waits) {
      await sleep(wait);
      const kick = recent(await guild.fetchAuditLogs({ type: AuditLogEvent.MemberKick, limit: 5 }));
      if (kick) return { how: 'kicked', by: kick.executor, reason: kick.reason };
      const ban = recent(await guild.fetchAuditLogs({ type: AuditLogEvent.MemberBanAdd, limit: 5 }));
      if (ban) {
        const unban = recent(await guild.fetchAuditLogs({ type: AuditLogEvent.MemberBanRemove, limit: 5 }));
        return { how: unban && unban.createdTimestamp >= ban.createdTimestamp ? 'softbanned' : 'banned', by: ban.executor, reason: ban.reason };
      }
    }
  } catch { /* no access: treated as a normal leave */ }
  return null;
}

/** "Kicked by POW-Bot": for the status line on a member's verification card. */
function describe(removal, botId) {
  if (!removal?.how) return 'Left the server';
  const who = removal.by ? (removal.by.id === botId ? 'POW-Bot' : removal.by.tag || removal.by.username) : null;
  return `${removal.how[0].toUpperCase()}${removal.how.slice(1)}${who ? ` by ${who}` : ''}`;
}

module.exports = { lookup, describe };
