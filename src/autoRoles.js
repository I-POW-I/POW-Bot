/**
 * Auto roles: roles members get by themselves. The settings are in /setup > Auto roles (src/setupAutoRole.js), stored in the server settings:
 *   welcomeRoleIds    roles for every new person (up to 5)            autoBotRoleIds    roles for new bots (up to 5), given straight away
 *   welcomeRoleWhen   when people get them: join · rules · onboarding · both · verified   (src/welcome.js WHEN)
 *   autoDelayMin      wait this many minutes first (0 = no wait)       autoMinAgeDays    the account has to be this many days old (0 = any)
 *   autoAgeMode       'wait' (they get the roles once the account is old enough) or 'skip'
 *   autoRejoin        'again' (people who come back get them again) or 'skip'
 */

const { getGuildConfig } = require('./guildConfig');
const { log } = require('./logger');
const expiry = require('./expiry');
const messages = require('./messages');
const timers = require('./roleTimers');

const MAX_ROLES = 5, MAX_DELAY = 1440, MAX_AGE = 365;
const num = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(max, n) : 0; };
const welcome = () => require('./welcome');

function settings(guildId) {
  const c = getGuildConfig(guildId), ids = (v) => (Array.isArray(v) ? v.filter(Boolean).slice(0, MAX_ROLES) : []);
  return { on: c.autoRolesOff !== true, humans: ids(c.welcomeRoleIds), bots: ids(c.autoBotRoleIds), when: welcome().whenOf(c), delayMin: num(c.autoDelayMin, MAX_DELAY), minAgeDays: num(c.autoMinAgeDays, MAX_AGE),
    ageMode: c.autoAgeMode === 'skip' ? 'skip' : 'wait', rejoin: c.autoRejoin === 'skip' ? 'skip' : 'again', logChannelId: c.autoLogChannelId || null, verifying: !!c.verifyRoleId };
}

const said = new Map();   // "guild:user:reason" → when it was last written to the log, so a repeated Discord update does not repeat the line
expiry.track('autoRoles.said', said, { stale: expiry.olderThan(60 * 60_000) });

async function logLine(guild, s, key, vars, once = null) {
  if (!s.logChannelId || !require('./logs').enabled(guild.id, 'useRoles')) return;   // the same on/off switch as every other log (/setup > Logs > Bot activity)
  if (once) { if (said.has(once)) return; said.set(once, Date.now()); }
  const ch = guild.channels.cache.get(s.logChannelId) || await guild.channels.fetch(s.logChannelId).catch(() => null);
  if (!ch?.isTextBased()) return;
  await ch.send({ content: messages.plain(key, guild.id, vars).slice(0, 1900), allowedMentions: { parse: [] } }).catch(() => {});
}
const mention = (ids) => ids.map(id => `<@&${id}>`).join(' ');
const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

/** Hand out the roles now (only those I can give and they do not have yet). Returns the role ids that were given. */
async function giveNow(member, ids, s, why = '') {
  const { guild } = member;
  const usable = ids.filter(id => { const r = guild.roles.cache.get(id); return r && !r.managed && r.editable && !require('./roleGuard').powerful(r).length && !member.roles.cache.has(id); });
  if (!usable.length) return [];
  try { await member.roles.add(usable, 'Auto roles'); }
  catch (err) { log('WARN', 'Could not give the join roles', { guild: guild.name, err }); await logLine(guild, s, 'autorole.failed', { user: `<@${member.id}>`, role: mention(usable) }); return []; }
  require('./botLog').note(guild, 'useRoles', { user: member.user, member, title: 'Auto roles given', fields: [{ name: 'Roles', value: mention(usable) }, ...(why ? [{ name: 'Why', value: why }] : [])] });
  await logLine(guild, s, 'autorole.gave', { user: `<@${member.id}>`, role: mention(usable), why: why ? ` (${why})` : '' });
  return usable;
}

/** Give a member their auto roles, or set them to wait. See the top of this file for the triggers. */
async function apply(member, trigger = 'join') {
  const { guild } = member;
  if (!guild || guild.members.me == null) return;
  const s = settings(guild.id);
  if (!s.on) return;
  if (member.user?.bot) { if (trigger === 'join' && s.bots.length) await giveNow(member, s.bots, s, 'bot'); return; }
  if (!s.humans.length) return;
  // Verification decides who gets which role, unless the server chose to give these roles once someone passes it.
  if (s.verifying) { if (s.when !== 'verified' || trigger !== 'verified') return; }
  else if (s.when === 'verified' || trigger === 'verified') return;
  if (trigger !== 'verified' && !welcome().ready(member, s.when)) return;

  const tag = `${guild.id}:${member.id}`;
  if (s.rejoin === 'skip' && await welcome().isReturning(guild.id, member.id)) { await logLine(guild, s, 'autorole.skipped', { user: `<@${member.id}>`, why: 'they have been in this server before' }, `${tag}:rejoin`); return; }

  const now = Date.now(); let at = now;
  if (s.minAgeDays) {
    const oldEnough = (member.user?.createdTimestamp || 0) + s.minAgeDays * 86_400_000;
    if (oldEnough > now) {
      if (s.ageMode === 'skip') { await logLine(guild, s, 'autorole.skipped', { user: `<@${member.id}>`, why: `the account is less than ${s.minAgeDays} day${s.minAgeDays === 1 ? '' : 's'} old` }, `${tag}:age`); return; }
      at = oldEnough;
    }
  }
  if (s.delayMin) at = Math.max(at, now + s.delayMin * 60_000);
  if (at > now + 5_000) {
    const ids = s.humans.filter(id => guild.roles.cache.has(id) && !member.roles.cache.has(id));
    if (!ids.length) return;
    for (const id of ids) await timers.set(guild.id, member.id, id, 'give', at, 'auto');
    await logLine(guild, s, 'autorole.waiting', { user: `<@${member.id}>`, role: mention(ids), time: stamp(at) }, `${tag}:wait`);
    return;
  }
  await giveNow(member, s.humans, s);
}

/** A waiting role is due: give everything the member should have, and drop their other waiting roles (one log line, not one each). */
async function due(member, role) {
  const { guild } = member;
  if (!require('./features').on('welcome', guild.id)) return;
  const s = settings(guild.id), list = member.user?.bot ? s.bots : s.humans;
  if (!s.on || !list.includes(role.id)) return;
  if (!member.user?.bot && s.verifying && s.when !== 'verified') return;
  await giveNow(member, list, s, s.minAgeDays || s.delayMin ? 'after the wait' : '');
  for (const id of list) await timers.cancel(guild.id, member.id, id, 'give');
}

/** Called when a member passes verification. */
const onVerified = (member) => (require('./features').on('welcome', member.guild.id) ? apply(member, 'verified') : Promise.resolve()).catch(err => log('WARN', 'Auto roles after verification failed', { guild: member.guild?.name, err }));

module.exports = { MAX_ROLES, MAX_DELAY, MAX_AGE, settings, apply, due, onVerified, giveNow };
