/**
 * Every feature the bot owner can switch off: for the whole bot, or for one server.
 * One list, so the owner screens, the command gate and the feature code all agree.
 *
 *   on(key, guildId)      true when the feature may run (not off everywhere, not locked for that server)
 *   forCommand(name)      which feature a slash command belongs to, or null
 *   forStat(what)         which feature a /stats or voice panel item belongs to, or null
 *   offReply(...)         the "switched off" message, worded by the owner (Messages > System)
 */

const globalConfig = require('./globalConfig');

const MOD = ['ban', 'kick', 'softban', 'timeout', 'untimeout', 'unban', 'warn', 'case', 'history', 'purge', 'slowmode', 'lock', 'unlock'];

/** lockable: false = a bot-wide switch only (it is not about one server's content). */
const LIST = [
  { key: 'streamerAlerts',  label: 'Streamer alerts',        desc: 'Twitch, Kick and YouTube live posts',                  commands: ['streamers'] },
  { key: 'feeds',           label: 'Feeds',                  desc: 'Reddit, RSS and YouTube posts in a channel',           commands: [] },
  { key: 'serverTemplates', label: 'Templates',              desc: 'Save a server\'s layout and add ready-made ones',       commands: [] },
  { key: 'gameAlerts',      label: 'Game alerts',            desc: 'Free games and patch notes',                           commands: ['game-updates', 'free-games'] },
  { key: 'autoMod',         label: 'AutoMod',                desc: 'The message filters',                                  commands: [] },
  { key: 'raidProtection',  label: 'Raid protection',        desc: 'Join floods, raid mode, account age gate',             commands: ['raidmode'] },
  { key: 'checkpoint',      label: 'Security Check Point',   desc: 'The trap channel',                                     commands: [] },
  { key: 'cardPanels',      label: 'Image panels',           desc: 'Images instead of embeds for the panel, member images and posts', commands: [], lockable: false },
  { key: 'modernPanels',    label: 'Container screens',      desc: 'The /setup and /owner screens as containers (Discord\'s Components V2) instead of embeds', commands: [], lockable: false },
  { key: 'welcome',         label: 'Welcome & leave',        desc: 'Welcome and leave posts, welcome DMs, join roles',     commands: [] },
  { key: 'levels',          label: 'Levels',                 desc: 'xp from chatting and voice, the rank card, level roles and the level leaderboard', commands: ['rank'] },
  { key: 'reminders',       label: 'Reminders',              desc: 'The /remind command',                                  commands: ['remind'] },
  { key: 'afk',             label: 'AFK notes',              desc: 'The /afk command and the replies to mentions',         commands: ['afk'] },
  { key: 'starboard',       label: 'Starboard',              desc: 'Copies well-liked messages to a showcase channel',     commands: [] },
  { key: 'counting',        label: 'Counting game',          desc: 'A channel where everyone counts up together',          commands: [] },
  { key: 'stickyMessages',  label: 'Sticky messages',        desc: 'A message the bot keeps at the bottom of a channel',   commands: [] },
  { key: 'onboarding',      label: 'Discord Onboarding',    desc: 'Editing Discord\'s onboarding questions and default channels', commands: [] },
  { key: 'verification',    label: 'Verification',           desc: 'Joining checks, the verified role, auto-kick',         commands: [] },
  { key: 'serverLogs',      label: 'Logs',                  desc: 'Voice, message, member and server logs',               commands: [] },
  { key: 'voiceControl',    label: 'Voice panel',          desc: 'The /voice command and the Join, Move and Leave buttons on the panel and the call card', commands: ['voice'] },
  { key: 'leaderboard',     label: 'Voice leaderboard',      desc: 'The leaderboard command and scheduled posts',          commands: ['leaderboard'] },
  { key: 'wrapped',         label: 'Wrapped',                desc: 'The December Server Wrapped post',                     commands: [] },
  { key: 'birthdays',       label: 'Birthdays',              desc: 'The birthday command, posts and the birthday role',   commands: ['birthday'] },
  { key: 'antiNuke',        label: 'Anti-nuke',              desc: 'Limits on mass deletes and bans, snapshots, panic lockdown', commands: ['lockdown', 'snapshot'] },
  { key: 'serverHealth',    label: 'Staff digest',           desc: 'The weekly staff digest and the health report',  commands: ['serverhealth'] },
  { key: 'giveaways',       label: 'Giveaways',              desc: 'The giveaway command and entry buttons',               commands: ['giveaway'] },
  { key: 'suggestions',     label: 'Suggestions',            desc: 'Suggestion posts and voting',                          commands: ['suggest', 'suggestion'] },
  { key: 'customReplies',   label: 'Custom replies',         desc: 'Custom commands and keyword replies',                  commands: ['reply'] },
  { key: 'autoPosts',       label: 'Scheduled posts',        desc: 'Admin announcements on a schedule',                    commands: [] },
  { key: 'statChannels',    label: 'Stat channels',          desc: 'Channels that show member counts and more',            commands: [] },
  { key: 'events',          label: 'Events',                 desc: 'Server events, RSVP and reminders',                    commands: ['event'] },
  { key: 'tempVoice',       label: 'Join to create',         desc: 'Members get their own voice room',                     commands: [] },
  { key: 'polls',           label: 'Polls',                  desc: 'The poll command',                                     commands: ['poll'] },
  { key: 'tickets',         label: 'Tickets',                desc: 'Ticket panels, private ticket channels, transcripts and ratings', commands: ['ticket', 'panel'] },
  { key: 'messageBuilder',  label: 'Message builder',        desc: 'Messages with buttons that staff design in /setup',              commands: [] },
  { key: 'invites',         label: 'Invite tracking',        desc: 'Who invited whom, invite counts, rewards and /invites',          commands: ['invites'] },
  { key: 'applications',    label: 'Applications',           desc: 'Staff and role applications, review posts and decisions',        commands: ['apply', 'application'] },
  { key: 'moderationTools', label: 'Moderation commands',    desc: 'Ban, kick, timeout, warn, purge, slowmode and the rest', commands: MOD },
];

