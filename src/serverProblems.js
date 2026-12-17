/**
 * When Discord refuses the bot, say so in plain words to the people who can fix it.
 *
 *   explain(err)       what to tell a member whose command failed because of it ("I'm missing Manage Roles...")
 *   watching Discord   every refusal (missing permission, no access) is noted for the server and shown under
 *                      /setup > Permission check > "Seen recently", and the server owner is messaged once a day per problem
 *                      (at most 5 a day per server). Staff can switch the owner message off on that page.
 */

const { EmbedBuilder } = require('discord.js');
const { getGuildConfig } = require('./guildConfig');
const expiry = require('./expiry');
const { log } = require('./logger');

const DAY = 86_400_000, MAX_DMS = 5, KEEP = 8;
let client = null;
const recentBy = new Map();   // guildId -> [{ key, at, count, what, channelId, needs, code }]
const sentBy = new Map();     // guildId -> { at: [timestamps], keys: Map(key -> timestamp) }
expiry.track('serverProblems.sentBy', sentBy, { stale: (s, _k, now) => !s.at.length || now - s.at[s.at.length - 1] > 25 * 3_600_000 });   // it only looks back one day

/** Is the message to the server owner on? (On unless staff switch it off.) */
const notifyOn = (guildId) => getGuildConfig(guildId).problemNotify !== false;

/**
 * [method, path pattern, what the bot was doing, what it needs]. Ids in the path are replaced by :id before matching.
 * Order matters: the first match wins.
 */
const ACTIONS = [
  ['POST',   /^\/channels\/:id\/messages$/,                    'Send a message',                  'View Channel, Send Messages and Embed Links'],
  ['PATCH',  /^\/channels\/:id\/messages\/:id$/,               'Edit one of its messages',        'View Channel and Read Message History'],
  ['DELETE', /^\/channels\/:id\/messages\/:id$/,               'Delete a message',                'Manage Messages'],
  ['POST',   /^\/channels\/:id\/messages\/bulk-delete$/,       'Delete messages in bulk',         'Manage Messages'],
  ['GET',    /^\/channels\/:id\/messages/,                     'Read the messages in a channel',  'View Channel and Read Message History'],
  ['PUT',    /^\/channels\/:id\/messages\/:id\/reactions/,     'Add a reaction',                  'Add Reactions and Read Message History'],
  ['PUT',    /^\/channels\/:id\/pins\/:id$|^\/channels\/:id\/messages\/:id\/pin$/, 'Pin a message', 'Pin Messages (or Manage Messages)'],
  ['POST',   /^\/channels\/:id\/threads|^\/channels\/:id\/messages\/:id\/threads$/, 'Start a thread', 'Create Public Threads'],
  ['POST',   /^\/channels\/:id\/webhooks$/,                    'Create a webhook',                'Manage Webhooks'],
  ['POST',   /^\/channels\/:id\/invites$/,                     'Create an invite',                'Create Invite'],
  ['PUT',    /^\/channels\/:id\/permissions\/:id$/,            "Change a channel's permissions",  'Manage Channels and Manage Roles'],
  ['DELETE', /^\/channels\/:id\/permissions\/:id$/,            "Change a channel's permissions",  'Manage Channels and Manage Roles'],
  ['PATCH',  /^\/channels\/:id$/,                              'Change a channel',                'Manage Channels'],
  ['DELETE', /^\/channels\/:id$/,                              'Delete a channel',                'Manage Channels'],
  ['PUT',    /^\/channels\/:id\/voice-status$/,                'Set a voice channel status',      'Set Voice Channel Status'],
  ['POST',   /^\/guilds\/:id\/channels$/,                      'Create a channel',                'Manage Channels'],
  ['PATCH',  /^\/guilds\/:id\/channels$/,                      'Move channels',                   'Manage Channels'],
  ['PUT',    /^\/guilds\/:id\/members\/:id\/roles\/:id$/,      'Give a role',                     "Manage Roles, with the bot's role above that role"],
  ['DELETE', /^\/guilds\/:id\/members\/:id\/roles\/:id$/,      'Take a role away',                "Manage Roles, with the bot's role above that role"],
  ['PATCH',  /^\/guilds\/:id\/members\/@me/,                   'Change its own nickname',         'Change Nickname'],
  ['PATCH',  /^\/guilds\/:id\/members\/:id$/,                  'Change a member (nickname, timeout, voice move or mute)', "Manage Nicknames, Moderate Members, Move Members or Mute Members, with the bot's role above theirs"],
  ['DELETE', /^\/guilds\/:id\/members\/:id$/,                  'Kick a member',                   "Kick Members, with the bot's role above theirs"],
  ['PUT',    /^\/guilds\/:id\/bans\/:id$/,                     'Ban a member',                    "Ban Members, with the bot's role above theirs"],
  ['DELETE', /^\/guilds\/:id\/bans\/:id$/,                     'Remove a ban',                    'Ban Members'],
  ['GET',    /^\/guilds\/:id\/audit-logs/,                     'Read the audit log',              'View Audit Log'],
  ['POST',   /^\/guilds\/:id\/roles$/,                         'Create a role',                   'Manage Roles'],
  ['PATCH',  /^\/guilds\/:id\/roles/,                          'Edit a role',                     "Manage Roles, with the bot's role above it"],
  ['DELETE', /^\/guilds\/:id\/roles\/:id$/,                    'Delete a role',                   "Manage Roles, with the bot's role above it"],
  ['POST',   /^\/guilds\/:id\/scheduled-events/,               'Create a scheduled event',        'Create Events'],
  ['PATCH',  /^\/guilds\/:id\/scheduled-events/,               'Change a scheduled event',        'Manage Events'],
  ['DELETE', /^\/guilds\/:id\/scheduled-events/,               'Delete a scheduled event',        'Manage Events'],
  [null,     /^\/guilds\/:id\/auto-moderation/,                "Change Discord's AutoMod rules",  'Manage Server'],
  [null,     /^\/guilds\/:id\/(emojis|stickers)/,              'Change emoji or stickers',        'Manage Expressions'],
  [null,     /^\/guilds\/:id\/invites$|^\/guilds\/:id\/vanity-url/, 'Read the invites',           'Manage Server'],
  [null,     /^\/guilds\/:id\/onboarding/,                     'Change Onboarding',               'Manage Server'],
  [null,     /^\/guilds\/:id\/webhooks$|^\/channels\/:id\/webhooks$/, 'Read the webhooks',        'Manage Webhooks'],
];

