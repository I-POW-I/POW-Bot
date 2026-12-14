/**
 * What Discord's own settings already do, shown read-only on the setup pages that overlap with them.
 *
 *   lineFor(guild, page)   one short text for a setup page (or null when Discord has nothing to compare with)
 *   all(guild)             every line, for the "Discord settings" screen
 *   inject(interaction, view)   adds the text as a field to a page's main screen (called from setupKit.respond)
 *
 * Nothing here changes Discord, and nothing is stored: the text is read from the server as the bot sees it right
 * now (verification level, system messages, features, AutoMod rules), so it cannot drift out of date.
 */

const { GuildVerificationLevel: V, SystemChannelFlagsBitField: SF } = require('discord.js');
const expiry = require('./expiry');

const modRules = expiry.track('discordStatus.autoModRules', new Map(), { stale: expiry.olderThan(5 * 60_000) });
const MOD_MS = 2 * 60_000;

const LEVEL = {
  [V.None]: 'Discord requires nothing from new members',
  [V.Low]: 'Discord requires a verified email',
  [V.Medium]: 'Discord requires a verified email and an account older than 5 minutes',
  [V.High]: 'Discord requires a verified email, an account older than 5 minutes and 10 minutes in the server',
  [V.VeryHigh]: 'Discord requires a verified phone number',
};
const has = (guild, feature) => (guild.features || []).includes(feature);
const chan = (id) => `<#${id}>`;

/** Discord's own AutoMod rules: read at most every two minutes. */
async function autoModCount(guild) {
  const hit = modRules.get(guild.id);
  if (hit && Date.now() - hit.at < MOD_MS) return hit.n;
  let n = null;
  try { const rules = await guild.autoModerationRules.fetch(); n = rules.size; } catch { n = null; }
  modRules.set(guild.id, { at: Date.now(), n });
  return n;
}

const LINES = {
  verify(guild) {
    const level = LEVEL[guild.verificationLevel] || 'Discord has its own verification level';
    const screening = has(guild, 'COMMUNITY') ? ` Rules screening (members accept the rules first) is **${has(guild, 'MEMBER_VERIFICATION_GATE_ENABLED') ? 'on' : 'off'}**.` : '';
    const vs = require('./verification').settings(guild.id);
    const weak = guild.verificationLevel >= V.Medium && vs.mode === 'button' && !vs.minAgeDays ? ' The bot\'s one-click button adds little on top of that. The human check, or a youngest account age, is stronger.' : '';
    return `${level}.${screening}${weak} Change it in Server Settings > Safety Setup.`;
  },
  welcome(guild) {
    const sys = guild.systemChannelId;
    const on = sys && !guild.systemChannelFlags?.has?.(SF.Flags.SuppressJoinNotifications);
    return on ? `Discord also posts its own join message in ${chan(sys)}, so new members can see two greetings. Switch it off in Server Settings > System Messages if you only want mine.`
      : 'Discord\'s own join message is off, so new members only see mine.';
  },
  autorole(guild) {
    return `${has(guild, 'COMMUNITY') ? `Rules screening is **${has(guild, 'MEMBER_VERIFICATION_GATE_ENABLED') ? 'on' : 'off'}** in Discord.` : 'Rules screening needs a Community server, which this one is not.'} Roles given "after the rules" wait for it.`;
  },
  logs() { return 'The Server changes log is Discord\'s audit log, posted live in your channel. Unlike Discord\'s own, it is searchable, kept past 45 days, and visible only to the roles you choose.'; },
  raid(guild) {
    const paused = has(guild, 'INVITES_DISABLED');
    const alerts = has(guild, 'RAID_ALERTS_DISABLED') ? 'Discord\'s raid alerts are **off**' : 'Discord\'s raid alerts are **on**';
    return `${alerts}${guild.safetyAlertsChannelId ? ` (sent to ${chan(guild.safetyAlertsChannelId)})` : ''}. Invites are ${paused ? '**paused** in Discord right now' : 'open'}. Discord only warns staff. I also act: raid mode, the age gate and kicks.`;
  },
  events() { return 'These appear in Discord\'s Events tab. People press Interested there, and the reminders are posted by me.'; },
  roles() { return 'Discord\'s Onboarding questions are for choices when someone joins (Server Settings > Onboarding). Role menus are for roles picked at any time.'; },
};

/** The AutoMod line needs a fetch, so it is async. */
async function automodLine(guild) {
  const n = await autoModCount(guild);
  const ams = require('./automod').settings(guild.id), mine = Object.values(ams.filters || {}).filter(f => f.on).length;
  return n === null ? 'Discord has its own AutoMod (Server Settings > AutoMod). I could not read its rules right now.'
    : `Discord's AutoMod has **${n}** rule${n === 1 ? '' : 's'}, the bot has **${mine}** filter${mine === 1 ? '' : 's'}. Both run, so a message can be caught twice.`;
}