const BY_KEY = new Map(LIST.map(f => [f.key, f]));
const BY_COMMAND = new Map(LIST.flatMap(f => f.commands.map(c => [c, f.key])));
const LOCKABLE = LIST.filter(f => f.lockable !== false);

const AREAS = { welcome: 'welcome', autorole: 'welcome', verify: 'verification', onboarding: 'onboarding', levels: 'levels', starboard: 'starboard', counting: 'counting', sticky: 'stickyMessages', afk: 'afk', verifylook: 'verification', logs: 'serverLogs', leaderboard: 'leaderboard', wrapped: 'wrapped', tempvoice: 'tempVoice', panelstyle: 'voiceControl', callcard: 'voiceControl', feeds: 'feeds', templates: 'serverTemplates', birthdays: 'birthdays', antinuke: 'antiNuke', suggest: 'suggestions', replies: 'customReplies', autopost: 'autoPosts', statchan: 'statChannels', digest: 'serverHealth', streamers: 'streamerAlerts', updates: 'gameAlerts', free: 'gameAlerts', raid: 'raidProtection', automod: 'autoMod', checkpoint: 'checkpoint', moderation: 'moderationTools', tickets: 'tickets', applications: 'applications', invites: 'invites', builder: 'messageBuilder', display: 'cardPanels' };
/** Which feature a /setup page belongs to, or null. */
const forArea = (area) => AREAS[String(area).split(':')[1]] || null;

/** Which feature the things in /stats and on the voice panel belong to. Cards, lookups, busy times and the recap follow the voice leaderboard; the two Wrapped views follow Wrapped. */
const STAT_FEATURE = { card: 'leaderboard', lookup: 'leaderboard', busy: 'leaderboard', recap: 'leaderboard', leaderboard: 'leaderboard', mywrapped: 'wrapped', swrapped: 'wrapped' };
const forStat = (what) => STAT_FEATURE[what] || null;