/** { what, needs } for a request, or a generic answer when the request is not one we know. */
function describeAction(method, path) {
  const clean = String(path || '').split('?')[0].replace(/\d{15,}/g, ':id');
  const m = String(method || '').toUpperCase();
  for (const [verb, re, what, needs] of ACTIONS) if ((!verb || verb === m) && re.test(clean)) return { what, needs };
  return { what: `A Discord action (${m} ${clean})`, needs: null };
}

/** Which server a request was about, or null. */
function guildOf(path) {
  if (!client) return null;
  const ids = String(path || '').match(/\d{15,}/g) || [];
  if (/^\/guilds\//.test(path)) return client.guilds.cache.get(ids[0]) || null;
  if (/^\/channels\//.test(path)) return client.channels.cache.get(ids[0])?.guild || null;
  return null;
}

const FIX_PERMISSION = "Give the bot that permission (in the channel's own permissions too, if it has any) and make sure the bot's role is above any role it has to manage. `/setup` > Permission check lists what is missing.";
const FIX_ACCESS = "Give the bot **View Channel** there (check the channel's own permissions, not just its role), or choose another channel in `/setup`.";

/**
 * What to tell the member when a command failed because of a Discord error that staff can fix, or null for any other failure.
 * It never includes the error text itself.
 */
function explain(err) {
  try {
    const code = err?.code;
    if (code === 50013 || code === 50001) {
      const path = err.url ? String(err.url).replace(/^https?:\/\/[^/]+\/api\/v\d+/, '') : '';
      const { what, needs } = path ? describeAction(err.method, path) : { what: null, needs: null };
      const doing = what && !/^A Discord action/.test(what) ? ` I was trying to: ${what.charAt(0).toLowerCase()}${what.slice(1)}.` : '';
      if (code === 50001) return `I can't see the channel I need for that.${doing} Ask an admin to give me **View Channel** there.`;
      return `I'm not allowed to do that here.${doing}${needs ? ` I need: **${needs}**.` : ''} Ask an admin to give me that permission, or to move my role higher. \`/setup\` > Permission check shows what is missing.`;
    }
    if (code === 10003) return 'The channel I need for that was deleted. Ask an admin to choose it again in `/setup`.';
    if (code === 10011) return 'A role I need for that was deleted. Ask an admin to choose it again in `/setup`.';
    if (code === 30005) return 'This server has reached the limit on roles, so I could not make another. An admin can delete roles nobody uses.';
  } catch { /* fall through to the general message */ }
  return null;
}

/** Add to the server's list of recent problems. Returns the entry. */
function note(guildId, entry) {
  const list = recentBy.get(guildId) || [];
  const now = Date.now(), existing = list.find(e => e.key === entry.key);
  if (existing) { existing.at = now; existing.count++; }
  else list.push({ ...entry, at: now, count: 1 });
  list.sort((a, b) => b.at - a.at);
  recentBy.set(guildId, list.slice(0, KEEP));
  if (recentBy.size > 400) recentBy.delete(recentBy.keys().next().value);
  return list.find(e => e.key === entry.key) || entry;
}

/** The server's recent refusals, newest first. */
const recent = (guildId) => (recentBy.get(guildId) || []).slice();

/** Message the server owner, once a day per problem and at most MAX_DMS a day. Never throws. */
async function tellOwner(guild, entry) {
  try {
    if (!notifyOn(guild.id)) return false;
    const now = Date.now();
    const s = sentBy.get(guild.id) || { at: [], keys: new Map() };
    s.at = s.at.filter(t => now - t < DAY);
    if (s.keys.has(entry.key) && now - s.keys.get(entry.key) < DAY) return false;
    if (s.at.length >= MAX_DMS) return false;
    s.keys.set(entry.key, now); s.at.push(now); sentBy.set(guild.id, s);   // recorded before sending, so a failed message is not retried
    const owner = await guild.fetchOwner().then(m => m.user).catch(() => null);
    if (!owner) return false;
    const embed = new EmbedBuilder().setColor(0xED4245)
      .setTitle(entry.code === 50001 ? `POW-Bot cannot see something in ${guild.name}` : `POW-Bot is missing a permission in ${guild.name}`)
      .setDescription(entry.code === 50001 ? 'Discord refused because the bot has no access to that channel or server.' : 'Discord refused because the bot is not allowed to do this there.')
      .addFields(
        { name: 'It was trying to', value: entry.what, inline: false },
        ...(entry.channelId ? [{ name: 'In', value: `<#${entry.channelId}>`, inline: true }] : []),
        ...(entry.needs ? [{ name: 'It needs', value: entry.needs, inline: true }] : []),
        { name: 'How to fix it', value: entry.code === 50001 ? FIX_ACCESS : FIX_PERMISSION, inline: false },
      )
      .setFooter({ text: 'You get each problem at most once a day. Staff can switch these messages off in /setup > Permission check.' }).setTimestamp();
    await owner.send({ embeds: [embed] });
    return true;
  } catch { return false; }
}

/** Discord answered 403: missing permission (50013) or missing access (50001). */
async function onResponse(request, response) {
  try {
    if (response?.status !== 403 || typeof response.json !== 'function') return;
    const code = (await response.json().catch(() => null))?.code;
    if (code !== 50013 && code !== 50001) return;
    const path = String(request.path || '');
    const guild = guildOf(path);
    if (!guild) return;
    const { what, needs } = describeAction(request.method, path);
    const ids = path.match(/\d{15,}/g) || [];
    const channelId = /^\/channels\//.test(path) && guild.channels.cache.has(ids[0]) ? ids[0] : null;
    const key = `${code}:${String(request.method).toUpperCase()}:${path.replace(/\d{15,}/g, ':id')}:${ids[0] || ''}`;
    const entry = note(guild.id, { key, code, what, needs, channelId });
    if (entry.count === 1 || !sentBy.get(guild.id)?.keys.has(key)) await tellOwner(guild, entry);
  } catch { /* watching must never cause a problem of its own */ }
}

// Discord makes the bot wait when it sends or edits too much on one route. That wait is written down (once per 30 seconds per route),
// because it is one way every answer behind it gets slow.
const limitedAt = new Map();
function onRateLimited(info) {
  try {
    const route = String(info?.route || info?.url || '?').replace(/\d{15,}/g, ':id').slice(0, 80), now = Date.now(), seen = limitedAt.get(route);
    if (seen && now - seen.at < 30_000) { seen.skipped++; return; }
    if (!seen && limitedAt.size >= 100) limitedAt.delete(limitedAt.keys().next().value);
    limitedAt.set(route, { at: now, skipped: 0 });
    log('WARN', 'Discord made the bot wait (rate limit)', { tag: 'DISCORD', route, waitMs: Math.round(info?.timeToReset ?? info?.retryAfter ?? 0), global: !!info?.global, ...(seen?.skipped ? { leftOutSinceLastLine: seen.skipped } : {}) });
  } catch { /* watching must never cause a problem of its own */ }
}

/** Start watching Discord's answers. Called once when the bot is ready. */
function init(c) {
  if (client === c) return;
  client = c;
  c.rest.on('response', onResponse);
  c.rest.on('rateLimited', onRateLimited);
}

module.exports = { init, explain, describeAction, guildOf, onResponse, recent, notifyOn, tellOwner, note, _reset: () => { recentBy.clear(); sentBy.clear(); client = null; } };
