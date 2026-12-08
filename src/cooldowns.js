/**
 * Command cooldowns: how long a member waits before using the same command again.
 *
 * Off by default. A server sets one per command in /setup > Command rules. Only the commands members use
 * can be limited (staff commands are never limited, and neither are staff, the server owner or the bot's owner), and /privacy
 * can never be limited because it is how people reach their own data.
 *
 * Stored in the server's settings: commandCooldowns: { <command>: seconds }. The time of each member's last use is only
 * kept in memory, for as long as the cooldown lasts.
 */
const fs = require('node:fs');
const path = require('node:path');
const { getGuildConfig, setGuildConfig } = require('./guildConfig');
const expiry = require('./expiry');
const { isStaff } = require('./staff');

const MAX_SECONDS = 3600;
const NEVER = new Set(['privacy', 'owner', 'application', 'panel']);   // staff tools
const access = require('./featureAccess');
const GATED = new Set(Object.keys(access.COMMAND_ABILITY));   // staff commands the bot checks itself, so they have no Discord default permission
const PRESETS = [0, 5, 10, 30, 60, 300];   // seconds; 0 is off

const last = expiry.track('cooldowns.last', new Map(), { max: 20000, stale: (at, _key, now) => now - at > MAX_SECONDS * 1000 });

let eligibleCache = null;
/** The commands a member can use, read from the command files: no default permission, not on the never list. */
function eligible() {
  if (eligibleCache) return eligibleCache;
  const dir = path.join(__dirname, '..', 'commands'), out = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    try {
      const json = require(path.join(dir, file)).data?.toJSON?.();
      if (json && !NEVER.has(json.name) && !GATED.has(json.name) && (json.default_member_permissions == null)) out.push({ name: json.name, description: json.description || '' });
    } catch { /* a file that does not load is reported by the startup check */ }
  }
  return (eligibleCache = out.sort((a, b) => a.name.localeCompare(b.name)));
}

const seconds = (guildId, command) => {
  const n = Number(getGuildConfig(guildId).commandCooldowns?.[command]);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_SECONDS) : 0;
};
const all = (guildId) => Object.fromEntries(eligible().map(c => [c.name, seconds(guildId, c.name)]));

/** Set one command's cooldown. 0 switches it off. Returns { ok, error? }. */
function set(guildId, command, secs) {
  if (!eligible().some(c => c.name === command)) return { ok: false, error: 'That command cannot have a cooldown.' };
  const n = Math.floor(Number(secs));
  if (!Number.isFinite(n) || n < 0 || n > MAX_SECONDS) return { ok: false, error: `Use a number of seconds from 0 to ${MAX_SECONDS} (0 is off).` };
  const next = { ...(getGuildConfig(guildId).commandCooldowns || {}) };
  if (n) next[command] = n; else delete next[command];
  setGuildConfig(guildId, { commandCooldowns: next });
  return { ok: true };
}
const clear = (guildId) => setGuildConfig(guildId, { commandCooldowns: {} });

/**
 * Is this member allowed to use the command now? Stamps the use when they are.
 * @returns {number} 0 when allowed, else the milliseconds still to wait
 */
function check(guildId, member, userId, command, now = Date.now()) {
  if (!guildId || NEVER.has(command)) return 0;
  const secs = seconds(guildId, command);
  if (!secs) return 0;
  if (member && (member.id === member.guild?.ownerId || isStaff(member))) return 0;
  const key = `${guildId}:${userId}:${command}`, wait = (last.get(key) || 0) + secs * 1000 - now;
  if (wait > 0) return wait;
  last.set(key, now);
  return 0;
}

module.exports = { MAX_SECONDS, PRESETS, eligible, seconds, all, set, clear, check };

/** The commands only people with a permission see in the / menu, with the permission each one needs. */
let staffCache = null;
function staffCommands() {
  if (staffCache) return staffCache;
  const { PermissionsBitField, PermissionFlagsBits } = require('discord.js');
  const dir = path.join(__dirname, '..', 'commands'), out = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    try {
      const json = require(path.join(dir, file)).data?.toJSON?.();
      if (!json || json.name === 'owner') continue;
      if (GATED.has(json.name)) { const a = access.ability(access.COMMAND_ABILITY[json.name]); out.push({ name: json.name, need: new PermissionsBitField(a ? a.need : PermissionFlagsBits.ManageGuild).toArray() }); continue; }   // checked by the bot: the Discord permission or a bot manager role
      if (json.default_member_permissions == null) continue;
      const need = new PermissionsBitField(BigInt(json.default_member_permissions)).toArray();
      out.push({ name: json.name, need });
    } catch { /* reported by the startup check */ }
  }
  return (staffCache = out.sort((a, b) => a.name.localeCompare(b.name)));
}
module.exports.staffCommands = staffCommands;