const get = (key) => BY_KEY.get(key) || null;
const forCommand = (name) => BY_COMMAND.get(name) || null;
const label = (key) => BY_KEY.get(key)?.label || key;

/** May this feature run here? Unknown names are allowed, so a typo can never switch something off. */
function on(key, guildId = null) {
  try { return globalConfig.featureEnabled(key, guildId); } catch { return true; }
}
const offEverywhere = (key) => globalConfig.get().features[key] === false;
const lockedGuilds = (key) => Object.entries(globalConfig.get().serverLocks || {}).filter(([, list]) => list.includes(key)).map(([id]) => id);
const lockedFor = (guildId) => (globalConfig.get().serverLocks?.[String(guildId)] || []).filter(k => BY_KEY.has(k));
/** Features switched off for this server by the owner, everywhere or just here. */
const offFor = (guildId) => LIST.filter(f => !on(f.key, guildId)).map(f => f.key);

function setGlobal(key, value) { globalConfig.update(s => { s.features[key] = !!value; }); }
function setLock(guildId, key, locked) {
  globalConfig.update(s => {
    s.serverLocks = s.serverLocks || {}; const cur = new Set(s.serverLocks[guildId] || []);
    if (locked) cur.add(key); else cur.delete(key);
    if (cur.size) s.serverLocks[guildId] = [...cur]; else delete s.serverLocks[guildId];
  });
}
function clearLocks(key) {
  globalConfig.update(s => { for (const id of Object.keys(s.serverLocks || {})) { s.serverLocks[id] = s.serverLocks[id].filter(k => k !== key); if (!s.serverLocks[id].length) delete s.serverLocks[id]; } });
}

// A feature in beta works only for the servers listed for it. Everything else about it is unchanged: it still obeys the
// global switch and the per-server lock. Taking it out of beta opens it to every server again.

const inBeta = () => LIST.filter(f => globalConfig.isBeta(f.key)).map(f => f.key);
const betaGuilds = (key) => Object.keys(globalConfig.get().beta?.[key]?.guilds || {});
const isBetaFor = (key, guildId) => globalConfig.isBeta(key) && !!globalConfig.get().beta[key].guilds?.[String(guildId)];

/** Put a feature in beta (its servers are kept if it was already) or take it out. Unknown names do nothing. */
function setBeta(key, value) {
  if (!BY_KEY.has(key)) return false;
  globalConfig.update(s => {
    s.beta = s.beta || {};
    if (value) s.beta[key] = { guilds: { ...(s.beta[key]?.guilds || {}) } }; else delete s.beta[key];
  });
  return true;
}
/** Let one server use a feature that is in beta (or stop it). Only works while the feature is in beta. */
function setBetaGuild(key, guildId, allowed) {
  if (!globalConfig.isBeta(key)) return false;
  globalConfig.update(s => { const g = s.beta[key].guilds = s.beta[key].guilds || {}; if (allowed) g[String(guildId)] = true; else delete g[String(guildId)]; });
  return true;
}

/** The reply for a command that belongs to a switched-off feature: { embeds: [...] } */
function offReply(key, guildId, guildName) {
  const { EmbedBuilder } = require('discord.js'), messages = require('./messages');
  const betaHold = globalConfig.isBetaBlocked(guildId, key) && globalConfig.get().features[key] !== false && !globalConfig.isLocked(guildId, key);
  const v = messages.render(betaHold ? 'system.featureBeta' : 'system.featureOff', guildId, { server: guildName || 'this server', feature: label(key) });
  return { embeds: [new EmbedBuilder().setColor(v.colour).setTitle(v.title).setDescription(v.description)] };
}

module.exports = { LIST, LOCKABLE, get, forCommand, forStat, forArea, label, on, offEverywhere, lockedGuilds, lockedFor, offFor, setGlobal, setLock, clearLocks, inBeta, betaGuilds, isBetaFor, setBeta, setBetaGuild, offReply };
