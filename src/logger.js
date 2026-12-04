/**
 * Console lines look like:   LEVEL | TAG | short sentence | details
 *
 * LEVEL is always one of Discloud's own six (trace, debug, info, warn, error, fatal), in the same colours its filter chips use,
 * so Discloud's level filters and search work on every line. TAG says which part of the bot spoke (HEART, VOICE, COMMAND…).
 * The older level names still work: HEART, VOICE and AUDIT are info lines with that tag, GHOST is a warning.
 */
const COLOUR = { TRACE: '90', DEBUG: '35', INFO: '34', WARN: '33', ERROR: '31', FATAL: '95' };
const LEGACY = { HEART: ['INFO', 'HEART'], VOICE: ['INFO', 'VOICE'], GHOST: ['WARN', 'HEART'], AUDIT: ['INFO', 'AUDIT'] };
// A line's category (TAG) is worked out in this order: the tag the caller gave, a message that clearly belongs somewhere (PRIORITY),
// the file that logged it (FILES), then the wording of the message (TAGS). Anything left is BOT: start-up, shutdown and the process itself.
const PRIORITY = [
  [/^(loaded command|registered (\d+ )?(global )?(slash )?(command|event))/i, 'LOAD'],
  [/anti-drag|automod|check ?point|raid (mode|protection)|purge/i, 'MOD'],
  [/verification|unverified|welcome|role menu|member (join|leave)|member kicked/i, 'MEMBER'],
  [/(delete|edit|bulk delete) log\b|audit log/i, 'LOGS'],
  [/control panel|panel updater|update panel/i, 'PANEL'],
];
const FILES = [
  [/\/(streamerPoller|platforms\/(kick|twitch|twitchEventSub|youtube|parseUrl))\.js$/, 'STREAM'],
  [/\/(gamePoller|freeGames|setupAlerts)\.js$|\/(updates|platforms)\/(sources|epicGames|steam|steamFree|giveaways)\.js$/, 'GAMES'],
  [/\/(automod|checkpoint|moderation|raid|purge|setupModeration|setupCheckpoint|setupProtect|guildAuditLogEntryCreate)\.js$/, 'MOD'],
  [/\/(verification|welcome|setupWelcome|guildMemberAdd|guildMemberRemove|memberTracker|roleMenus|setupRoles)\.js$/, 'MEMBER'],
  [/\/(leaderboard|setupLeaderboard|wrapped|setupWrapped|activity|privacy|panelStats|usageStats)\.js$/, 'STATS'],
  [/\/(messageDelete|messageDeleteBulk|messageUpdate|memberLog|logs|setupLogs)\.js$/, 'LOGS'],
  [/\/(ownerHub|ownerExtra|ownerAnnounce)\.js$/, 'OWNER'],
  [/\/(ownerMonitor|errorAlerts)\.js$/, 'ALERT'],
  [/\/(database|dbCheck|backup|retention|messageStore)\.js$/, 'DATA'],
  [/\/(heartbeat|tempVoice|voicePanel|voiceStateUpdate)\.js$/, 'VOICE'],
  [/\/(presence)\.js$/, 'STATUS'],
  [/\/(statusUpdater)\.js$/, 'PANEL'],
  [/\/(setup)\.js$/, 'SETUP'],
  [/\/(registry)\.js$/, 'LOAD'],
];
const TAGS = [                                   // last resort: worked out from the message
  [/^(Loaded command|Registered (event|\d+ global))/i, 'LOAD'], [/^(Error in|Command) \//i, 'COMMAND'], [/^\//, 'COMMAND'], [/^(Button|Modal|Menu)/i, 'UI'],
  [/bot status|status rotation/i, 'STATUS'], [/stream|twitch|kick|youtube|went live/i, 'STREAM'], [/game|patch|giveaway|epic|steam/i, 'GAMES'],
  [/voice|rejoin/i, 'VOICE'], [/panel|status/i, 'PANEL'], [/database|sqlite|backup|retention/i, 'DATA'],
  [/log(s| channel)|audit/i, 'LOGS'], [/alert|webhook|digest/i, 'ALERT'], [/setup/i, 'SETUP'],
];
const TAG_COLOUR = { HEART: '92', BOT: '37', LOAD: '90', VOICE: '36', COMMAND: '96', UI: '94', GAMES: '93', STREAM: '35', PANEL: '32', STATUS: '95', DATA: '34', LOGS: '1;37', SETUP: '1;36', ALERT: '33', AUDIT: '1;33', MOD: '91', MEMBER: '1;34', STATS: '1;32', OWNER: '1;35' };

// ── How much is printed ───────────────────────────────────────────────────────
// Trace and debug lines are hidden unless asked for. The level is chosen in /owner > Logs, overall and per category, or with the
// LOG_LEVEL variable as the starting point. Warnings, errors and fatal lines are never hidden.
const RANK = { TRACE: 0, DEBUG: 1, INFO: 2, WARN: 3, ERROR: 4, FATAL: 5 };
const SHOWN_LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN'];
let levelCache = { at: 0, level: null, tags: {} };
function minLevel(tag) {
  const now = Date.now();
  if (now - levelCache.at > 3000) {
    let cfg = {};
    try { cfg = require('./globalConfig').get().logging || {}; } catch { /* the settings are not ready yet: use the default */ }
    levelCache = { at: now, level: cfg.level || null, tags: cfg.tags || {} };
  }
  const pick = (v) => RANK[String(v || '').toUpperCase()] != null ? String(v).toUpperCase() : null;
  return pick(levelCache.tags[tag]) || pick(levelCache.level) || pick(process.env.LOG_LEVEL) || 'INFO';
}
const resetLevelCache = () => { levelCache.at = 0; };

/** The file that called log(), found from the stack, so a line is filed by where it came from. */
function callerFile() {
  const lines = String(new Error().stack || '').split('\n').slice(2);
  for (const line of lines) {
    const m = line.match(/\(?([^()\s]+?):\d+:\d+\)?$/);
    if (!m) continue;
    const file = m[1].replace(/\\/g, '/');
    if (file.startsWith('node:') || /\/src\/(logger|diagnostics)\.js$/.test(file)) continue;
    return file;
  }
  return '';
}
function tagFor(message, file = '') {
  const text = String(message);
  return (PRIORITY.find(([re]) => re.test(text)) || FILES.find(([re]) => re.test(file)) || TAGS.find(([re]) => re.test(text)) || [null, 'BOT'])[1];
}
const paint = (code, text) => `\x1b[${code}m${text}\x1b[0m`;

// diagnostics is required lazily so logger.js never fails to load because of it
function diag() { try { return require('./diagnostics'); } catch { return null; } }

/**
 * log(level, message, context)
 *
 * Pass the caught error as `err` for a proper report:
 *   log('ERROR', 'Could not post live message', { guild: g.name, err });
 * The console then shows what the error means, where in the code it happened and what
 * was being handled at the time, and the alert system gets the full picture.
 */
function log(level, message, context = {}) {
  const original = level;
  const [word, legacyTag] = LEGACY[level] || [COLOUR[level] ? level : 'INFO', null];
  const tag = context.tag || legacyTag || tagFor(message, callerFile());
  if (word === 'TRACE' || word === 'DEBUG') { if (RANK[word] < RANK[minLevel(tag)]) return; }   // switched off in /owner > Logs: not printed, and not kept in the crash timeline
  const d = diag();
  const err = context.err instanceof Error ? context.err : null;

  // Work out the extra detail for problems
  let described = null;
  let triggerText = null;
  if (d && (word === 'ERROR' || word === 'WARN' || word === 'FATAL')) {
    if (err) described = d.describeError(err);
    triggerText = d.describeContext(d.currentContext());
  }

  // Details: who and where read as plain values, uptime as "up …", the rest as dim key=value
  const shown = Object.entries(context).filter(([k]) => !['stack', 'err', 'tag'].includes(k));
  if (described) {
    if (!shown.some(([k]) => k === 'error')) shown.push(['error', `${described.name}: ${described.message}`]);
    if (described.title) shown.push(['cause', described.title + (described.code != null ? ` (${described.code})` : '')]);
    if (described.origin) shown.push(['where', described.origin]);
    if (described.route) shown.push(['request', described.route]);
  }
  if (triggerText && !shown.some(([k]) => k === 'trigger')) shown.push(['trigger', triggerText]);

  const clip = (v) => { const t = String(v).replace(/\s+/g, ' '); return t.length > 240 ? `${t.slice(0, 239)}…` : t; };
  const PLAIN = ['guild', 'channel', 'user', 'game', 'streamer', 'platform', 'note'];
  const parts = shown.map(([k, v]) => PLAIN.includes(k) ? paint('37', clip(v)) : k === 'uptime' ? paint('37', `up ${clip(v)}`) : `${paint('90', `${k}=`)}${paint('37', clip(v))}`);
  const ctx = parts.length ? ` ${paint('90', '|')} ${parts.join(` ${paint('90', '|')} `)}` : '';

  const line = `${paint(COLOUR[word], word.padEnd(5))} ${paint('90', '|')} ${paint(TAG_COLOUR[tag] || '37', tag.padEnd(7))} ${paint('90', '|')} ${message}${ctx}`;

  if (word === 'ERROR' || word === 'FATAL') console.error(line);
  else if (word === 'WARN') console.warn(line);
  else console.log(line);

  // Stack: just OUR code's frames when we have an error object, otherwise any supplied stack text
  if (described?.frames?.length) {
    console.error(`\x1b[90m${d.consoleLines(described).join('\n')}\x1b[0m`);
  } else if (context.stack) {
    console.error(`\x1b[90m${String(context.stack).split('\n').slice(0, 8).join('\n')}\x1b[0m`);
  }

  // Breadcrumb timeline (skip the noisy heartbeat)
  // (AUDIT entries add their own, richer breadcrumb in diagnostics.audit)
  if (d && original !== 'HEART' && original !== 'AUDIT') d.addBreadcrumb(word.toLowerCase(), message);
  if (d && (word === 'ERROR' || word === 'FATAL')) d.noteError(message);
  if (d && word === 'WARN') d.bump('warnings');
  if (d && context.guild && (word === 'WARN' || word === 'ERROR' || word === 'FATAL')) {
    d.noteGuildProblem(context.guild, word, message);
  }

  // Forward problems and changes to the alert channel/webhook/DM (no-op unless configured).
  if (original === 'ERROR' || original === 'FATAL' || original === 'WARN' || original === 'GHOST' || original === 'AUDIT') {
    try { require('./errorAlerts').capture(original === 'FATAL' ? 'ERROR' : original, message, context); } catch (_) { /* never let alerting break logging */ }
  }
}

module.exports = { log, tagFor, minLevel, resetLevelCache, TAGS: Object.keys(TAG_COLOUR), LEVELS: SHOWN_LEVELS };