const TITLES = { verify: 'Verification', welcome: 'Welcome & leave', autorole: 'Auto roles', logs: 'Logs', automod: 'AutoMod', raid: 'Raid protection', events: 'Events', roles: 'Role menus' };

async function lineFor(guild, page) {
  try {
    if (page === 'automod') return await automodLine(guild);
    if (page === 'onboarding') return null;
    return LINES[page] ? LINES[page](guild) : null;
  } catch { return null; }
}

/** [{ page, title, text }] for the "Discord settings" screen. Onboarding is read by its own page. */
async function all(guild) {
  const out = [];
  for (const page of Object.keys(TITLES)) { const text = await lineFor(guild, page); if (text) out.push({ page, title: TITLES[page], text }); }
  return out;
}

/** Pages whose main screen gets the Discord line. Auto roles already shows Discord's onboarding line of its own. */
const SHOWN_ON = new Set(['verify', 'welcome', 'logs', 'automod', 'raid', 'events', 'roles']);

/**
 * Where a feature's own log goes: [log type shown in Logs, or null, own channel id, or null].
 * A feature with a log type is changed in Logs. One with its own channel is changed on its own page.
 */
const LOGGED = {
  verify:     (g) => ['verify', null],
  raid:       (g) => ['protect', null],
  automod:    (g) => ['protect', null],
  antinuke:   (g) => ['protect', null],
  checkpoint: (g) => [null, require('./checkpoint').settings(g.id).logChannelId || require('./logs').channelOf(g.id, 'botTrap')],
  invites:    (g) => [null, require('./inviteTracker').settings(g.id).logChannelId],
  tickets:    (g) => [null, require('./tickets').settings(g.id).logChannelId],
  applications: (g) => [null, require('./applications').settings(g.id).logChannelId],
  autorole:   (g) => [null, require('./guildConfig').getGuildConfig(g.id).autoLogChannelId],
};

/** "Logs to" for a feature page: the channel, or what is missing, and where to change it. null when the feature has no log of its own. */
function logsLine(guild, page) {
  try {
    if (!LOGGED[page]) return null;
    const { LOG_TYPES, channelOf } = require('./logs'), { getLogChannel } = require('./guildConfig');
    const [type, own] = LOGGED[page](guild);
    const ok = (id) => id && guild.channels.cache.has(id);
    if (type) {
      const id = getLogChannel(guild.id, type) || (type === 'protect' ? getLogChannel(guild.id, 'modlog') : null);
      const label = LOG_TYPES.find(t => t.key === type)?.label || type;
      return ok(id) ? `${chan(id)}. Change it in Logs > ${label}.` : `No channel yet. Choose one in Logs > ${label}.`;
    }
    return ok(own) ? `${chan(own)}. Change it on this page.` : 'No channel yet. Choose one on this page.';
  } catch { return null; }
}

const addField = (first, field) => {
  const data = first.data || first;
  if ((data.fields || []).length >= 25 || (data.fields || []).some(f => f.name === field.name)) return;
  if (JSON.stringify(data).length + field.value.length + field.name.length > 5500) return;   // an embed is capped at 6000 characters
  if (first.addFields) first.addFields(field); else data.fields = [...(data.fields || []), field];
};

const STATUS_WAIT_MS = 1200;
/** The answer of a promise, or null when it takes longer than `ms` (a failure also gives null). */
function withinTime(promise, ms) {
  let timer;
  return Promise.race([Promise.resolve(promise).catch(() => null), new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); timer.unref?.(); })])
    .finally(() => clearTimeout(timer));
}

/** Add "Discord's own settings" and "Logs to" to the main screen of a page (opened from the menu, or by Back). Other screens are left alone. */
async function inject(interaction, view) {
  try {
    const [, page, action] = String(interaction.customId || '').split(':');
    const target = page === 'home' ? (action === 'go' ? interaction.values?.[0] : null) : (action ? null : page);
    if (!target || !interaction.guild) return view;
    const first = view?.embeds?.[0]; if (!first) return view;
    const logs = logsLine(interaction.guild, target);
    if (logs) addField(first, { name: 'Logs to', value: logs.slice(0, 1024), inline: false });
    if (SHOWN_ON.has(target)) {
      const text = await withinTime(lineFor(interaction.guild, target), STATUS_WAIT_MS);   // Discord can be slow: the page is shown without the line rather than late
      if (text) addField(first, { name: 'Discord\'s own settings', value: text.slice(0, 1024), inline: false });
    }
  } catch { /* the page is shown without it */ }
  return view;
}

module.exports = { lineFor, logsLine, all, inject, TITLES, _withinTime: withinTime };
